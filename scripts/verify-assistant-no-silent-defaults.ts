/**
 * EBATT-936 §8.A Runtime Acceptance — the Assistant supplies no engineering value the user did
 * not give. Browser-free, same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-no-silent-defaults
 *   npx tsx scripts/verify-assistant-no-silent-defaults.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra5190 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them
 * in a finally, gated on a `seeded` flag. It refuses a non-local BASE_URL before any SQL. Every
 * dry-run request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded
 * session resolves to the ebatt tenant. The select-route request uses the cookie without a Host
 * header, as the spec requires.
 *
 *   OP_OPERATOR  role admin; org_ebatt admin/operator + personal owner/all; session acts in the
 *                personal org, so projectScope reads the project through a live membership (A2)
 *   NONADMIN     role admin, no membership → not operator staff
 *   PROJECT      owned by OP_OPERATOR in the personal org, holding only 110 V and chemistry VRLA
 *   BATTERY      RA5190-VRLA, 12 V, 100 Ah, 200 A at 1.85 V/cell / 60 min, plus its manufacturer
 *
 * Legs (each prints `PASS  RA-5190…` / `FAIL  RA-5190…`; exit 1 on any FAIL):
 *   RA-5190-select   POST /api/v1/batteries/select ranks the RA5190-VRLA fixture among its results
 *                    (regression witness; other RA legs' catalogue rows may rank too).
 *   RA-5190-refuse   the operator dry-run returns needsInput, loads + autonomyMinutes, no battery.
 *   RA-5190-static   no numeric `??` fallback under src/lib/ai/tools outside the SPEC §2.3 allowlist;
 *                    a stale allowlist entry also fails.
 *   RA-5190-auth     the non-operator admin gets 403 operator-only; no cookie gets 401.
 *   RA-5190-cleanup  every seeded row is gone; the shared ebatt.ai tenant and org_ebatt survive.
 *
 * The probe imports no `src/lib/ai/readiness/**` or `src/lib/ai/tools/**` module (SPEC §8.A): it
 * asserts the HTTP door, so an implementation bug cannot make it pass.
 */
import { request } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const DRY_RUN_PATH = "/api/v1/admin/ai/tool-dry-run";
const SELECT_PATH = "/api/v1/batteries/select";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const OPERATOR_ONLY_MESSAGE = "This action is limited to platform operator staff.";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-936");
let seeded = false;

interface Fixture {
  readonly id: string;
  readonly email: string;
  readonly role: "user" | "admin";
  readonly sessionId: string;
}

const OP_OPERATOR: Fixture = {
  id: "ra5190-op",
  email: "ra5190-op@e2e.invalid",
  role: "admin",
  sessionId: "ra5190-op-session",
};
const NONADMIN: Fixture = {
  id: "ra5190-nonadmin",
  email: "ra5190-nonadmin@e2e.invalid",
  role: "admin",
  sessionId: "ra5190-nonadmin-session",
};
const USERS = [OP_OPERATOR, NONADMIN];
const PERSONAL_ORG = `org_u_${OP_OPERATOR.id}`;
const PROJECT_ID = "ra5190-project";
const MANUFACTURER_ID = 5190000;
const MANUFACTURER = "RA5190 Fixture Co";
const BATTERY_ID = 5190001;
const BATTERY_MODEL = "RA5190-VRLA";

const userIds = (): string => USERS.map((f) => sqlLit(f.id)).join(", ");
const sessionIds = (): string => USERS.map((f) => sqlLit(f.sessionId)).join(", ");

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

