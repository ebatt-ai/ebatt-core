/**
 * EBATT-283 §8.A runtime acceptance — cal.com booking webhook (browser-free).
 *
 * Mirrors scripts/verify-expert-reply-runtime.ts (EBATT-269): a deterministic,
 * same-origin probe against a REAL Workers runtime (opennextjs-cloudflare
 * preview on $BASE_URL), the reliable disproof of the live-Worker-500 class
 * (drawings-500, #304 — unit tests mock workerd, so a route can be green in CI
 * and 500 on the edge). It exercises POST /api/webhooks/calcom (the S3 route)
 * end-to-end: read RAW body → Web-Crypto HMAC verify → Zod parse → resolve the
 * expert_requests row from booking metadata → linkBookingToExpertRequest.
 *
 * It seeds its own minimal fixture (one expert_requests row + FK parents) via
 * `wrangler d1 execute --local`, which writes the SAME local SQLite the running
 * preview reads live (proven concurrent-seed pattern — the 269 job re-seeds
 * mid-run). Scripts run under tsx/node, NOT workerd, so node:crypto / fs / os /
 * path / child_process here are outside guard:worker scope (SPEC §5 S4).
 *
 * The signed POST clears the route's HMAC gate only if this script's secret
 * matches the preview Worker's CALCOM_WEBHOOK_SECRET. The CI job writes that
 * secret to .dev.vars before the preview starts and exports the same value to
 * this step; a mismatch (or a missing secret) surfaces as the route's 503 and
 * a crystal-clear FAIL here, not a silent pass.
 *
 * Prereqs (CI does these; for a local run mirror them):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # applies 0056
 *   echo "CALCOM_WEBHOOK_SECRET=<secret>" >> .dev.vars
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 CALCOM_WEBHOOK_SECRET=<secret> tsx scripts/verify-calcom-webhook-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending status
 * + the calcom_webhook_* log line is in the preview output). The full browser
 * embed click-through (S5) is deferred to the non-blocking e2e job — no
 * Playwright in-dispatch (SPEC §8.A).
 */
import { createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = "/api/webhooks/calcom";
/** MUST equal the preview Worker's CALCOM_WEBHOOK_SECRET (see header). */
const SECRET = process.env.CALCOM_WEBHOOK_SECRET ?? "calcom-e2e-test-secret";
const SIGNATURE_HEADER = "x-cal-signature-256";
const D1_NAME = "DB"; // stable DB binding, not the drifting ebatt-users-vN name (EBATT-344)
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Deterministic fixture (fixed UUIDs; idempotent — cleared before each run). */
const FIXTURE = {
  tenantId: "ebatt",
  userId: "283ca1c0-0000-4000-8000-000000000001",
  projectContextId: "283ca1c0-0000-4000-8000-000000000002",
  requestId: "283ca1c0-0000-4000-8000-000000000003",
  bookingUid: "e2e-calcom-booking-283",
  startTime: "2026-07-01T15:00:00.000Z",
} as const;

/** startTime → unix seconds; mirrors startTimeToUnixSeconds (src/lib/expert/calcom.ts). */
const EXPECTED_SCHEDULED_AT = Math.floor(Date.parse(FIXTURE.startTime) / 1000);

/** Minimal seed: one expert_requests row + its FK parents (doc/thread/expert all NULL). */
function buildSeedSql(f: typeof FIXTURE): string {
  return `
PRAGMA foreign_keys = OFF;

-- Idempotent cleanup (child-first), so a re-run does not hit a PK conflict.
DELETE FROM expert_requests  WHERE id = '${f.requestId}';
DELETE FROM project_contexts WHERE id = '${f.projectContextId}';
DELETE FROM users            WHERE id = '${f.userId}';

INSERT OR IGNORE INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email,
   cors_origin, cookie_domain, stripe_product_prefix, source_site, is_active)
VALUES
  ('${f.tenantId}', 'ebatt', 'ebatt.ai', 'eBatt.ai',
   'noreply@ebatt.ai', 'support@ebatt.ai', 'https://ebatt.ai', 'ebatt.ai',
   'ebatt_', 'ebatt', 1);

INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  ('${f.userId}', 'e2e-calcom@ebatt.ai', 1, 'ebatt.ai', 'business',
   'Cal', 'Booker', 'active', '${f.tenantId}', 'user');

INSERT INTO project_contexts
  (id, user_id, name, tenant_id, project_code, stage)
VALUES
  ('${f.projectContextId}', '${f.userId}', 'EBATT-283 Calcom E2E',
   '${f.tenantId}', 'E2E-283', 3);

INSERT INTO expert_requests
  (id, tenant_id, user_id, project_context_id, status,
   question_body, include_chat_transcript, credits_charged, submitted_at)
VALUES
  ('${f.requestId}', '${f.tenantId}', '${f.userId}', '${f.projectContextId}',
   'pending', 'EBATT-283 §8.A runtime probe seed question.', 0, 5, unixepoch());
`.trim();
}

function execWrangler(extraArgs: string[]): string {
  return execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, ...extraArgs],
    { encoding: "utf8" },
  );
}

