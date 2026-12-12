/**
 * EBATT-537 §8.A runtime acceptance — browser-free, deterministic.
 *
 * WHAT THIS PROVES (against a real opennextjs-cloudflare preview: workerd with
 * local D1 + local R2, at BASE_URL):
 *   - RA-537a (D1): precondition — the shared FIXTURE owner holds 0 `credits`
 *     rows and the fixture project has >= 1 `doc_register` row.
 *   - RA-537b (HTTP): control — the owner's POST /api/v1/packages/document-set
 *     at 0 credits is 402 with `error.details.creditsNeeded ===
 *     CREDIT_COSTS.document_set`. Auth, ownership and ZIP assembly therefore
 *     succeed on the live Worker, so the 500 in RA-537d cannot come from them.
 *   - RA-537c (HTTP): after a 10-credit `purchased` grant (D1),
 *     GET /api/credits/balance reports 10.
 *   - RA-537d (HTTP): the owner's funded POST is 500 with "No credits were
 *     charged" and `details.creditsCharged === 0`. The RA preview has no
 *     SECRET_DOWNLOAD_KEY, so minting the download token throws — the audit's
 *     own #1133 cause, with no test-only code path in production.
 *   - RA-537e (HTTP): the balance is still 10 (the #1133 acceptance).
 *   - RA-537f (D1): no new package_purchases row, and SUM(credits_used) is 0.
 *   - RA-537g (D1): after cleanup the grant and any new purchase rows are gone,
 *     so later legs see the shared FIXTURE as leg 0300 left it.
 *
 * WHAT THIS DOES NOT PROVE: an R2 put failure on the edge (vitest only); the
 * success path (needs SECRET_DOWNLOAD_KEY); the Sprint 2 UI confirmation; that
 * no ZIP object was written (local R2 is not listed).
 *
 * Every leg prints `PASS  RA-537<x>` / `FAIL  RA-537<x>` (TWO spaces —
 * scripts/ra-floor-guard.sh counts them). A leg never skips: a failed
 * precondition FAILs the dependent legs as vacuous, and a crash FAILs every leg
 * not yet emitted. Helper shapes follow
 * scripts/verify-ebatt-513-doc-write-ownership-runtime.ts.
 *
 * Run: `npm run verify -- ebatt-537-document-set-no-charge-on-failure-runtime`
 * with `npm run preview` up (CI: .github/ra-legs/1120-…sh).
 */
import { execFileSync } from "node:child_process";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { CREDIT_COSTS } from "../src/lib/credits/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** Local D1 target: the stable `DB` binding, not the drifting database_name. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** Credits granted for the forced-failure run, and removed in `finally`. */
const GRANT = 10;
const NO_CHARGE = "No credits were charged";
const HTTP_OK = 200;
const HTTP_PAYMENT_REQUIRED = 402;
const HTTP_CREATED = 201;
const HTTP_INTERNAL = 500;
/** RA-537a: the fixture project must hold at least this many documents. */
const MIN_FIXTURE_DOCS = 1;
/** First chars of an HTTP body quoted in a failure detail. */
const BODY_SLICE_CHARS = 300;

const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
// Fixed fixture UUIDs (not user input), inlined as SQL literals as the 513 probe does.
const OWNER = `'${FIXTURE.userId}'`;
const PROJECT = `'${FIXTURE.projectId}'`;

const RESEED =
  "Run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` then " +
  "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).";