/** The shared local-D1 rows the probe depends on; then, unless seed-only, the preview answers 401. */
async function preflightProblem(): Promise<string | null> {
  try {
    const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
    if (tenant.length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    const operatorOrg = runSqlite(
      `SELECT id FROM organisations WHERE id = ${sqlLit("org_ebatt")} AND kind = ${sqlLit("operator")}`,
    );
    if (operatorOrg.length !== 1) {
      return "local D1 has no operator organisation org_ebatt — run the local migrations first";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (SEED_ONLY) return null;
  const res = await probeFetch(
    `${BASE_URL}${DRY_RUN_PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-936 preview reachability (hostless)" },
  );
  if (res.status !== 401) {
    return `POST ${BASE_URL}${DRY_RUN_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
  }
  return null;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)};
DELETE FROM batteries WHERE id = ${sqlInt(BATTERY_ID)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)};
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)};
DELETE FROM user_sessions WHERE id IN (${sessionIds()});
DELETE FROM users WHERE id IN (${userIds()});`);
}

/** Delete-then-insert the two users, organisations, memberships, sessions, project and battery. */
function seed(): void {
  cleanup();
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(f.id)}, ${sqlLit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '5190', 'active', ${sqlLit("ebatt")}, ${sqlLit(f.role)});`).join("\n");
  const personalOrg = `INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(PERSONAL_ORG)}, ${sqlLit(`u-${OP_OPERATOR.id}`)}, 'personal', 'Personal workspace', ${sqlLit(OP_OPERATOR.id)});`;
  const memberships = `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(OP_OPERATOR.id)}, ${sqlLit("org_ebatt")}, 'admin', 'own', 0, 'operator'),
       (${sqlLit(OP_OPERATOR.id)}, ${sqlLit(PERSONAL_ORG)}, 'owner', 'all', 1, 'signup');`;
  const sessions = `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(OP_OPERATOR.sessionId)}, ${sqlLit(OP_OPERATOR.id)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, ${sqlLit(PERSONAL_ORG)}),
  (${sqlLit(NONADMIN.sessionId)}, ${sqlLit(NONADMIN.id)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, NULL);`;
  const project = `INSERT INTO project_contexts
  (id, tenant_id, user_id, org_id, name, system_voltage_v, chemistry_preference)
VALUES (${sqlLit(PROJECT_ID)}, ${sqlLit("ebatt")}, ${sqlLit(OP_OPERATOR.id)}, ${sqlLit(PERSONAL_ORG)},
  'RA 5190 no silent defaults', 110, 'vrla');`;
  const battery = `INSERT INTO manufacturers (id, name, country)
VALUES (${sqlInt(MANUFACTURER_ID)}, ${sqlLit(MANUFACTURER)}, 'XX');
INSERT INTO batteries
  (id, manufacturer_id, model_name, product_range, chemistry, nominal_voltage, cell_count,
   nominal_capacity_ah, weight_kg, length_mm, width_mm, height_mm, design_life_years, tenant_id)
VALUES (${sqlInt(BATTERY_ID)}, ${sqlInt(MANUFACTURER_ID)}, ${sqlLit(BATTERY_MODEL)}, 'RA 5190',
  'VRLA', 12.0, 6, 100.0, 30.0, 330, 173, 220, 10, ${sqlLit("ebatt")});
INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps)
VALUES (${sqlInt(BATTERY_ID)}, 1.85, 60, 200.0);`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${users}\n${personalOrg}\n${memberships}\n${sessions}\n${project}\n${battery}`);
}

/** Rows matching `sql`'s single `n` column. */
function count(sql: string): number {
  const rows = runSqlite(sql);
  return Number(rows[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["users", 2, `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["sessions", 2, `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`],
    ["memberships", 2, `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OP_OPERATOR.id)}`],
    ["personal organisation", 1, `SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)} AND kind = 'personal'`],
    [
      "project", 1,
      `SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)} AND user_id = ${sqlLit(OP_OPERATOR.id)} AND org_id = ${sqlLit(PERSONAL_ORG)} AND system_voltage_v = 110 AND chemistry_preference = 'vrla'`,
    ],
    ["manufacturer", 1, `SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)}`],
    ["battery", 1, `SELECT COUNT(*) AS n FROM batteries WHERE id = ${sqlInt(BATTERY_ID)} AND model_name = ${sqlLit(BATTERY_MODEL)}`],
    ["discharge rate", 1, `SELECT COUNT(*) AS n FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)}`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A POST with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function callDryRun(body: unknown, cookie?: string): Promise<HostResponse> {
  const payload = JSON.stringify(body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
    "user-agent": "ebatt-ra-5190-probe",
  };
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path: DRY_RUN_PATH, method: "POST", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? HTTP_UNKNOWN, raw, json: parseJson(raw) });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-936 POST ${DRY_RUN_PATH} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function errorBody(res: HostResponse): Record<string, unknown> {
  return (res.json?.error ?? {}) as Record<string, unknown>;
}

