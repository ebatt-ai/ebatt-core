/**
 * EBATT-774 §8.A Runtime Acceptance — a ranked offer shows the weights behind its score (PRD Q6).
 *
 * Why: the quote page and the comparison PDF printed a rank and a composite score per offer but
 * not the five weights that produced it. Both now parse /compare with
 * src/components/quotes/comparison-view.ts, and the page renders a "How the offers are ranked"
 * panel. This probe seeds one RFQ with two offers in local D1 and reads them back through a real
 * opennext/workerd preview.
 *
 * Default legs (browser-free; each prints `PASS  RA-774x` / `FAIL  RA-774x`; exit 1 on any FAIL):
 *   RA-774a  E2E_SESSION_COOKIE is set and the seed reads back (2 responses for the RFQ).
 *   RA-774b  GET /api/v1/quotes/<rfq>/compare → 200; result.weights = {35,25,15,15,10}; each offer's
 *            five sub-scores equal the table below; each compositeScore equals Σ score × weight / 100
 *            computed from the RETURNED weights (|Δ| ≤ 0.005) and the table's value; Alpha is #1
 *            recommended, Beta #2.
 *   RA-774c  GET /quotes/<rfq> → 200 text/html; the reachable-chunk walk is not capped and one
 *            served chunk holds both "Ranked by these weights" and "weighted average of the five".
 * Browser leg (QUOTE_WEIGHTS_BROWSER=1, tester-run; otherwise one NOTE line and no marker):
 *   RA-774d  Chromium with the fixture cookie opens /quotes/<rfq>: the weights line, two rows in
 *            rank order, and each row's five sub-scores, all exact.
 *
 *   Offer   chemistry  total AUD  lead days  warranty  meets spec  P / L / W / C / Ch       score
 *   Alpha   VRLA       10000      30         5 yr      1           100/100/50/100/100       92.5 #1
 *   Beta    NiCd       15000      60         10 yr     0           0/0/100/0/0              15   #2
 *
 * Not visible to this probe: the comparison PDF is rendered in the browser by PDFDownloadLink, so
 * its weights lines are covered by src/__tests__/reports/quote-comparison-weights.test.tsx.
 *
 * Never self-skips: a missing cookie fails RA-774a–c (and RA-774d when the flag is set). The seed
 * deletes and re-inserts only its own fixed ids, and `finally` removes them only after the seed's
 * INSERT returned. FAIL details carry HTTP status and field values, never a response body.
 *
 * Usage (migrated local D1 seeded with scripts/seed-runtime-acceptance-e2e.ts, preview on 8788):
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-774-quote-score-weights
 *   QUOTE_WEIGHTS_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-774-quote-score-weights
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { chunksContaining, reachableChunks } from "./lib/served-chunks";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.QUOTE_WEIGHTS_BROWSER === "1";

const HTTP_OK = 200;
const UI_TIMEOUT_MS = 15_000;
const COMPOSITE_TOLERANCE = 0.005;
const EXPECTED_RESPONSE_COUNT = 2;

/** EBATT-340 fixture user (scripts/seed-runtime-acceptance-e2e.ts FIXTURE.userId). */
const FIXTURE_USER_ID = "339e0000-0000-4000-8000-000000000001";
const RFQ_ID = "774e0000-0000-4000-8000-000000000001";
const ALPHA_ID = "774e0000-0000-4000-8000-000000000002";
const BETA_ID = "774e0000-0000-4000-8000-000000000003";
const ALPHA_MFR = 774001;
const BETA_MFR = 774002;
const ALPHA_NAME = "RA-774-Alpha";
const BETA_NAME = "RA-774-Beta";

const EXPECTED_WEIGHTS = { price: 35, leadTime: 25, warranty: 15, compliance: 15, chemistryMatch: 10 } as const;
const CRITERIA = ["price", "leadTime", "warranty", "compliance", "chemistryMatch"] as const;
const WEIGHTS_TEXT =
  "Ranked by these weights: Price 35% · Lead time 25% · Warranty 15% · Compliance 15% · Chemistry 10%";
const ALPHA_SUBSCORES = "Price 100 · Lead time 100 · Warranty 50 · Compliance 100 · Chemistry 100";
const BETA_SUBSCORES = "Price 0 · Lead time 0 · Warranty 100 · Compliance 0 · Chemistry 0";
const CHUNK_NEEDLES = ["Ranked by these weights", "weighted average of the five"];

type Criterion = (typeof CRITERIA)[number];
interface Scored {
  responseId: string;
  compositeScore: number;
  rank: number;
  isRecommended: boolean;
  scores: Record<Criterion, number>;
}
interface Expected {
  scores: Record<Criterion, number>;
  composite: number;
  rank: number;
  recommended: boolean;
}

