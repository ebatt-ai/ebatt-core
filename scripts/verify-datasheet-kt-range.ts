/**
 * EBATT-BUGFIX-3261 §8.A Runtime Acceptance — a duty-cycle step ending on a product's
 * shortest printed duration keeps the datasheet basis despite float subtraction.
 *
 * Browser-free, same-origin probe. Against a Workers preview whose local D1 is migrated
 * through 0129:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-datasheet-kt-range.ts
 *   (or: npm run verify -- datasheet-kt-range)
 *
 * Against https://ebatt.ai the operator supplies PROBE_COOKIE; the probe seeds nothing.
 *
 * Leg:
 *   RA-3261a  EBL10 (NiCd, C5 = 10 Ah) + a three-step duty cycle whose last step starts at
 *             0.13 min and ends at 1.13 min. The governing section's third period has
 *             timeToEnd = 1.13 - 0.13 = 0.9999999999999999, a hair below the shortest printed
 *             1.0 V row (1 minute). Before the fix `resolveDatasheetKt` classified it
 *             `clamped-short` and the engine fell back to the generic NiCd table (Kt 0.42);
 *             the fix keeps it `measured`, so the period takes the product's own C.1 fraction
 *             15 A x 1 min / 60 / 10 Ah = 0.025. The leg asserts the third period's Kt, not the
 *             presence of the datasheet note, because the earlier periods already resolve on the
 *             datasheet tier pre-fix.
 *
 * The probe is HTTP-only (no `server-only` imports); it seeds the `ra3261-` session fixture only
 * on a local base URL and deletes it child-first in `finally`. `--seed-only` seeds, reads back,
 * cleans up and exits, so the builder can exercise the fixture against local D1 without a preview.
 *
 * EBATT-992 (migration 0137) withdraws EBL10 from the offered list. A local run therefore saves
 * EBL10's `deactivated_at`, clears it before the list resolution, and restores the exact prior
 * value in `finally` (a `3261-restore` FAIL records a mismatch). A remote run mutates nothing: it
 * keeps the list resolution and reports the row as not offered once it is withdrawn.
 */
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const IS_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(?::|\/|$)/.test(BASE_URL);
const MANUFACTURER = "EverExceed";
const MODEL = "EBL10";
const USER_ID = "ra3261-user";
const ORG_ID = "ra3261-org";
const SESSION_ID = "ra3261-session";
const LOCAL_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_ID}`;
const COOKIE = IS_LOCAL ? LOCAL_COOKIE : process.env.PROBE_COOKIE;

/** The third period's start time; the reported bug's period must be found by this value. */
const THIRD_PERIOD_START = 0.13;
/** C.1 fraction at the printed 1-minute row: 15 A x 1 min / 60 / 10 Ah. */
const EXPECTED_KT = 0.025;
/** The generic NiCd table's Kt at <= 1 minute; the pre-fix fallback value. */
const TABLE_KT = 0.42;
/** IEEE-754 subtraction tolerance for the float premise. */
const FLOAT_EPSILON = 1e-9;

type Json = Record<string, unknown>;

const probe = createProbe("EBATT-BUGFIX-3261");

/** Child-first, FK-safe: every row this probe writes, and nothing else. */
function deleteSql(): string {
  return `DELETE FROM usage_events WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)};`;
}

/** Writes the `ra3261-` session fixture the local HTTP legs authenticate with. */
export function seed(): void {
  runSqlite(`${deleteSql()}
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit("ra3261-user@e2e.invalid")}, 1, 'e2e.invalid', 'business',
   'RA', '3261', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
  (${sqlLit(ORG_ID)}, ${sqlLit(ORG_ID)}, 'personal', 'RA3261 probe workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_ID)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_ID)});`);
}

export function cleanup(): void {
  runSqlite(deleteSql());
}

function countOf(sql: string): number {
  const row = runSqlite(sql)[0];
  return row ? Number(row.n) : 0;
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

const clip = (value: unknown): string => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return (text ?? "undefined").slice(0, 300);
};

async function get(
  path: string,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie: COOKIE ?? "" } },
    { timeoutMs: TIMEOUT_MS, label: `EBATT-BUGFIX-3261 GET ${path}` },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

