/**
 * EBATT-897 §8.A Runtime Acceptance — a submission PDF is free and still recorded on a waived
 * branded site, the balance reports the waiver, the expert request keeps its 5-credit price, the
 * project package files at 0 credits while `kereru` still charges 3, the document set is not
 * refused at the balance gate, a draft upgrade records a 0-credit purchase with the 30-day window,
 * the legacy design package records a 0-credit purchase without `pay=credits`, and
 * `kereru.example` / `ebatt.ai` keep today's 400/402 and `creditsWaived: false`.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-bs-credit-waiver.ts
 *   npx tsx scripts/verify-bs-credit-waiver.ts --seed-only   # preflight + seed read-back, no HTTP
 *
 * Legs (each prints `PASS  RA-BS-…` / `FAIL  RA-BS-…`; exit 1 on any FAIL or zero legs):
 *   BS-pre      the fixture tenant, kereru NULL setting and the three users' zero credits rows.
 *   BS-a        waived submission: 200, 0 credits, one 0-credit pdf_downloads row and a
 *               report.submission usage event; no credits row.
 *   BS-b        the waived user's balance reports creditsWaived true at total_credits 0.
 *   BS-d        an expert request on the waived site still answers 402 insufficient_credits.
 *   BS-e        kereru (setting off): 400 Insufficient credits, no row, creditsWaived false.
 *   BS-f        ebatt.ai: 400 Insufficient credits, creditsWaived false.
 *   BS-g        waived project package: 201, 0 credits, live PROJECT_PACKAGE row + 0-credit purchase.
 *   BS-h        kereru project package: 402 creditsNeeded 3, no register/purchase row.
 *   BS-c        waived document set: not 402, no credits charged (201 or the D3 500 branch).
 *   BS-i        waived draft upgrade: doc saved, 201 at 0 credits, 0-credit purchase with window.
 *   BS-j        waived legacy design package: 200 data, one 0-credit purchase, no 402.
 *   BS-j2       kereru legacy design package: 402 payment_required with creditPacks, no purchase.
 *   BS-cleanup  no fixture row remains.
 *
 * What this does NOT prove: the document-set 201 branch in CI (no SECRET_DOWNLOAD_KEY there), a
 * warm KV cache flip after a settings change, the kereru host with the setting on, or any UI
 * (BS_S5). It seeds only its own `ra-bs-waive` fixtures and deletes them in a finally; it never
 * writes the kereru or ebatt tenant rows.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import {
  cleanup,
  cookieFor,
  count,
  EB_USER,
  EBATT_HOST,
  fixtureRowCount,
  P_WAIVE, packageLegC, packageLegG, packageLegH, packageLegI, packageLegJ, packageLegJ2,
  P_PB,
  PB_USER,
  request,
  rows,
  seed,
  WAIVE_HOST,
  WAIVE_TENANT_ID,
  WAIVE_USER,
  WAIVED_SETTINGS,
  W_PB,
  W_WAIVE,
  type FixtureUser,
  type HostResponse,
} from "./lib/bs-credit-waiver-fixture";
import { KERERU_HOST } from "./lib/kereru-host";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const CONFIG_FILE = join(process.cwd(), "wrangler.dev.jsonc");
const USAGE_POLLS = 10;
const USAGE_POLL_MS = 500;

const probe = createProbe("EBATT-897");

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const countWhere = (sql: string): number => count(sql);

function preflight(): string | null {
  if (!existsSync(CONFIG_FILE)) {
    return "wrangler.dev.jsonc is missing — run `node scripts/preview-local.mjs --config-only` first";
  }
  try {
    const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
    if (!column) {
      return "local D1 `tenants` has no site_settings column — apply migrations "
        + "(`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`)";
    }
    if (countWhere(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru'`) !== 1) {
      return "local D1 has no kereru tenant — apply scripts/fixtures/test-tenant.sql after migrations "
        + "(npx wrangler d1 execute DB --local --config wrangler.jsonc --file scripts/fixtures/test-tenant.sql)";
    }
    if (countWhere(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'ebatt'`) !== 1) {
      return "local D1 has no ebatt tenant — apply migrations first";
    }
    return null;
  } catch (error) {
    return `local D1 unavailable: ${errorText(error)}`;
  }
}

function body(response: HostResponse): Record<string, unknown> {
  try {
    return JSON.parse(response.text) as Record<string, unknown>;
  } catch {
    throw new Error(`non-JSON body (HTTP ${response.status}): ${response.text.slice(0, 160)}`);
  }
}

const submissionBody = JSON.stringify({
  pdfTier: "submission",
  calculatorType: "ieee485",
  calculationHash: "ra-bs-waive-0001",
});

const subject = (user: FixtureUser): string => sqlLit(user.id);

function balanceOf(user: FixtureUser, host: string): Promise<HostResponse> {
  return request(host, "/api/credits/balance", { cookie: cookieFor(user), timeoutMs: TIMEOUT_MS });
}

function submitPdf(user: FixtureUser, host: string): Promise<HostResponse> {
  return request(host, "/api/credits/use", {
    method: "POST",
    body: submissionBody,
    cookie: cookieFor(user),
    timeoutMs: TIMEOUT_MS,
  });
}

function countCredits(user: FixtureUser): number {
  return countWhere(`SELECT COUNT(*) AS n FROM credits WHERE user_id = ${subject(user)}`);
}

function countDownloads(user: FixtureUser): number {
  return countWhere(`SELECT COUNT(*) AS n FROM pdf_downloads WHERE user_id = ${subject(user)}`);
}

async function legPre(): Promise<string | null> {
  const column = rows("PRAGMA table_info(tenants)").find((row) => String(row.name) === "site_settings");
  if (!column) return "PRAGMA table_info(tenants) has no site_settings";
  const stored = rows(
    `SELECT site_settings, product_name FROM tenants WHERE id = ${sqlLit(WAIVE_TENANT_ID)}`,
  )[0];
  if (!stored) return `${WAIVE_TENANT_ID} tenant missing`;
  if (stored.site_settings !== WAIVED_SETTINGS) {
    return `${WAIVE_TENANT_ID} site_settings ${String(stored.site_settings)}, expected ${WAIVED_SETTINGS}`;
  }
  if (stored.product_name === null || stored.product_name === undefined) {
    return `${WAIVE_TENANT_ID} has no product_name (the settings would be ignored)`;
  }
  if (countWhere(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'kereru' AND site_settings IS NULL`) !== 1) {
    return "kereru site_settings is not NULL";
  }
  for (const user of [WAIVE_USER, PB_USER, EB_USER]) {
    if (countCredits(user) !== 0) return `${user.email} holds a credits row before any request`;
  }
  return null;
}

async function legA(): Promise<string | null> {
  const response = await submitPdf(WAIVE_USER, WAIVE_HOST);
  if (response.status !== 200) return `HTTP ${response.status}, expected 200: ${response.text.slice(0, 160)}`;
  const payload = body(response);
  if (payload.credits_deducted !== 0) return `credits_deducted ${String(payload.credits_deducted)}, expected 0`;

  const downloads = countWhere(
    `SELECT COUNT(*) AS n FROM pdf_downloads
      WHERE user_id = ${subject(WAIVE_USER)} AND pdf_tier = 'submission'
        AND tenant_id = ${sqlLit(WAIVE_TENANT_ID)} AND credits_deducted = 0
        AND credit_transaction_id IS NULL`,
  );
  if (downloads !== 1) return `${downloads} matching pdf_downloads rows, expected 1`;
  if (countCredits(WAIVE_USER) !== 0) return "a credits row was written on the waived path";

  for (let poll = 0; poll < USAGE_POLLS; poll += 1) {
    if (countWhere(
      `SELECT COUNT(*) AS n FROM usage_events
        WHERE kind = 'report.submission' AND tenant_id = ${sqlLit(WAIVE_TENANT_ID)}
          AND user_id = ${subject(WAIVE_USER)}`,
    ) === 1) {
      return null;
    }
    await sleep(USAGE_POLL_MS);
  }
  return "no report.submission usage_events row within 5 s (a scheduled write that never lands is a FAIL)";
}

async function legB(): Promise<string | null> {
  const response = await balanceOf(WAIVE_USER, WAIVE_HOST);
  if (response.status !== 200) return `HTTP ${response.status}, expected 200`;
  const balance = body(response).balance as Record<string, unknown> | undefined;
  if (!balance) return "balance object missing";
  if (balance.creditsWaived !== true) return `creditsWaived ${String(balance.creditsWaived)}, expected true`;
  if (balance.total_credits !== 0) return `total_credits ${String(balance.total_credits)}, expected 0`;
  for (const field of ["free_credits", "purchased_credits", "used_credits"]) {
    if (!(field in balance)) return `existing balance field ${field} missing`;
  }
  return null;
}

async function legD(): Promise<string | null> {
  const response = await request(WAIVE_HOST, "/api/v1/expert-requests", {
    method: "POST",
    body: JSON.stringify({
      projectId: P_WAIVE,
      questionBody: "RA-897 expert request on a waived site: the price must stay 5 credits.",
    }),
    cookie: cookieFor(WAIVE_USER),
    timeoutMs: TIMEOUT_MS,
  });
  if (response.status !== 402) return `HTTP ${response.status}, expected 402: ${response.text.slice(0, 160)}`;
  const error = body(response).error as { details?: { code?: string } } | undefined;
  if (error?.details?.code !== "insufficient_credits") {
    return `error.details.code ${String(error?.details?.code)}, expected insufficient_credits`;
  }
  const created = countWhere(`SELECT COUNT(*) AS n FROM expert_requests WHERE user_id = ${subject(WAIVE_USER)}`);
  if (created !== 0) return `${created} expert_requests row(s) written on a refusal`;
  return null;
}

async function legOffSite(user: FixtureUser, host: string, label: string): Promise<string | null> {
  const post = await submitPdf(user, host);
  if (post.status !== 400) return `${label} submission HTTP ${post.status}, expected 400: ${post.text.slice(0, 160)}`;
  if (body(post).error !== "Insufficient credits") return `${label} submission error ${String(body(post).error)}`;
  if (countDownloads(user) !== 0) return `${label} wrote a pdf_downloads row`;

  const balance = await balanceOf(user, host);
  if (balance.status !== 200) return `${label} balance HTTP ${balance.status}, expected 200`;
  const reported = (body(balance).balance as Record<string, unknown> | undefined)?.creditsWaived;
  if (reported !== false) return `${label} creditsWaived ${String(reported)}, expected false`;
  return null;
}

async function runSeedOnly(): Promise<void> {
  await probe.leg("BS-seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      if (countWhere(
        `SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(WAIVE_TENANT_ID)}
          AND site_settings = ${sqlLit(WAIVED_SETTINGS)} AND product_name IS NOT NULL`,
      ) !== 1) {
        return "seeded tenant does not read back with creditsWaived on";
      }
      for (const user of [WAIVE_USER, PB_USER, EB_USER]) {
        if (countWhere(`SELECT COUNT(*) AS n FROM users WHERE id = ${subject(user)}`) !== 1) {
          return `${user.email} was not seeded`;
        }
      }
      if (countWhere(
        `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${sqlLit(P_WAIVE)}, ${sqlLit(P_PB)})`,
      ) !== 2) return "the P_WAIVE and P_PB projects were not seeded";
      if (countWhere(
        `SELECT COUNT(*) AS n FROM project_workflows WHERE id IN (${sqlLit(W_WAIVE)}, ${sqlLit(W_PB)})`,
      ) !== 2) return "the W_WAIVE and W_PB workflows were not seeded";
      return null;
    } finally {
      cleanup();
    }
  });
  probe.check("BS-cleanup", fixtureRowCount() === 0, "leftover fixture rows after seed-only cleanup");
  console.log("[§8.A EBATT-897] seed-only: seeded, read back and cleaned up 3 user fixtures and 2 projects");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  if (problem !== null) {
    probe.fail("BS-setup", problem);
    probe.finish();
    return;
  }
  try {
    const ready = await probeFetch(`${BASE_URL}/`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS,
      label: "EBATT-897 preview liveness",
    });
    if (ready.status !== 200) throw new Error(`preview readiness returned HTTP ${ready.status}`);
    seed();
    await probe.leg("BS-pre", legPre);
    await probe.leg("BS-a", legA);
    await probe.leg("BS-b", legB);
    await probe.leg("BS-d", legD);
    await probe.leg("BS-e", () => legOffSite(PB_USER, KERERU_HOST, "kereru"));
    await probe.leg("BS-f", () => legOffSite(EB_USER, EBATT_HOST, "ebatt.ai"));
    await probe.leg("BS-g", packageLegG);
    await probe.leg("BS-h", packageLegH);
    await probe.leg("BS-c", packageLegC);
    await probe.leg("BS-i", packageLegI);
    await probe.leg("BS-j", packageLegJ);
    await probe.leg("BS-j2", packageLegJ2);
  } catch (error) {
    probe.fail("BS-setup", errorText(error));
  } finally {
    try {
      cleanup();
      probe.check("BS-cleanup", fixtureRowCount() === 0, "leftover fixture rows");
    } catch (error) {
      probe.fail("BS-cleanup", `cleanup failed: ${errorText(error)}`);
    }
  }
  probe.finish();
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-897] credit waiver against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

main()
  .catch((error: unknown) => probe.fail("BS-setup", `probe aborted: ${errorText(error)}`))
  .finally(() => probe.finish());