const failures: string[] = [];
const emitted = new Set<string>();

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-` lines. */
function check(name: string, ok: boolean, detail: string): void {
  emitted.add(name);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

const LEG_A = "RA-537a precondition: fixture owner holds 0 credits rows; fixture project has >=1 document";
const LEG_B = "RA-537b control: owner POST /api/v1/packages/document-set at 0 credits is 402 with creditsNeeded";
const LEG_C = "RA-537c a 10-credit grant is visible at GET /api/credits/balance";
const LEG_D = "RA-537d funded POST whose download cannot be prepared is 500 'No credits were charged', creditsCharged 0";
const LEG_E = "RA-537e /api/credits/balance is unchanged after the failed checkout (#1133)";
const LEG_F = "RA-537f no package_purchases row recorded and credits_used is 0";
const LEG_G = "RA-537g cleanup restores the shared fixture (0 credits rows, purchase count unchanged)";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E, LEG_F, LEG_G];

function failAll(legs: string[], detail: string): void {
  for (const leg of legs) check(leg, false, detail);
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : String(err);
}

/** One statement per call: `--json` returns one result object PER statement. */
function runSql(command: string): Array<Record<string, unknown>> {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", command],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> }).results ?? [];
}

/** `SELECT … AS n` → n; -1 when the row is missing, so it never equals a real count. */
function count(sql: string): number {
  return Number(runSql(sql)[0]?.n ?? -1);
}

const ownerCreditRows = (): number => count(`SELECT COUNT(*) AS n FROM credits WHERE user_id = ${OWNER}`);

const purchases = (): number =>
  count(`SELECT COUNT(*) AS n FROM package_purchases WHERE user_id = ${OWNER} AND project_id = ${PROJECT}`);

interface ErrorBody {
  error?: { message?: string; details?: { creditsNeeded?: unknown; creditsCharged?: unknown } };
}

function parseBody(text: string): ErrorBody {
  try {
    return JSON.parse(text || "{}") as ErrorBody;
  } catch (err) {
    console.error(`[§8.A EBATT-537] non-JSON body (${errMsg(err)}): ${text.slice(0, BODY_SLICE_CHARS)}`);
    return {};
  }
}

/** `retries: 0`: a retried POST could charge twice. */
async function postDocumentSet(label: string): Promise<{ status: number; text: string }> {
  return probeFetch(
    `${BASE_URL}/api/v1/packages/document-set`,
    {
      method: "POST",
      headers: { cookie: COOKIE, "content-type": "application/json" },
      body: JSON.stringify({ projectId: FIXTURE.projectId }),
    },
    { label: `§8.A EBATT-537 ${label}`, retries: 0 },
  );
}

async function balance(): Promise<number | null> {
  const res = await probeFetch(`${BASE_URL}/api/credits/balance`, { headers: { cookie: COOKIE } }, {
    label: "§8.A EBATT-537 balance",
  });
  if (res.status !== HTTP_OK) return null;
  const body = JSON.parse(res.text) as { balance?: { total_credits?: unknown } };
  return typeof body.balance?.total_credits === "number" ? body.balance.total_credits : null;
}

/** RA-537a. Returns false when the fixture is not in the state the legs assume. */
function runLegA(): boolean {
  const credits = ownerCreditRows();
  const docs = count(`SELECT COUNT(*) AS n FROM doc_register WHERE project_id = ${PROJECT}`);
  const ok = credits === 0 && docs >= MIN_FIXTURE_DOCS;
  check(LEG_A, ok, `owner credits rows = ${credits} (want 0); project docs = ${docs} (want >= ${MIN_FIXTURE_DOCS}). ${RESEED}`);
  return ok;
}

/** RA-537b. Returns false when the control POST is not the expected 402. */
async function runLegB(): Promise<boolean> {
  const res = await postDocumentSet("control (0 credits)");
  const body = parseBody(res.text);
  const ok = res.status === HTTP_PAYMENT_REQUIRED && body.error?.details?.creditsNeeded === CREDIT_COSTS.document_set;
  check(
    LEG_B,
    ok,
    `got ${res.status} ${res.text.slice(0, BODY_SLICE_CHARS)} (want ${HTTP_PAYMENT_REQUIRED} with creditsNeeded ${CREDIT_COSTS.document_set})`,
  );
  return ok;
}

async function runForcedFailure(purchasesBefore: number): Promise<void> {
  runSql(
    `INSERT INTO credits (user_id, credit_type, credits_granted, credits_used, credits_remaining, expires) ` +
      `VALUES (${OWNER}, 'purchased', ${GRANT}, 0, ${GRANT}, FALSE)`,
  );
  const granted = await balance();
  check(LEG_C, granted === GRANT, `balance after grant = ${granted} (want ${GRANT})`);

  const res = await postDocumentSet("forced failure");
  const body = parseBody(res.text);
  check(
    LEG_D,
    res.status === HTTP_INTERNAL &&
      (body.error?.message ?? "").includes(NO_CHARGE) &&
      body.error?.details?.creditsCharged === 0,
    res.status === HTTP_CREATED
      ? "precondition lost: the RA preview minted a download token, so SECRET_DOWNLOAD_KEY is now set there; RA-537 needs a new failure-injection mechanism (EBATT-537 §8.A)"
      : `got ${res.status} ${res.text.slice(0, BODY_SLICE_CHARS)} (want ${HTTP_INTERNAL} with "${NO_CHARGE}" and creditsCharged 0)`,
  );

  const after = await balance();
  check(LEG_E, after === GRANT, `balance ${GRANT} -> ${after} (want unchanged)`);

  const used = count(`SELECT COALESCE(SUM(credits_used), -1) AS n FROM credits WHERE user_id = ${OWNER}`);
  const nowPurchases = purchases();
  check(
    LEG_F,
    nowPurchases === purchasesBefore && used === 0,
    `package_purchases ${purchasesBefore} -> ${nowPurchases}; credits_used = ${used} (want unchanged, 0)`,
  );
}

/** Restores the shared fixture, then asserts RA-537g. Safe: RA-537a proved the owner had no credits. */
function cleanup(purchasesBefore: number, maxPurchaseId: number): void {
  runSql(`DELETE FROM credits WHERE user_id = ${OWNER}`);
  runSql(`DELETE FROM package_purchases WHERE user_id = ${OWNER} AND id > ${maxPurchaseId}`);
  const credits = ownerCreditRows();
  const nowPurchases = purchases();
  check(
    LEG_G,
    credits === 0 && nowPurchases === purchasesBefore,
    `owner credits rows = ${credits} (want 0); package_purchases ${purchasesBefore} -> ${nowPurchases} (want unchanged)`,
  );
}

async function main(): Promise<void> {
  console.log(
    "[§8.A] EBATT-537 document-set checkout keeps no credits when the download cannot be prepared " +
      `(real local D1 + preview route at ${BASE_URL})`,
  );

  if (!runLegA()) {
    failAll(ALL_LEGS.filter((leg) => !emitted.has(leg)), "vacuous: RA-537a precondition failed");
    report();
    return;
  }
  if (!(await runLegB())) {
    failAll(ALL_LEGS.filter((leg) => !emitted.has(leg)), "vacuous: RA-537b control did not return 402");
    report();
    return;
  }

  const purchasesBefore = purchases();
  const maxPurchaseId = count("SELECT COALESCE(MAX(id), 0) AS n FROM package_purchases");
  try {
    await runForcedFailure(purchasesBefore);
  } finally {
    cleanup(purchasesBefore, maxPurchaseId);
  }
  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nAll ${ALL_LEGS.length} §8.A legs passed (real local D1 + preview route).`);
}

void main().catch((err) => {
  // A crash must still emit every leg not yet emitted: ra-floor-guard reads `FAIL  RA-` lines.
  const detail = `probe crashed: ${err instanceof Error ? err.message : String(err)}`;
  failAll(
    ALL_LEGS.filter((leg) => !emitted.has(leg)),
    detail,
  );
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