async function postSizing(
  body: Json,
  label: string,
): Promise<{ status: number; json: Json | null; text: string }> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/calculate/ieee485`,
    {
      method: "POST",
      headers: { cookie: COOKIE ?? "", "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { timeoutMs: TIMEOUT_MS, label },
  );
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** `{ success, result }` — the envelope `src/lib/api/response.ts` ships. */
function resultOf(json: Json | null): Json {
  return (json?.result ?? {}) as Json;
}

/**
 * One explicit load step. `startTime`/`endTime` are set by the caller and `duration` is their
 * float difference, so no helper recomputes the times and introduces an extra time point.
 */
function load(id: number, startTime: number, endTime: number, powerKw: number): Json {
  return {
    id,
    type: "dc",
    power: powerKw,
    current: 0,
    startTime,
    endTime,
    duration: endTime - startTime,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: `RA-3261 step ${id}`,
  };
}

/** The EBL10 id: from the authenticated list, cross-checked against local D1. */
async function ebl10Id(): Promise<number> {
  const list = await get(
    `/api/v1/batteries?manufacturer=${MANUFACTURER}&chemistry=NiCd&limit=100`,
  );
  const result = resultOf(list.json);
  const batteries = Array.isArray(result.batteries) ? (result.batteries as Json[]) : [];
  const row = batteries.find((b) => b.model_name === MODEL);
  const fromList = row ? Number(row.id) : 0;
  if (!IS_LOCAL) return fromList;
  const fromD1 = countOf(
    `SELECT id AS n FROM batteries WHERE model_name = ${sqlLit(MODEL)}`,
  );
  if (fromList !== fromD1) {
    throw new Error(
      `${MODEL} id disagrees: list=${fromList} localD1=${fromD1} — the preview is not ` +
        "reading the migrated local D1, or the seed has not run",
    );
  }
  return fromD1;
}

/** The EBL10 row's withdrawn state; the query is scoped to the seeded manufacturer. */
function ebl10DeactivationSql(): string {
  return `SELECT deactivated_at FROM batteries
     WHERE model_name = ${sqlLit(MODEL)}
       AND manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`;
}

/** EBATT-992 A2: EBL10's current `deactivated_at`; throws when the seeded row is absent. */
function saveEbl10Deactivation(): number | null {
  const rows = runSqlite(ebl10DeactivationSql());
  if (rows.length === 0) {
    throw new Error(`${MODEL} not found under ${MANUFACTURER} — migrations 0107/0129 have not run`);
  }
  const value = rows[0].deactivated_at;
  return value === null || value === undefined ? null : Number(value);
}

/**
 * EBATT-992 A2: saves EBL10's value, then clears it so the list resolution keeps working after
 * migration 0137 withdraws the row. Returns the saved value for the exact restore.
 */
function forceEbl10Active(): number | null {
  const saved = saveEbl10Deactivation();
  runSqlite(
    `UPDATE batteries SET deactivated_at = NULL
      WHERE model_name = ${sqlLit(MODEL)}
        AND manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`,
  );
  return saved;
}

/** Restores EBL10's saved `deactivated_at` exactly and reports whether the re-read matches. */
function restoreEbl10Deactivation(saved: number | null): boolean {
  const value = saved === null ? "NULL" : sqlInt(saved);
  runSqlite(
    `UPDATE batteries SET deactivated_at = ${value}
      WHERE model_name = ${sqlLit(MODEL)}
        AND manufacturer_id = (SELECT id FROM manufacturers WHERE name = ${sqlLit(MANUFACTURER)})`,
  );
  const rows = runSqlite(ebl10DeactivationSql());
  const current = rows[0]?.deactivated_at;
  const currentValue = current === null || current === undefined ? null : Number(current);
  return currentValue === saved;
}

/** RA-3261a: the third period ends on EBL10's 1-minute row through float subtraction. */
async function legA(batteryId: number): Promise<string | null> {
  const body: Json = {
    loads: [load(1, 0, 0.05, 0.5), load(2, 0.05, 0.13, 1), load(3, 0.13, 1.13, 2)],
    batteryType: "nicad",
    temperature: 25,
    designMargin: 1.15,
    systemVoltage: 48,
    batteryId,
  };
  const res = await postSizing(body, "EBATT-BUGFIX-3261 RA-3261a");
  const result = resultOf(res.json);
  const periods = Array.isArray(result.periods) ? (result.periods as Json[]) : [];
  const third = periods.find((p) => p.startTime === THIRD_PERIOD_START);

  if (res.status !== 200 || !third) {
    return `status=${res.status}, periods=${clip(periods.map((p) => p.startTime))} — ${clip(res.text)}`;
  }

  const timeToEnd = Number(third.timeToEnd);
  const kt = Number(third.Kt);
  const floored = third.ktFloorApplied === true;

  // The premise: the input actually reproduces the float subtraction. If it does not, changing
  // the input or the engine path has removed the bug shape — escalate, never re-baseline (plan §6).
  if (!(timeToEnd < 1 && Math.abs(timeToEnd - 1) < FLOAT_EPSILON)) {
    return (
      `timeToEnd=${timeToEnd} is not 1 - epsilon — the input no longer reproduces float ` +
      `subtraction; escalate, do not re-baseline — ${clip(third)}`
    );
  }

  const ktOk = Math.abs(kt - EXPECTED_KT) < FLOAT_EPSILON;
  const ok = ktOk && floored;
  return ok
    ? null
    : `timeToEnd=${timeToEnd}, Kt=${kt} (expected ${EXPECTED_KT}; generic table ${TABLE_KT}), ` +
        `ktFloorApplied=${floored} — ${clip(third)}`;
}

/** Seeds, reads the fixture back, cleans up; records no leg and prints no PASS/FAIL marker. */
function seedOnly(): number {
  try {
    seed();
    const sessions = countOf(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} AND user_id = ${sqlLit(USER_ID)}`,
    );
    if (sessions !== 1) {
      console.error(`seed-only failed: user_sessions row ${SESSION_ID} not readable (count ${sessions})`);
      return 1;
    }
    console.log(`seed-only: seeded and read back ${SESSION_ID}; cleaning up`);
    return 0;
  } catch (error) {
    console.error(`seed-only failed: ${errorText(error)}`);
    return 1;
  } finally {
    try {
      cleanup();
    } catch (error) {
      console.error(`seed-only cleanup failed: ${errorText(error)}`);
    }
  }
}

