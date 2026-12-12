/**
 * EBATT-BUGFIX-3016 §8.A Runtime Acceptance — a battery saved through
 * POST /api/v1/user-batteries/confirm carries the saver's personal organisation id,
 * not NULL (issue ebatt-ai/ebatt#3016). Browser-free and model-free.
 *
 * Run against a real Workers preview with migrated local D1:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   BASE_URL=http://localhost:8788 npm run verify -- user-battery-org
 *
 * Seeds only its own `ra-bat3016-*` user, session and review-status extraction in
 * local D1, and deliberately NO organisations or memberships row: on unfixed code
 * 0093's `user_batteries_default_org` trigger then resolves NULL, so the probe is
 * RED; with the fix `ensurePersonalOrg` creates the personal org before the INSERT.
 * Every row is deleted in `finally`.
 *
 * Legs (each prints `PASS  RA-3016x` / `FAIL  RA-3016x`; exit 1 on any FAIL):
 *   RA-3016a  anonymous POST → 401 authentication_error (preview/route preflight)
 *   RA-3016b  authed POST of one battery → 200, success, savedCount=1, one batteryId
 *   RA-3016c  stored user_batteries.org_id equals organisations.id for the user (org_u_<user>)
 *
 * The builder can check the D1 seed without a preview:
 *   PROBE_SEED_ONLY=1 npx tsx scripts/verify-user-battery-org.ts
 */
import { runSqlite } from "./lib/local-d1-sqlite";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const COOKIE = SESSION_CONFIG.COOKIE_NAME;
const CONFIRM_ROUTE = "/api/v1/user-batteries/confirm";

const USER_ID = "3016b000-0000-4000-8000-000000000001";
const SESSION_ID = "3016b000-0000-4000-8000-0000000000a1";
const EXTRACTION_ID = "3016b000-0000-4000-8000-0000000000e1";
const EMAIL = "ra-bat3016-user@ra-bat3016.test";
const EMAIL_DOMAIN = "ra-bat3016.test";
const PERSONAL_ORG_ID = `org_u_${USER_ID}`;

const probe = createProbe("EBATT-BUGFIX-3016");

let seeded = false;

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

function parseJson(raw: string): Json | null {
  try {
    const value: unknown = JSON.parse(raw);
    return typeof value === "object" && value !== null ? (value as Json) : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** `error.type` from a shipped-envelope response, or "" when the body is not one. */
function errorType(call: ApiCall): string {
  const error = call.json?.error;
  if (typeof error !== "object" || error === null) return "";
  const type = (error as Json).type;
  return typeof type === "string" ? type : "";
}

/** `result` from a shipped-envelope response, or null when absent. */
function resultOf(call: ApiCall): Json | null {
  const result = call.json?.result;
  return typeof result === "object" && result !== null ? (result as Json) : null;
}

function baseHeaders(sessionId?: string): Record<string, string> {
  const headers: Record<string, string> = {
    "user-agent": "ebatt-ra-3016-probe",
    "x-forwarded-for": "127.0.0.1",
  };
  if (sessionId) headers.cookie = `${COOKIE}=${sessionId}`;
  return headers;
}

async function confirm(body: Record<string, unknown>, sessionId?: string): Promise<ApiCall> {
  const res = await probeFetch(`${BASE_URL}${CONFIRM_ROUTE}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      ...baseHeaders(sessionId),
      "content-type": "application/json",
    },
  }, { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-3016 POST confirm" });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

/** First column of the first row, as a string; "" when the query returned no row. */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const firstKey = Object.keys(row)[0];
  const value = row[firstKey];
  return value === null || value === undefined ? "" : String(value);
}

/** Deletes every D1 row this probe owns, FK-safe (children first). */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM user_discharge_rates
 WHERE user_battery_id IN (SELECT id FROM user_batteries WHERE user_id = ${sqlLit(USER_ID)});
DELETE FROM user_batteries WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM user_datasheet_extractions
 WHERE user_id = ${sqlLit(USER_ID)} OR id = ${sqlLit(EXTRACTION_ID)};
DELETE FROM memberships
 WHERE user_id = ${sqlLit(USER_ID)}
    OR org_id IN (SELECT id FROM organisations WHERE personal_user_id = ${sqlLit(USER_ID)});
DELETE FROM organisations WHERE personal_user_id = ${sqlLit(USER_ID)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)} OR user_id = ${sqlLit(USER_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)} OR email = ${sqlLit(EMAIL)};`);
}

/** Seeds this probe's user, session and review-status extraction, and no organisation row. */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(EMAIL)}, 1, ${sqlLit(EMAIL_DOMAIN)}, 'business',
   'RA', '3016-user', 'active', 'ebatt', 'user');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO user_datasheet_extractions (id, user_id, filename, r2_key, status)