/** RA-5190-select: the unchanged selection endpoint ranks the seeded fixture. */
async function selectLeg(): Promise<LegVerdict> {
  const body = {
    requiredCapacityAh: 100,
    systemVoltage: 48,
    chemistry: "VRLA",
    dischargeTimeMinutes: 60,
    peakCurrentA: 100,
    // EBATT-956 Sprint 2: the peak is checked at the peak duration (default 1
    // min). This fixture publishes only a 60-minute rate, so state the duration
    // its assertions already assume.
    peakDurationMinutes: 60,
    maxResults: 5,
  };
  const res = await probeFetch(
    `${BASE_URL}${SELECT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `${SESSION_COOKIE}=${OP_OPERATOR.sessionId}` },
      body: JSON.stringify(body),
    },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-936 RA-5190-select" },
  );
  if (res.status !== 200) return `POST ${SELECT_PATH} status ${res.status}: ${res.text.slice(0, 300)}`;
  const parsed = parseJson(res.text);
  const result = (parsed?.result ?? {}) as Record<string, unknown>;
  // The local D1 is shared with every other §8.A leg: 0810's #947 import leaves a VRLA
  // catalogue battery (80 Ah, a 1.85 V/cell 60 min rate) behind, and it outranks this
  // 100 Ah fixture on capacity fit. So assert the fixture is AMONG the ranked results
  // (recommendation or alternatives), never that it is the sole recommendation.
  const ranked = Array.isArray(result.alternatives) ? result.alternatives : [];
  const models = [result.recommendation, ...ranked]
    .map((entry) => (entry as { battery?: { model_name?: unknown } } | null | undefined)?.battery?.model_name)
    .filter((model): model is string => typeof model === "string");
  if (models.length === 0) return `no ranked candidates returned: ${res.text.slice(0, 300)}`;
  if (!models.includes(BATTERY_MODEL)) {
    return `${BATTERY_MODEL} absent from ranked candidates ${JSON.stringify(models)}`;
  }
  return null;
}

/** RA-5190-refuse: the operator dry-run returns the sizing refusal, not a battery. */
async function refuseLeg(): Promise<LegVerdict> {
  const res = await callDryRun(
    { tool: "recommendProjectBatteries", projectId: PROJECT_ID, input: { requirements: {} } },
    OP_OPERATOR.sessionId,
  );
  if (res.status !== 200) return `POST ${DRY_RUN_PATH} status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = (res.json?.result ?? {}) as Record<string, unknown>;
  if (result.needsInput !== true) return `result.needsInput ${String(result.needsInput)}`;
  const missing = Array.isArray(result.missing) ? result.missing.map(String) : [];
  for (const key of ["loads", "autonomyMinutes"]) {
    if (!missing.includes(key)) return `result.missing ${JSON.stringify(missing)} lacks ${key}`;
  }
  if ("recommendations" in result || "recommendation" in result) {
    return "refusal body contains a battery result";
  }
  return null;
}

/** SPEC §2.3: every remaining numeric `??` under src/lib/ai/tools, file + exact expression. */
const ALLOWLIST: Record<string, readonly string[]> = {
  "src/lib/ai/tools/battery-tools.ts": ["byCause[e.cause] ?? 0"],
  "src/lib/ai/tools/comms-tools.ts": ["params.links?.length ?? 0"],
  "src/lib/ai/tools/design-tools.ts": ["room?.length ?? 0", "room?.width ?? 0", "room?.height ?? 0"],
  "src/lib/ai/tools/project-document-tools.ts": ["doc.extractionConfidence ?? 0", "limit ?? 10"],
  "src/lib/ai/tools/quote-tools.ts": ["rest.quantity ?? 1"],
  "src/lib/ai/tools/workflow-tools.ts": [
    "params.agingFactor ?? 1.25",
    "params.designMargin ?? 0.1",
    "(data?.alternatives as unknown[])?.length ?? 0",
    "violations?.length ?? 0",
    "(data?.candidates as unknown[])?.length ?? 1",
    "(data?.complianceNotes as unknown[])?.length ?? 0",
    "(data?.warnings as unknown[])?.length ?? 0",
  ],
};
const NUMERIC_FALLBACK = /\?\?\s*\d/;
const SKIP_DIRS = new Set(["__tests__"]);

function collectTsFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectTsFiles(join(dir, entry.name), acc);
    } else if (entry.name.endsWith(".ts")) {
      acc.push(relative(process.cwd(), join(dir, entry.name)));
    }
  }
  return acc;
}

