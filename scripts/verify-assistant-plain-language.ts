/**
 * EBATT-955 §8.A Runtime Acceptance — the Assistant's user-facing text carries no internal
 * tool or parameter name. Browser-free, same-origin, local-D1 backed. No Anthropic key and no
 * model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-plain-language
 *   npx tsx scripts/verify-assistant-plain-language.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra955 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them
 * in a finally, gated on a `seeded` flag. It refuses a non-local BASE_URL before any SQL. Every
 * dry-run request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded
 * session resolves to the ebatt tenant.
 *
 *   OP_OPERATOR  role admin; org_ebatt operator membership → operator staff
 *   NONADMIN     role admin, no membership                 → below the operator floor
 *
 * Legs (each prints `PASS  RA-955…` / `FAIL  RA-955…`; exit 1 on any FAIL):
 *   RA-955seed     the two users, two sessions and one operator membership read back.
 *   RA-955prompt   the runtime prompt carries the three wording rules and the user-words offer,
 *                  not the old tool-naming offer; the source file is still 657 lines.
 *   RA-955label    the sanitiser rewrites the #3192 label and the parameter names, keeps the
 *                  clean-label table byte-identical, is idempotent and clears its own detector.
 *   RA-955preview  the operator dry-run returns the sanitised label/message/context on a real
 *                  Workers preview (the deployed suggestNextActions boundary).
 *   RA-955auth     the non-operator admin gets 403, no cookie gets 401; neither body carries a
 *                  result — the widened allowlist did not widen access.
 *   RA-955z        cleanup leaves none of the probe's rows behind; the shared tenant and
 *                  org_ebatt survive.
 *
 * RA-955legB is model-dependent (the reply wording) and is printed as an explicit SKIP, never a
 * PASS: replay the T1 step-4 prompt on a preview with ANTHROPIC_API_KEY; not run in CI.
 */
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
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
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-955");
let seeded = false;

interface Fixture {
  readonly id: string;
  readonly email: string;
  readonly role: "user" | "admin";
  readonly sessionId: string;
}

const OP_OPERATOR: Fixture = {
  id: "ra955-op",
  email: "ra955-op@e2e.invalid",
  role: "admin",
  sessionId: "ra955-op-session",
};
const NONADMIN: Fixture = {
  id: "ra955-nonadmin",
  email: "ra955-nonadmin@e2e.invalid",
  role: "admin",
  sessionId: "ra955-nonadmin-session",
};
const USERS = [OP_OPERATOR, NONADMIN];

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
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-955 preview reachability (hostless)" },
  );
  if (res.status !== 401) {
    return `POST ${BASE_URL}${DRY_RUN_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
  }
  return null;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE id IN (${sessionIds()});
DELETE FROM users WHERE id IN (${userIds()});`);
}