function seed(): void {
  const dir = mkdtempSync(join(tmpdir(), "ebatt-283-calcom-seed-"));
  const file = join(dir, "seed.sql");
  writeFileSync(file, buildSeedSql(FIXTURE), "utf8");
  execWrangler(["--file", file]);
}

interface BookingRow {
  calcom_booking_uid: string | null;
  scheduled_at: number | null;
  booking_status: string | null;
}

/**
 * wrangler 4.x `d1 execute --local --json` serializes SQL NULL as the JS string
 * "null" (verified 4.62.0), so map that back to a real null. Safe: our real
 * column values (the uid, 'booked') are never the literal string "null". A
 * future wrangler that emits proper null passes through unchanged.
 */
function denull<T>(v: T): T | null {
  return (v as unknown) === "null" ? null : v;
}

/** Read the booking columns back from local D1 (the same DB the preview wrote to). */
function readBookingRow(): BookingRow | null {
  const out = execWrangler([
    "--json",
    "--command",
    `SELECT calcom_booking_uid, scheduled_at, booking_status FROM expert_requests WHERE id = '${FIXTURE.requestId}'`,
  ]);
  const start = out.indexOf("[");
  const end = out.lastIndexOf("]");
  if (start < 0 || end < start) return null;
  const parsed = JSON.parse(out.slice(start, end + 1)) as Array<{ results: BookingRow[] }>;
  const row = parsed[0]?.results?.[0];
  if (!row) return null;
  return {
    calcom_booking_uid: denull(row.calcom_booking_uid),
    scheduled_at: denull(row.scheduled_at),
    booking_status: denull(row.booking_status),
  };
}

async function postWebhook(rawBody: string, signature: string | null): Promise<number> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (signature !== null) headers[SIGNATURE_HEADER] = signature;
  // #557: bounded, non-retrying — a valid-signature webhook writes booking
  // fields onto expert_requests, so it is NOT idempotent (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    { method: "POST", headers, body: rawBody },
    { label: "§8.A cal.com webhook" },
  );
  return res.status;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[§8.A] cal.com webhook runtime acceptance against ${BASE_URL}`);
  console.log("[§8.A] seeding expert_requests fixture row in local D1…");
  seed();

  // The exact bytes cal.com would sign — the HMAC is over this string and the
  // route reads it back with request.text(), so we send `rawBody` verbatim.
  const rawBody = JSON.stringify({
    triggerEvent: "BOOKING_CREATED",
    payload: {
      uid: FIXTURE.bookingUid,
      startTime: FIXTURE.startTime,
      metadata: { expertRequestId: FIXTURE.requestId },
    },
  });
  const goodSig = createHmac("sha256", SECRET).update(rawBody).digest("hex");

  // 1. Bad signature → 401 (HMAC gate; NOT a 500/503), and no DB write.
  const badStatus = await postWebhook(rawBody, "0".repeat(goodSig.length));
  check("bad signature → 401", badStatus === 401, `got ${badStatus}`);
  const afterBad = readBookingRow();
  check(
    "bad signature did NOT write the booking",
    afterBad?.calcom_booking_uid == null,
    JSON.stringify(afterBad),
  );

  // 1b. Signed PING (cal.com "Ping test") → 2xx ack, and it writes NOTHING
  // (EBATT-291). Runs here while the fixture row is still unwritten so the
  // no-write assertion reads a still-null calcom_booking_uid; the ack returns
  // before any D1 access, so this must hold before the BOOKING_CREATED step.
  const pingBody = JSON.stringify({ triggerEvent: "PING", payload: { type: "Test" } });
  const pingSig = createHmac("sha256", SECRET).update(pingBody).digest("hex");
  const pingStatus = await postWebhook(pingBody, pingSig);
  check(
    "signed PING → 2xx (no live-Worker 500)",
    pingStatus >= 200 && pingStatus < 300,
    `got ${pingStatus}`,
  );
  const afterPing = readBookingRow();
  check(
    "PING did NOT write the booking (calcom_booking_uid stays null)",
    afterPing?.calcom_booking_uid == null,
    JSON.stringify(afterPing),
  );

  // 2. Correctly-signed BOOKING_CREATED → 2xx (never 500 — the point of this gate).
  const okStatus = await postWebhook(rawBody, goodSig);
  check(
    "signed BOOKING_CREATED → 2xx (no live-Worker 500)",
    okStatus >= 200 && okStatus < 300,
    `got ${okStatus}`,
  );

  // 3. The seeded row now carries calcom_booking_uid + scheduled_at + status.
  const row = readBookingRow();
  check(
    "row.calcom_booking_uid populated",
    row?.calcom_booking_uid === FIXTURE.bookingUid,
    JSON.stringify(row),
  );
  check(
    "row.scheduled_at populated",
    row?.scheduled_at === EXPECTED_SCHEDULED_AT,
    JSON.stringify(row),
  );
  check("row.booking_status === 'booked'", row?.booking_status === "booked", JSON.stringify(row));

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all cal.com webhook runtime acceptance assertions passed.");
}

void main();