const EXPECTED: Record<string, Expected> = {
  [ALPHA_ID]: {
    scores: { price: 100, leadTime: 100, warranty: 50, compliance: 100, chemistryMatch: 100 },
    composite: 92.5,
    rank: 1,
    recommended: true,
  },
  [BETA_ID]: {
    scores: { price: 0, leadTime: 0, warranty: 100, compliance: 0, chemistryMatch: 0 },
    composite: 15,
    rank: 2,
    recommended: false,
  },
};

const probe = createProbe("EBATT-774");

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;

function cookieHeader(): Record<string, string> {
  return { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
}

/** Deletes this probe's own fixed ids; children first. */
function deleteSql(): string {
  return `DELETE FROM quote_responses WHERE id IN (${sqlLit(ALPHA_ID)}, ${sqlLit(BETA_ID)});
DELETE FROM quote_requests WHERE id = ${sqlLit(RFQ_ID)};
DELETE FROM manufacturers WHERE id IN (${sqlInt(ALPHA_MFR)}, ${sqlInt(BETA_MFR)});`;
}

function responseSql(id: string, mfr: number, model: string, chem: string, price: number, lead: number,
  warranty: number, meetsSpec: number): string {
  return `INSERT INTO quote_responses (id, quote_request_id, manufacturer_id, battery_snapshot_json,
  offered_model_name, offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount,
  unit_price_currency, total_price_amount, quantity_offered, lead_time_days, warranty_years, meets_spec, status)
VALUES (${sqlLit(id)}, ${sqlLit(RFQ_ID)}, ${sqlInt(mfr)}, '{}', ${sqlLit(model)}, ${sqlLit(chem)}, 100, 48,
  ${sqlInt(price)}, 'AUD', ${sqlInt(price)}, 1, ${sqlInt(lead)}, ${sqlInt(warranty)}, ${sqlInt(meetsSpec)}, 'submitted');`;
}

/** Delete-then-insert of the two manufacturers, the RFQ and its two responses, in one transaction. */
function seed(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
${deleteSql()}
INSERT INTO manufacturers (id, name, country) VALUES
  (${sqlInt(ALPHA_MFR)}, ${sqlLit(ALPHA_NAME)}, 'AU'), (${sqlInt(BETA_MFR)}, ${sqlLit(BETA_NAME)}, 'AU');
INSERT INTO quote_requests (id, user_id, title, source_type, source_data_json, chemistry, quantity,
  urgency, status, response_count, project_id)
VALUES (${sqlLit(RFQ_ID)}, ${sqlLit(FIXTURE_USER_ID)}, 'RA-774 score weights', 'manual', '{}', 'VRLA', 1,
  'standard', 'responses_received', 2, NULL);
${responseSql(ALPHA_ID, ALPHA_MFR, "RA774-A", "VRLA", 10000, 30, 5, 1)}
${responseSql(BETA_ID, BETA_MFR, "RA774-B", "NiCd", 15000, 60, 10, 0)}`);
}

function weightedComposite(scores: Record<Criterion, number>, weights: Record<Criterion, number>): number {
  return CRITERIA.reduce((sum, c) => sum + scores[c] * weights[c], 0) / 100;
}

function checkScored(entry: Scored, weights: Record<Criterion, number>, expected: Expected): string[] {
  const problems: string[] = [];
  for (const c of CRITERIA) {
    if (entry.scores?.[c] !== expected.scores[c]) {
      problems.push(`${entry.responseId} ${c} ${entry.scores?.[c]} !== ${expected.scores[c]}`);
    }
  }
  const recomputed = weightedComposite(entry.scores ?? expected.scores, weights);
  if (Math.abs(entry.compositeScore - recomputed) > COMPOSITE_TOLERANCE) {
    problems.push(`${entry.responseId} composite ${entry.compositeScore} vs Σ score×weight/100 = ${recomputed}`);
  }
  if (entry.compositeScore !== expected.composite) {
    problems.push(`${entry.responseId} composite ${entry.compositeScore} !== ${expected.composite}`);
  }
  if (entry.rank !== expected.rank) problems.push(`${entry.responseId} rank ${entry.rank} !== ${expected.rank}`);
  if (entry.isRecommended !== expected.recommended) {
    problems.push(`${entry.responseId} isRecommended ${entry.isRecommended} !== ${expected.recommended}`);
  }
  return problems;
}

async function compareLeg(): Promise<LegVerdict> {
  const r = await probeFetch(`${BASE_URL}/api/v1/quotes/${RFQ_ID}/compare`, { headers: cookieHeader() },
    { retries: 0, label: "ebatt-774 compare" });
  let json: Json | null = null;
  try {
    json = JSON.parse(r.text) as Json;
  } catch {
    // Non-JSON answer: reported by status below, never echoed.
    json = null;
  }
  if (r.status !== HTTP_OK || json?.success !== true) return `compare → ${r.status}, success ${String(json?.success)}`;
  const weights = json.result?.weights as Record<Criterion, number> | undefined;
  const weightProblems = CRITERIA.filter((c) => weights?.[c] !== EXPECTED_WEIGHTS[c])
    .map((c) => `weight ${c} ${String(weights?.[c])} !== ${EXPECTED_WEIGHTS[c]}`);
  if (weightProblems.length > 0 || !weights) return weightProblems.join("; ") || "result.weights missing";
  const scored = (json.result?.scoredResponses ?? []) as Scored[];
  if (scored.length !== EXPECTED_RESPONSE_COUNT) return `${scored.length} scoredResponses, expected 2`;
  const problems = scored.flatMap((entry) => {
    const expected = EXPECTED[entry.responseId];
    return expected ? checkScored(entry, weights, expected) : [`unexpected responseId ${entry.responseId}`];
  });
  return problems.length === 0 ? null : problems.join("; ");
}

async function chunkLeg(): Promise<LegVerdict> {
  const r = await probeFetch(`${BASE_URL}/quotes/${RFQ_ID}`, { headers: cookieHeader() },
    { retries: 0, label: "ebatt-774 quote page" });
  const type = r.headers.get("content-type") ?? "";
  if (r.status !== HTTP_OK) return `GET /quotes/<rfq> → ${r.status}`;
  if (!type.includes("text/html")) return `GET /quotes/<rfq> content-type ${type}`;
  const walk = await reachableChunks(BASE_URL, r.text, { label: "ebatt-774" });
  if (walk.capped) return `chunk walk capped after ${walk.bodies.size} chunks`;
  const [first, second] = CHUNK_NEEDLES.map((needle) => chunksContaining(walk.bodies, needle));
  const both = first.filter((path) => second.includes(path));
  return both.length > 0
    ? null
    : `no served chunk holds both needles (${first.length} / ${second.length} of ${walk.bodies.size} chunks)`;
}

/** RA-774d: the rendered panel, read in Chromium. Import or launch failure is a FAIL, not a skip. */
async function browserLeg(): Promise<LegVerdict> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL, serviceWorkers: "block" });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    await page.goto(`/quotes/${RFQ_ID}`);
    const weights = page.getByTestId("quote-score-weights");
    await weights.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
    const weightsText = ((await weights.textContent()) ?? "").trim();
    if (weightsText !== WEIGHTS_TEXT) return `weights line "${weightsText}"`;
    const rows = page.getByTestId("quote-score-row");
    const count = await rows.count();
    if (count !== EXPECTED_RESPONSE_COUNT) return `${count} quote-score-row, expected 2`;
    const expectedRows = [[`#1 ${ALPHA_NAME}`, ALPHA_SUBSCORES], [`#2 ${BETA_NAME}`, BETA_SUBSCORES]];
    for (const [i, [head, subScores]] of expectedRows.entries()) {
      const row = rows.nth(i);
      const text = (await row.textContent()) ?? "";
      if (!text.includes(head)) return `row ${i + 1} does not contain "${head}"`;
      const sub = ((await row.getByTestId("quote-sub-scores").textContent()) ?? "").trim();
      if (sub !== subScores) return `row ${i + 1} sub-scores "${sub}"`;
    }
    return null;
  } finally {
    await browser.close();
  }
}