/** Delete-then-insert the two users, their sessions and the one operator membership. */
function seed(): void {
  cleanup();
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(f.id)}, ${sqlLit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '955', 'active', ${sqlLit("ebatt")}, ${sqlLit(f.role)});`).join("\n");
  const sessions = USERS.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(f.sessionId)}, ${sqlLit(f.id)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);`).join("\n");
  const membership = `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES (${sqlLit(OP_OPERATOR.id)}, ${sqlLit("org_ebatt")}, 'admin', 'operator');`;
  runSqlite(`${users}\n${sessions}\n${membership}`);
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
    [
      "operator membership", 1,
      `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OP_OPERATOR.id)} AND org_id = ${sqlLit("org_ebatt")} AND source = 'operator'`,
    ],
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
function call(body: unknown, cookie?: string): Promise<HostResponse> {
  const payload = JSON.stringify(body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
    "user-agent": "ebatt-ra-955-probe",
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
      req.destroy(new Error(`EBATT-955 POST ${DRY_RUN_PATH} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function errorBody(res: HostResponse): Record<string, unknown> {
  return (res.json?.error ?? {}) as Record<string, unknown>;
}

const OLD_OFFER = "offer to proceed with `analyzeProjectSpec`";
const NEW_OFFER = "offer to analyse the project specification using these values";
const RULES = [
  "never name a tool, parameter or code identifier",
  'Say a result "already reflects" new inputs only when a tool result in this turn carries those inputs',
  "Never narrate a correction",
];

/** RA-955prompt: the runtime prompt states the rules and the source file did not grow. */
async function promptLeg(): Promise<LegVerdict> {
  const { BATTERY_ASSISTANT_PROMPT } = await import("../src/lib/ai/system-prompts");
  if (BATTERY_ASSISTANT_PROMPT.includes(OLD_OFFER)) return `prompt still carries ${JSON.stringify(OLD_OFFER)}`;
  if (!BATTERY_ASSISTANT_PROMPT.includes(NEW_OFFER)) return `prompt lacks ${JSON.stringify(NEW_OFFER)}`;
  const missing = RULES.find((rule) => !BATTERY_ASSISTANT_PROMPT.includes(rule));
  if (missing !== undefined) return `prompt lacks rule ${JSON.stringify(missing)}`;
  if (!BATTERY_ASSISTANT_PROMPT.includes("calculateIEEE485")) return "prompt lost calculateIEEE485";
  const source = readFileSync(join(process.cwd(), "src/lib/ai/system-prompts.ts"), "utf-8");
  const lines = (source.endsWith("\n") ? source.slice(0, -1) : source).split("\n").length;
  return lines <= 657 ? null : `src/lib/ai/system-prompts.ts is ${lines} lines (max 657)`;
}

const ISSUE_LABEL = "Run analyzeProjectSpec with these extracted params";
const CLEAN_LABELS = [
  "Assess design risk",
  "Request quote",
  "Download IEEE 485 sizing report",
  "Open the H2 zones card",
  "Check LiFePO4 cycle life",
  "View 3D room layout",
  "View the kW and kWh figures",
  "Run IEEE 485 sizing with EverExceed 6-GFM-100",
  "Compare EnerSys PowerSafe and NetSure",
  "Size the 33 kV substation battery",
];

/** RA-955label: the static sanitiser table on the deployed module's source. */
async function labelLeg(): Promise<LegVerdict> {
  const { plainActionLabel, plainLanguageText, hasInternalIdentifier } = await import(
    "../src/lib/ai/tools/plain-language"
  );
  const issue = plainActionLabel(ISSUE_LABEL);
  if (issue !== "Analyse the project specification with these values") return `#3192 label → ${JSON.stringify(issue)}`;
  const momentary = plainActionLabel("Check momentaryLoadWatts");
  if (momentary !== "Check momentary load") return `momentaryLoadWatts → ${JSON.stringify(momentary)}`;
  const duration = plainLanguageText("momentaryDurationSeconds");
  if (duration !== "momentary load duration") return `momentaryDurationSeconds → ${JSON.stringify(duration)}`;
  for (const label of CLEAN_LABELS) {
    if (plainActionLabel(label) !== label) return `clean label rewritten: ${JSON.stringify(label)} → ${JSON.stringify(plainActionLabel(label))}`;
    if (plainLanguageText(label) !== label) return `clean text rewritten: ${JSON.stringify(label)}`;
  }
  const sanitised = [issue, momentary, duration, ...CLEAN_LABELS];
  for (const text of sanitised) {
    // Idempotence is the label function on its own output (SPEC 4.1): the plainLanguageText
    // output stays sentence-safe lower-case, so plainActionLabel may capitalise it once.
    const labelled = plainActionLabel(text);
    if (plainActionLabel(labelled) !== labelled) return `not idempotent: ${JSON.stringify(text)}`;
    if (hasInternalIdentifier(text)) return `still internal: ${JSON.stringify(text)}`;
  }
  if (!hasInternalIdentifier(ISSUE_LABEL) || !hasInternalIdentifier("momentaryDurationSeconds")) {
    return "detector failed to flag a raw identifier";
  }
  return null;
}

const PREVIEW_BODY = {
  tool: "suggestNextActions",
  input: {
    context: "analyzeProjectSpec extracted the design values",
    actions: [
      { id: "go", label: "Run analyzeProjectSpec with these extracted params", message: "Go" },
      { id: "check", label: "Check momentaryLoadWatts", message: "Check" },
    ],
  },
};
/** An independent camelCase detector: a sanitiser bug must not make its own leg pass. */
const CAMEL_CASE = /[a-z]{2,}[a-z0-9]*[A-Z]/;

/** RA-955preview: the deployed operator dry-run returns sanitised user-facing text. */
async function previewLeg(): Promise<LegVerdict> {
  const res = await call(PREVIEW_BODY, OP_OPERATOR.sessionId);
  if (res.status !== 200) return `POST ${DRY_RUN_PATH} status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = (res.json?.result ?? {}) as Record<string, unknown>;
  const actions = Array.isArray(result.actions)
    ? result.actions.filter((a): a is Record<string, unknown> => typeof a === "object" && a !== null)
    : [];
  if (actions[0]?.label !== "Analyse the project specification with these values") {
    return `actions[0].label ${JSON.stringify(actions[0]?.label)}`;
  }
  if (actions[1]?.label !== "Check momentary load") return `actions[1].label ${JSON.stringify(actions[1]?.label)}`;
  if (actions[0]?.message !== "Go") return `actions[0].message ${JSON.stringify(actions[0]?.message)}`;
  const context = typeof result.context === "string" ? result.context : "";
  if (context.includes("analyzeProjectSpec")) return `context names the tool: ${JSON.stringify(context)}`;
  if (CAMEL_CASE.test(context)) return `context carries a camelCase token: ${JSON.stringify(context)}`;
  return null;
}

/** RA-955auth: below operator staff is 403; no cookie is 401; neither body has a result. */
async function authLeg(): Promise<LegVerdict> {
  const forbidden = await call(PREVIEW_BODY, NONADMIN.sessionId);
  if (forbidden.status !== 403) return `POST as NONADMIN status ${forbidden.status}`;
  if (errorBody(forbidden).type !== "authorization_error") return `error.type ${String(errorBody(forbidden).type)}`;
  if (forbidden.raw.includes('"result"')) return "refusal body contains a tool result";

  const anonymous = await call(PREVIEW_BODY);
  if (anonymous.status !== 401) return `POST with no cookie status ${anonymous.status}`;
  if (errorBody(anonymous).type !== "authentication_error") return `error.type ${String(errorBody(anonymous).type)}`;
  if (anonymous.raw.includes('"result"')) return "anonymous body contains a tool result";
  return null;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`)
  );
}

/** The model-dependent reply wording is never a CI leg; print it as an explicit SKIP. */
function skipLegB(): void {
  console.log(
    "[ra-955] SKIP RA-955legB — model-dependent: replay the T1 step-4 prompt on a preview with ANTHROPIC_API_KEY; not run in CI",
  );
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("955-pre", host);
    skipLegB();
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    const problem = await preflightProblem();
    if (problem) {
      probe.fail("955seed", problem);
      skipLegB();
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
        "955seed",
        leftover === 0,
        leftover === 0
          ? "seeded and read back 2 users, 2 sessions, 1 operator membership; cleanup left 0 rows"
          : `${leftover} of the probe's rows remain`,
      );
    } catch (err) {
      probe.fail("955seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
          seeded = false;
        } catch (err) {
          console.error(`EBATT-955 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    skipLegB();
    probe.finish();
    return;
  }

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("955-pre", problem);
    skipLegB();
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("955seed", async () => {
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
      console.error(`EBATT-955 cleanup failed: ${errorText(err)}`);
    }
    skipLegB();
    probe.finish();
    return;
  }

  try {
    await probe.leg("955prompt", promptLeg);
    await probe.leg("955label", labelLeg);
    await probe.leg("955preview", previewLeg);
    await probe.leg("955auth", authLeg);
  } finally {
    if (seeded) {
      try {
        cleanup();
        seeded = false;
      } catch (err) {
        console.error(`EBATT-955 cleanup failed: ${errorText(err)}`);
      }
    }
  }
  const leftover = leftoverRows();
  const sharedTenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
  const sharedOrg = count("SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'");
  probe.check(
    "955z",
    leftover === 0 && sharedTenant === 1 && sharedOrg === 1,
    `left ${leftover} seeded row(s); shared tenants ${sharedTenant}, org_ebatt ${sharedOrg}`,
  );
  skipLegB();
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-955 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