async function main(): Promise<void> {
  let savedEbl10: number | null = null;
  let forcedEbl10 = false;
  try {
    if (COOKIE === undefined) {
      probe.fail(
        "3261-setup",
        "PROBE_COOKIE is required against a remote BASE_URL; no session fixture is seeded there",
      );
      probe.finish();
      return;
    }
    if (IS_LOCAL) {
      seed();
      // EBATT-992 A2: force EBL10 active for this local run so the list resolution below keeps
      // working after migration 0137 withdraws it; the exact prior value is restored in `finally`.
      savedEbl10 = forceEbl10Active();
      forcedEbl10 = true;
    }
    const batteryId = await ebl10Id();
    if (batteryId <= 0) {
      probe.fail(
        "3261-setup",
        `${MODEL} not found under ${MANUFACTURER} (NiCd) — not offered after EBATT-992's ` +
          "migration 0137, or migrations 0107/0129 have not run",
      );
      probe.finish();
      return;
    }
    // One bounded request first: a preview that is not up fails here, not inside a leg (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-BUGFIX-3261 preview liveness",
    });
    const verdict = await legA(batteryId);
    probe.check("3261a", verdict === null, verdict ?? "ok");
  } catch (error) {
    probe.fail("3261-setup", errorText(error));
  } finally {
    if (IS_LOCAL) {
      if (forcedEbl10) {
        try {
          if (!restoreEbl10Deactivation(savedEbl10)) {
            probe.fail(
              "3261-restore",
              `${MODEL} deactivated_at was not restored to its saved value`,
            );
          }
        } catch (error) {
          probe.fail("3261-restore", `restore threw: ${errorText(error)}`);
        }
      }
      try {
        cleanup();
      } catch (error) {
        console.error(`cleanup failed: ${errorText(error)}`);
      }
    }
  }
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-3261 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