VALUES
  (${sqlLit(EXTRACTION_ID)}, ${sqlLit(USER_ID)}, 'ra-bat3016.pdf', NULL, 'review');`);
}

/** RA-3016a: no cookie is refused before any write; a dead preview is a FAIL. */
async function legA(): Promise<string | null> {
  const r = await confirm({});
  return r.status === 401 && errorType(r) === "authentication_error"
    ? null
    : `POST ${r.status} error.type=${errorType(r)}; ${r.text.slice(0, 300)}`;
}

/** RA-3016b: the audited save succeeds and returns one battery id. */
async function legB(): Promise<string | null> {
  const r = await confirm({
    extractionId: EXTRACTION_ID,
    manufacturer: "RA",
    batteries: [{
      model_name: "RA-3016 12V100",
      chemistry: "VRLA",
      nominal_voltage: 12,
      nominal_capacity_ah: 100,
    }],
    dischargeRates: [],
  }, SESSION_ID);
  const result = resultOf(r);
  const ids = result?.batteryIds;
  const ok = r.status === 200 && r.json?.success === true &&
    result?.savedCount === 1 && Array.isArray(ids) && ids.length === 1 &&
    typeof ids[0] === "string" && ids[0].length > 0;
  return ok
    ? null
    : `POST ${r.status} success=${String(r.json?.success)} savedCount=${String(result?.savedCount)} ` +
      `batteryIds=${JSON.stringify(ids)}; ${r.text.slice(0, 300)}`;
}

/** RA-3016c: the stored row carries the saver's personal org id, not NULL. */
async function legC(): Promise<string | null> {
  const saved = valueOf(
    `SELECT id FROM user_batteries WHERE user_id = ${sqlLit(USER_ID)} ORDER BY created_at DESC LIMIT 1`,
  );
  if (saved === "") return "no user_batteries row stored for the fixture user";
  const storedOrg = valueOf(`SELECT org_id FROM user_batteries WHERE id = ${sqlLit(saved)}`);
  const personalOrg = valueOf(
    `SELECT id FROM organisations WHERE personal_user_id = ${sqlLit(USER_ID)}`,
  );
  const ok = storedOrg !== "" && personalOrg !== "" &&
    storedOrg === personalOrg && personalOrg === PERSONAL_ORG_ID;
  return ok
    ? null
    : `stored org_id=${JSON.stringify(storedOrg)} personal org=${JSON.stringify(personalOrg)} ` +
      `expected=${JSON.stringify(PERSONAL_ORG_ID)}`;
}

async function main(): Promise<void> {
  if (process.env.PROBE_SEED_ONLY === "1") {
    try {
      cleanup();
      seed();
      const userRows = valueOf(`SELECT COUNT(*) FROM users WHERE id = ${sqlLit(USER_ID)}`);
      const sessionRows = valueOf(`SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`);
      const extractionRows = valueOf(
        `SELECT COUNT(*) FROM user_datasheet_extractions WHERE id = ${sqlLit(EXTRACTION_ID)}`,
      );
      const orgRows = valueOf(
        `SELECT COUNT(*) FROM organisations WHERE personal_user_id = ${sqlLit(USER_ID)}`,
      );
      cleanup();
      probe.check(
        "3016seed",
        userRows === "1" && sessionRows === "1" && extractionRows === "1" && orgRows === "0",
        `users=${userRows} sessions=${sessionRows} extractions=${extractionRows} orgs=${orgRows} ` +
          "(seed + readback + cleanup)",
      );
    } catch (error) {
      try {
        cleanup();
      } catch (cleanupError) {
        void cleanupError;
      }
      probe.fail("3016seed", errorText(error));
    }
    probe.finish();
    return;
  }

  let preflightDetail = "";
  try {
    cleanup();
    seed();
    seeded = true;
    console.log(`EBATT-BUGFIX-3016 seeded ${EMAIL}; BASE_URL=${BASE_URL}`);

    const aOk = await probe.leg("3016a", async () => {
      try {
        return await legA();
      } catch (error) {
        preflightDetail = errorText(error);
        throw error;
      }
    });
    if (!aOk) {
      const detail = preflightDetail || "preflight RA-3016a failed — the preview did not answer";
      probe.fail("3016b", detail);
      probe.fail("3016c", detail);
    } else {
      const bOk = await probe.leg("3016b", legB);
      if (!bOk) {
        probe.fail("3016c", "RA-3016b did not save a battery, so there is no stored row to read");
      } else {
        await probe.leg("3016c", legC);
      }
    }
  } catch (error) {
    probe.fail("3016-setup", errorText(error));
  } finally {
    if (seeded) {
      try {
        cleanup();
      } catch (error) {
        probe.fail("3016clean", errorText(error));
      }
    }
  }
  probe.finish();
}

if (process.argv[1]?.endsWith("verify-user-battery-org.ts")) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-3016 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
