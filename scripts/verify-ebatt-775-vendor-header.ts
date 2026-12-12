/**
 * EBATT-775 §8.A Runtime Acceptance — on /manufacturer/* the site header reads the vendor session
 * (ebatt_mfr_session), names a signed-in vendor, and hides the buyer "Sign in" / "Sign up" (walkthrough
 * Q8). Against a routes-stripped Workers preview whose local D1 is migrated:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-775-vendor-header
 * Browser-free legs (CI):
 *   RA-775a the fixture manufacturer, vendor user and session rows are inserted (one each);
 *   RA-775b GET /api/v1/manufacturer/auth/check with the fixture cookie -> 200, authenticated, the
 *           fixture email; without a cookie -> 401 (the session the browser legs use is valid);
 *   RA-775c GET /manufacturer/portal with the cookie -> 200, and one served chunk carries both
 *           `vendor-header-identity` and the vendor-check URL (the deployed bundle has the change);
 *   RA-775z cleanup: the three fixture rows are deleted and re-count to 0.
 * Browser legs RA-775B1–B6 (VENDOR_HEADER_BROWSER=1, Playwright Chromium) live in
 * scripts/lib/ebatt-775-browser-legs.ts and are Tester-run; without the variable this probe prints
 * one NOTE line and records nothing for them.
 * Own fixture only (manufacturer 977501, 775e… ids), deleted before seeding and again at the end.
 * Local-only: a non-local BASE_URL is one FAIL before any seed. No model call, email or buyer write.
 * A FAIL prints statuses, counts and field checks, never a response body.
 */
import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { chunksContaining, reachableChunks } from "./lib/served-chunks";
import { runBrowserLegs } from "./lib/ebatt-775-browser-legs";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";

/** This probe's own rows; no other leg reads manufacturer 977501 or the 775e… ids. */
export const FIXTURE_775 = {
  manufacturerId: 977501,
  manufacturerName: "RA-775 Vendor Header Probe",
  userId: "775e0000-0000-4000-8000-000000000001",
  email: "ra-775-vendor@vendor.example",
  sessionId: "775e0000-0000-4000-8000-000000000002ra775vendorheader",
} as const;

/** 2100-01-01T00:00:00Z in unix seconds (as scripts/seed-ebatt-333-schedules-e2e.ts). */
const FAR_FUTURE_UNIX = 4102444800;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const MFR_CHECK_PATH = "/api/v1/manufacturer/auth/check";
const PORTAL_PATH = "/manufacturer/portal";
const NEEDLE_IDENTITY = "vendor-header-identity";
const LABEL = "EBATT-775";

const MFR = sqlInt(FIXTURE_775.manufacturerId);
const USER = sqlLit(FIXTURE_775.userId);
const SESSION = sqlLit(FIXTURE_775.sessionId);

/** Row counts of the three fixture rows, in seed order. */
function fixtureCounts(): { manufacturers: number; users: number; sessions: number } {
  const rows = runSqlite(`SELECT
  (SELECT COUNT(*) FROM manufacturers WHERE id = ${MFR}) AS manufacturers,
  (SELECT COUNT(*) FROM manufacturer_users WHERE id = ${USER}) AS users,
  (SELECT COUNT(*) FROM manufacturer_sessions WHERE id = ${SESSION}) AS sessions;`);
  const row = rows[0] ?? {};
  return { manufacturers: Number(row.manufacturers), users: Number(row.users), sessions: Number(row.sessions) };
}

/** Deletes only this probe's rows, children before parents. */
export function cleanup(): void {
  runSqlite(`DELETE FROM manufacturer_sessions WHERE id = ${SESSION};
DELETE FROM manufacturer_users WHERE id = ${USER};
DELETE FROM manufacturers WHERE id = ${MFR};`);
}