/** RA-5190-static: the numeric-fallback census, matched both directions (a stale entry fails). */
function staticLeg(): LegVerdict {
  const root = process.cwd();
  const files = collectTsFiles(join(root, "src", "lib", "ai", "tools"));
  if (files.length < 15) return `scanned only ${files.length} tool files`;
  const unmatched: string[] = [];
  const matched = new Set<string>();
  for (const rel of files) {
    const lines = readFileSync(join(root, rel), "utf-8").split("\n");
    lines.forEach((line, i) => {
      if (!NUMERIC_FALLBACK.test(line)) return;
      const needle = (ALLOWLIST[rel] ?? []).find((entry) => line.includes(entry));
      if (!needle) unmatched.push(`${rel}:${i + 1}: ${line.trim()}`);
      else matched.add(`${rel}\u0000${needle}`);
    });
  }
  if (unmatched.length > 0) return `unlisted numeric fallback: ${unmatched.join(" | ")}`;
  const stale = Object.entries(ALLOWLIST)
    .flatMap(([rel, needles]) => needles.map((needle) => ({ rel, needle })))
    .filter(({ rel, needle }) => !matched.has(`${rel}\u0000${needle}`))
    .map(({ rel, needle }) => `${rel}: "${needle}"`);
  return stale.length === 0 ? null : `stale allowlist: ${stale.join(", ")}`;
}

/** RA-5190-auth: below operator staff is 403; no cookie is 401. */
async function authLeg(): Promise<LegVerdict> {
  const forbidden = await callDryRun(
    { tool: "recommendProjectBatteries", projectId: PROJECT_ID, input: { requirements: {} } },
    NONADMIN.sessionId,
  );
  if (forbidden.status !== 403) return `POST as NONADMIN status ${forbidden.status}`;
  const err = errorBody(forbidden);
  if (err.type !== "authorization_error") return `error.type ${String(err.type)}`;
  if (err.message !== OPERATOR_ONLY_MESSAGE) return `error.message ${JSON.stringify(err.message)}`;
  if (forbidden.raw.includes('"result"')) return "refusal body contains a tool result";

  const anonymous = await callDryRun({ tool: "recommendProjectBatteries", input: { requirements: {} } });
  if (anonymous.status !== 401) return `POST with no cookie status ${anonymous.status}`;
  if (errorBody(anonymous).type !== "authentication_error") {
    return `error.type ${String(errorBody(anonymous).type)}`;
  }
  return null;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)}`) +
    count(`SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM manufacturers WHERE id = ${sqlInt(MANUFACTURER_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM batteries WHERE id = ${sqlInt(BATTERY_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM discharge_rates WHERE battery_id = ${sqlInt(BATTERY_ID)}`)
  );
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("5190-pre", host);
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    const problem = await preflightProblem();
    if (problem) {
      probe.fail("5190seed", problem);
      probe.finish();
      return;
    }
    try {
      seed();
      seeded = true;
      readBack();
      cleanup();
      seeded = false;
      const leftover = leftoverRows();
      probe.check(
        "5190seed",
        leftover === 0,
        leftover === 0
          ? "seeded and read back 2 users, 2 sessions, 2 memberships, 1 project, 1 battery; cleanup left 0 rows"
          : `${leftover} of the probe's rows remain`,
      );
    } catch (err) {
      probe.fail("5190seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
          seeded = false;
        } catch (err) {
          console.error(`EBATT-936 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    probe.finish();
    return;
  }

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("5190-pre", problem);
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("5190seed", async () => {
    seed();
    seeded = true;
    readBack();
    return null;
  });
  if (!seedOk) {
    try {
      cleanup();
      seeded = false;
    } catch (err) {
      console.error(`EBATT-936 cleanup failed: ${errorText(err)}`);
    }
    probe.finish();
    return;
  }

  try {
    await probe.leg("5190-select", selectLeg);
    await probe.leg("5190-refuse", refuseLeg);
    await probe.leg("5190-static", async () => staticLeg());
    await probe.leg("5190-auth", authLeg);
  } finally {
    if (seeded) {
      try {
        cleanup();
        seeded = false;
      } catch (err) {
        console.error(`EBATT-936 cleanup failed: ${errorText(err)}`);
      }
    }
  }
  const leftover = leftoverRows();
  const sharedTenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
  const sharedOrg = count(`SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`);
  probe.check(
    "5190-cleanup",
    leftover === 0 && sharedTenant === 1 && sharedOrg === 1,
    `left ${leftover} seeded row(s); shared tenants ${sharedTenant}, org_ebatt ${sharedOrg}`,
  );
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-936 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