async function runLegs(): Promise<void> {
  await probe.leg("774a", async (): Promise<LegVerdict> => {
    const rows = runSqlite(`SELECT COUNT(*) AS n FROM quote_responses WHERE quote_request_id = ${sqlLit(RFQ_ID)}`);
    const n = Number(rows[0]?.n);
    return n === EXPECTED_RESPONSE_COUNT ? null : `${n} seeded responses, expected 2`;
  });
  await probe.leg("774b", compareLeg);
  await probe.leg("774c", chunkLeg);
  if (BROWSER) await probe.leg("774d", browserLeg);
  else console.log("NOTE  RA-774d not run (set QUOTE_WEIGHTS_BROWSER=1)");
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-774 quote score weights against ${BASE_URL}${BROWSER ? " (QUOTE_WEIGHTS_BROWSER=1)" : ""}`);
  const legIds = BROWSER ? ["774a", "774b", "774c", "774d"] : ["774a", "774b", "774c"];
  if (!SESSION) {
    probe.fail("774a", "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips");
    for (const id of legIds.slice(1)) probe.fail(id, "no cookie");
    if (!BROWSER) console.log("NOTE  RA-774d not run (set QUOTE_WEIGHTS_BROWSER=1)");
    return;
  }
  let seeded = false;
  try {
    seed();
    seeded = true;
  } catch (err) {
    probe.fail("774a", `seed failed: ${errorText(err)}`);
    for (const id of legIds.slice(1)) probe.fail(id, "prerequisite seed failed");
  }
  try {
    if (seeded) await runLegs();
  } finally {
    if (seeded) runSqlite(deleteSql());
  }
}

main()
  .catch((err: unknown) => probe.fail("774-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