/** Seeds one active vendor user with a far-future session (columns as migrations 0003, 0041, 0009). */
export function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO manufacturers (id, name) VALUES (${MFR}, ${sqlLit(FIXTURE_775.manufacturerName)});
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, last_name, role, email_verified, account_status)
VALUES (${USER}, ${MFR}, ${sqlLit(FIXTURE_775.email)}, 'RA775', 'Vendor', 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active)
VALUES (${SESSION}, ${USER}, ${sqlInt(FAR_FUTURE_UNIX)}, 1);`);
}

type Get = (path: string, withCookie: boolean) => Promise<{ status: number; text: string }>;

function makeGet(baseUrl: string, timeoutMs: number): Get {
  const cookie = `${MFR_SESSION_CONFIG.COOKIE_NAME}=${FIXTURE_775.sessionId}`;
  return async (path, withCookie) => {
    const r = await probeFetch(
      `${baseUrl}${path}`,
      { method: "GET", headers: withCookie ? { cookie } : {} },
      { timeoutMs, label: `${LABEL} GET ${path}` },
    );
    return { status: r.status, text: r.text };
  };
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** RA-775b: the fixture session is a signed-in vendor on the Worker; no cookie is 401. */
async function vendorCheckLeg(get: Get): Promise<LegVerdict> {
  const signedIn = await get(MFR_CHECK_PATH, true);
  const body = parseJson(signedIn.text);
  const manufacturer = (body?.manufacturer ?? null) as Record<string, unknown> | null;
  const authenticated = body?.authenticated === true;
  const emailMatches = manufacturer?.email === FIXTURE_775.email;
  const anonymous = await get(MFR_CHECK_PATH, false);
  const ok = signedIn.status === 200 && authenticated && emailMatches && anonymous.status === 401;
  return ok
    ? null
    : `with cookie: HTTP ${signedIn.status}, authenticated=${String(authenticated)}, email matches=${String(emailMatches)}; without cookie: HTTP ${anonymous.status} (expected 200, true, true; 401)`;
}

/** RA-775c: the portal page serves a chunk carrying both the identity marker and the check URL. */
async function bundleLeg(get: Get, baseUrl: string): Promise<LegVerdict> {
  const page = await get(PORTAL_PATH, true);
  if (page.status !== 200) return `GET ${PORTAL_PATH}: HTTP ${page.status}, expected 200`;
  const walk = await reachableChunks(baseUrl, page.text, { label: LABEL });
  if (walk.capped) return `chunk walk from ${PORTAL_PATH} hit the cap at ${walk.bodies.size} chunks`;
  const urlHits = new Set(chunksContaining(walk.bodies, MFR_CHECK_PATH));
  const identityHits = chunksContaining(walk.bodies, NEEDLE_IDENTITY);
  const both = identityHits.filter((path) => urlHits.has(path));
  if (both.length === 0) {
    return `0 of ${walk.bodies.size} walked chunks carry both "${NEEDLE_IDENTITY}" and "${MFR_CHECK_PATH}" (${identityHits.length} carry the marker, ${urlHits.size} the URL; ${walk.failed.size} non-200)`;
  }
  console.log(`NOTE  ${both.length} of ${walk.bodies.size} walked chunks carry both needles: ${both.join(", ")}`);
  return null;
}

/** Seeds, runs RA-775a–c and the opted-in browser legs, then cleans up and records RA-775z. */
async function runLegs(probe: Probe, baseUrl: string, get: Get): Promise<void> {
  try {
    seed();
    const after = fixtureCounts();
    probe.check(
      "775a",
      after.manufacturers === 1 && after.users === 1 && after.sessions === 1,
      `fixture rows manufacturers=${after.manufacturers} users=${after.users} sessions=${after.sessions} (expected 1 each)`,
    );
    await probe.leg("775b", () => vendorCheckLeg(get));
    await probe.leg("775c", () => bundleLeg(get, baseUrl));
    if (process.env.VENDOR_HEADER_BROWSER === "1") {
      await runBrowserLegs(probe, { baseUrl, session: FIXTURE_775.sessionId, email: FIXTURE_775.email });
    } else {
      console.log("NOTE  RA-775B1..B6 skipped: set VENDOR_HEADER_BROWSER=1 (Playwright Chromium) to run them");
    }
  } catch (error) {
    probe.fail("775-setup", errorText(error));
  } finally {
    // The rows are this probe's own ids (seed() deletes any prior copy first), so cleanup is unconditional.
    await probe.leg("775z", async () => {
      cleanup();
      const left = fixtureCounts();
      return left.manufacturers === 0 && left.users === 0 && left.sessions === 0
        ? null
        : `rows left manufacturers=${left.manufacturers} users=${left.users} sessions=${left.sessions} (expected 0 each)`;
    });
  }
}

async function main(): Promise<void> {
  const baseUrl = process.env.BASE_URL ?? "http://localhost:8788";
  const timeoutMs = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
  const probe = createProbe(LABEL);
  console.log(`${LABEL} §8.A vendor portal header probe against ${baseUrl}`);
  const host = new URL(baseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("775-setup", `refusing non-local target ${host}: this probe seeds local D1`);
  } else {
    await runLegs(probe, baseUrl, makeGet(baseUrl, timeoutMs));
  }
  probe.finish();
}

if (process.argv[1] && /verify-ebatt-775-vendor-header(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-775 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
