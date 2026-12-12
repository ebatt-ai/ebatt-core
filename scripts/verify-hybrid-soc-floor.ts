/**
 * EBATT-762 §8.A Runtime Acceptance — the hybrid SoC floor holds within the hour (#1940),
 * proven on a REAL Workers preview.
 *
 * WHAT THESE LEGS PROVE. RA-762a: the G1 body (PV-battery, DC) returns minSocPct >= socMin x 100
 * and unsuppliedPercent > 0. RA-762b: G4 (PV-battery-generator, battery-dominant mode 1) returns
 * minSocPct >= socMin x 100. RA-762c: G4 in mode 4 with no PV and a 300 W ramp setpoint returns
 * minSocPct >= socMin x 100. RA-762d (local, no HTTP): the predicate rejects the pre-fix values,
 * so a-c cannot pass vacuously. Pre-fix on origin/main @ 517504387: G1 28.606494052647808,
 * G4 28.65806778443776, mode-4 body 29.817564854783946.
 *
 * FIXTURES. Bodies from src/__tests__/hybrid-calculator/fixtures/hybrid-verify-cases.json.
 *
 * WRITES. Seeds its own user, personal org, owner membership and session, so its 3 POSTs use
 * their own 10/hour bucket. 3 hybrid_simulations rows + 3 R2 objects in the ephemeral local
 * D1/R2; every D1 row is deleted in finally. NEVER run against production.
 *
 * Usage: BASE_URL=http://localhost:8788 npm run verify -- hybrid-soc-floor
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const POST_TIMEOUT_MS = 60_000;
/** SOC_FLOOR_EPSILON_PCT in the engine's soc-floor module, retyped here, never imported. */
const FLOOR_TOL_PCT = 1e-9;
const PERCENT = 100;
const USER = "ra762-floor";
const ORG = `org_u_${USER}`;
const SESSION = "ra762-floor-session";
/** minSocPct on origin/main @ 517504387 (goldens G1, G4; M4 measured by the operator, amendment 1). */
const PRE_FIX = { G1: 28.606494052647808, G4: 28.65806778443776, M4: 29.817564854783946 };

type Json = Record<string, unknown>;
type Body = Json & { battery: Json & { socMin: number }; pv: Json };

const CASES = JSON.parse(
  readFileSync(join(process.cwd(), "src/__tests__/hybrid-calculator/fixtures/hybrid-verify-cases.json"), "utf8"),
) as Record<string, Body>;

/** G4 run as the mode-4 ramp: no PV, so nothing recharges the battery between evenings. */
function mode4Body(g4: Body): Body {
  return { ...g4, controlMode: 4, pv: { ...g4.pv, effPv: 0 }, battery: { ...g4.battery, pSet: 300, tSet: [0, 24] } };
}

/** null when the summary keeps the floor (and has unmet load when `needUnmet`), else the reason. */
function floorProblem(summary: Json | undefined, socMin: number, needUnmet: boolean): string | null {
  const floor = socMin * PERCENT;
  const min = summary?.minSocPct;
  if (typeof min !== "number" || !(min >= floor - FLOOR_TOL_PCT)) return `minSocPct=${String(min)}, floor ${floor}`;
  const pct = summary?.unsuppliedPercent;
  if (needUnmet && !(typeof pct === "number" && pct > 0)) return `unsuppliedPercent=${String(pct)}, need > 0`;
  return null;
}

function cleanupSql(): string {
  const u = sqlLit(USER);
  return `DELETE FROM hybrid_simulations WHERE user_id = ${u};
DELETE FROM user_sessions WHERE user_id = ${u};
DELETE FROM memberships WHERE user_id = ${u};
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};
DELETE FROM users WHERE id = ${u};`;
}

function seed(): void {
  const u = sqlLit(USER);
  const o = sqlLit(ORG);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${cleanupSql()}
INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${u}, ${sqlLit(`${USER}@e2e.invalid`)}, 1, 'e2e.invalid', 'business', 'RA', '762', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES (${o}, ${o}, 'personal', ${sqlLit(`Workspace-${USER}`)}, ${u});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES (${u}, ${o}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(SESSION)}, ${u}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1, ${o});`);
}

async function simulate(body: Body, label: string): Promise<{ status: number; text: string; result?: Json }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/hybrid/simulations`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
      body: JSON.stringify(body),
    },
    { label, retries: 0, timeoutMs: POST_TIMEOUT_MS },
  );
  let result: Json | undefined;
  try {
    result = (JSON.parse(res.text) as { result?: Json }).result;
  } catch {
    // Not JSON (a Worker crash page): result stays undefined and the leg fails with the body slice.
  }
  return { status: res.status, text: res.text, result };
}

async function main(): Promise<void> {
  const probe = createProbe("EBATT-762 §8.A");
  seed();
  try {
    const legs: Array<[string, Body, boolean]> = [
      ["762a", CASES.G1, true],
      ["762b", CASES.G4, false],
      ["762c", mode4Body(CASES.G4), false],
    ];
    for (const [id, body, needUnmet] of legs) {
      await probe.leg(id, async () => {
        const res = await simulate(body, `RA-${id}`);
        if (res.status !== 200 || res.result?.status !== "completed") {
          return `status=${res.status} body=${res.text.slice(0, 300)}`;
        }
        return floorProblem(res.result.summary as Json | undefined, body.battery.socMin, needUnmet);
      });
    }
    const rejects = [PRE_FIX.G1, PRE_FIX.G4, PRE_FIX.M4].every((v) => floorProblem({ minSocPct: v }, 0.3, false) !== null);
    probe.check(
      "762d",
      rejects
        && floorProblem({}, 0.3, false) !== null
        && floorProblem({ minSocPct: 30, unsuppliedPercent: 0 }, 0.3, true) !== null
        && floorProblem({ minSocPct: 30 }, 0.3, false) === null
        && floorProblem({ minSocPct: 30 - 1e-12 }, 0.3, false) === null,
      `rejects pre-fix ${JSON.stringify(PRE_FIX)}=${rejects}`,
    );
  } finally {
    runSqlite(`PRAGMA defer_foreign_keys = TRUE;\n${cleanupSql()}`);
  }
  probe.finish();
}

main().catch((err: unknown) => {
  console.error(`FAIL  RA-762-run — ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
