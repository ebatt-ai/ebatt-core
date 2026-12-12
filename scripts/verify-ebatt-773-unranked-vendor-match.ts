/**
 * EBATT-773 §8.A Runtime Acceptance — no "100% match" with nothing to match on (walkthrough Q4, OD-4).
 *
 * Why: Stage 1 matching starts every vendor at 1.0 and only chemistry, capacity, region and voltage
 * take anything off, so an RFQ with chemistry, voltage and capacity all null previewed every
 * in-scope vendor at "100% match" although only vendor type was checked. matchManufacturersForQuote
 * now reports criteriaApplied and returns relevanceScore null when no ranking criterion applied,
 * with the OD-4 summary line. This probe proves it on a real opennext/workerd preview.
 *
 * Legs (browser-free; each prints `PASS  RA-773x` / `FAIL  RA-773x`; exit 1 on any FAIL):
 *   RA-773a  E2E_SESSION_COOKIE is set and the seeded vendor 977301 reads back from local D1.
 *   RA-773b  POST /api/v1/quotes { title, sourceType: "manual", quantity: 1 } → 201; the stored row
 *            has chemistry, system_voltage and min_capacity_ah all NULL.
 *   RA-773c  POST /api/v1/quotes/<b>/match → 200; matches contain 977301; every relevanceScore is
 *            null; criteriaApplied is ["vendorType"]; filtersSummary is the OD-4 line.
 *   RA-773d  control: a draft with chemistry "VRLA" → 977301's score is finite in [0, 1];
 *            criteriaApplied contains "chemistry"; filtersSummary starts "Filtered by: chemistry=VRLA".
 *   RA-773e  POST /api/v1/quotes/<b>/submit → 200; matchResults all null with the OD-4 line; local D1
 *            holds exactly one quote_request_manufacturers row for (<b>, 977301): the RFQ is still sent.
 *
 * Falsifiability: with the Sprint 2 change reverted, RA-773c and RA-773e fail (977301 scores 1 and
 * the summary is "No filters applied — returning all active manufacturers"); RA-773d fails an
 * over-broad fix that removes every score.
 *
 * Never self-skips: a missing E2E_SESSION_COOKIE fails every leg, and a leg whose prerequisite (a
 * quote id) is missing fails and names it. A FAIL prints statuses, ids and scalar fields only, never
 * a response body. Cleanup deletes only what this run created: the quote rows by the ids it
 * recorded, then vendor 977301 when this run seeded it.
 *
 * Usage (local D1 migrated and seeded with scripts/seed-runtime-acceptance-e2e.ts, `npm run preview`
 * on 8788): BASE_URL=http://localhost:8788 npm run verify -- ebatt-773-unranked-vendor-match
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const QUOTES_PATH = "/api/v1/quotes";
const VENDOR_ID = 977301;
const VENDOR_NAME = "EBATT-773 vendor";
const RANKED_CHEMISTRY = "VRLA";
const OD4_LINE = "Matched on vendor type only. Add chemistry, voltage or capacity to rank vendors.";
const RANKED_PREFIX = `Filtered by: chemistry=${RANKED_CHEMISTRY}`;
const UNRANKED_TITLE = "RA-773 unranked RFQ";
const RANKED_TITLE = "RA-773 ranked RFQ";
const LEG_IDS = ["773a", "773b", "773c", "773d", "773e"];

const probe = createProbe("EBATT-773");
/** Quote ids this run created; cleanup deletes exactly these. */
const createdQuoteIds: string[] = [];

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

/** One request as the fixture user; a non-JSON body leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-773 ${method} ${path}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // An HTML error page: legs assert on the status instead.
    json = null;
  }
  return { status: res.status, json };
}

/** The response's error code, for a FAIL line that names the refusal without echoing the body. */
function codeOf(r: Resp): string {
  return String(r.json?.error?.code ?? "none");
}

/** Deletes leftovers of vendor 977301 (an aborted earlier run), then seeds it. */
function seed(): void {
  const id = sqlInt(VENDOR_ID);
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id = ${id};
DELETE FROM manufacturer_profiles WHERE manufacturer_id IN
  (SELECT id FROM manufacturers WHERE id = ${id} OR name = ${sqlLit(VENDOR_NAME)});
DELETE FROM manufacturers WHERE id = ${id} OR name = ${sqlLit(VENDOR_NAME)};
INSERT INTO manufacturers (id, name, country, vendor_type)
  VALUES (${id}, ${sqlLit(VENDOR_NAME)}, ${sqlLit("XX")}, ${sqlLit("battery")});
INSERT INTO manufacturer_profiles (manufacturer_id, accepts_rfq, profile_status, chemistries_offered,
  voltage_ranges, min_capacity_ah, max_capacity_ah)
  VALUES (${id}, 1, ${sqlLit("active")}, ${sqlLit('["VRLA"]')}, ${sqlLit("[48]")}, 50, 500);`);
}

/** Deletes this run's quote rows (children first), then the vendor when this run seeded it. */
function cleanup(seeded: boolean): void {
  if (createdQuoteIds.length > 0) {
    const ids = createdQuoteIds.map(sqlLit).join(", ");
    runSqlite(`DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${ids});
DELETE FROM rfq_invitations WHERE rfq_id IN (${ids});
DELETE FROM rfq_schedule_documents WHERE quote_request_id IN (${ids});
DELETE FROM quote_requests WHERE id IN (${ids});`);
  }
  if (seeded) {
    const id = sqlInt(VENDOR_ID);
    runSqlite(`DELETE FROM quote_request_manufacturers WHERE manufacturer_id = ${id};
DELETE FROM manufacturer_profiles WHERE manufacturer_id = ${id};
DELETE FROM manufacturers WHERE id = ${id};`);
  }
}

/** POST a manual draft; records its id for cleanup. */
async function createQuote(body: Json): Promise<{ id?: string; reason?: string }> {
  const r = await call("POST", QUOTES_PATH, body);
  const id = r.json?.result?.id;
  if (r.status !== HTTP_CREATED || typeof id !== "string") {
    return { reason: `POST ${QUOTES_PATH} → ${r.status}, error.code ${codeOf(r)}` };
  }
  createdQuoteIds.push(id);
  return { id };
}

/** Every entry of `matches` whose relevanceScore is not null, named by id and score. */
function scoredEntries(matches: Json[]): string[] {
  return matches
    .filter((m) => m.relevanceScore !== null)
    .map((m) => `${String(m.manufacturerId)}=${String(m.relevanceScore)}`);
}

/** RA-773c's assertion on a match output (preview `result` or submit `matchResults`). */
function unrankedVerdict(output: Json | undefined, routingMode: unknown): LegVerdict {
  const matches: Json[] = Array.isArray(output?.matches) ? output.matches : [];
  if (!matches.some((m) => m.manufacturerId === VENDOR_ID)) {
    return `vendor ${VENDOR_ID} not in ${matches.length} match(es); routing.mode ${String(routingMode)}`;
  }
  const scored = scoredEntries(matches);
  if (scored.length > 0) return `${scored.length} match(es) still carry a score: ${scored.slice(0, 3).join(", ")}`;
  return output?.filtersSummary === OD4_LINE ? null : `filtersSummary ${String(output?.filtersSummary)}`;
}

async function unrankedPreviewLeg(quoteId: string): Promise<LegVerdict> {
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/match`);
  if (r.status !== HTTP_OK) return `match status ${r.status}, error.code ${codeOf(r)}`;
  const result: Json = r.json?.result ?? {};
  const verdict = unrankedVerdict(result, result.routing?.mode);
  if (verdict) return verdict;
  const applied = JSON.stringify(result.criteriaApplied);
  return applied === JSON.stringify(["vendorType"]) ? null : `criteriaApplied ${applied}`;
}

async function rankedControlLeg(): Promise<LegVerdict> {
  const created = await createQuote({
    title: RANKED_TITLE,
    sourceType: "manual",
    quantity: 1,
    chemistry: RANKED_CHEMISTRY,
  });
  if (!created.id) return created.reason ?? "no id";
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(created.id)}/match`);
  if (r.status !== HTTP_OK) return `match status ${r.status}, error.code ${codeOf(r)}`;
  const result: Json = r.json?.result ?? {};
  const matches: Json[] = Array.isArray(result.matches) ? result.matches : [];
  const score = matches.find((m) => m.manufacturerId === VENDOR_ID)?.relevanceScore;
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 1) {
    return `vendor ${VENDOR_ID} relevanceScore ${String(score)}, expected a number in [0, 1]`;
  }
  const applied: unknown = result.criteriaApplied;
  if (!Array.isArray(applied) || !applied.includes("chemistry")) {
    return `criteriaApplied ${JSON.stringify(applied)}`;
  }
  const summary = String(result.filtersSummary);
  return summary.startsWith(RANKED_PREFIX) ? null : `filtersSummary ${summary}`;
}

async function submitLeg(quoteId: string): Promise<LegVerdict> {
  const r = await call("POST", `${QUOTES_PATH}/${encodeURIComponent(quoteId)}/submit`);
  if (r.status !== HTTP_OK) return `submit status ${r.status}, error.code ${codeOf(r)}`;
  const result: Json = r.json?.result ?? {};
  const verdict = unrankedVerdict(result.matchResults, result.routingMode);
  if (verdict) return verdict;
  const rows = runSqlite(`SELECT COUNT(*) AS n FROM quote_request_manufacturers
  WHERE quote_request_id = ${sqlLit(quoteId)} AND manufacturer_id = ${sqlInt(VENDOR_ID)}`);
  const n = Number(rows[0]?.n);
  return n === 1 ? null : `${n} quote_request_manufacturers row(s) for (quote, ${VENDOR_ID}), expected 1`;
}

/** RA-773b: the draft is stored with the three ranking columns NULL. */
async function unrankedDraftLeg(): Promise<{ id: string; verdict: LegVerdict }> {
  const created = await createQuote({ title: UNRANKED_TITLE, sourceType: "manual", quantity: 1 });
  if (!created.id) return { id: "", verdict: created.reason ?? "no id" };
  const rows = runSqlite(`SELECT chemistry, system_voltage, min_capacity_ah FROM quote_requests
  WHERE id = ${sqlLit(created.id)}`);
  const row = rows[0];
  if (!row) return { id: created.id, verdict: `quote ${created.id} not in local D1` };
  const set = ["chemistry", "system_voltage", "min_capacity_ah"].filter((c) => row[c] !== null);
  return { id: created.id, verdict: set.length === 0 ? null : `columns not NULL: ${set.join(", ")}` };
}

async function legs(seedError: string | null): Promise<void> {
  await probe.leg("773a", async (): Promise<LegVerdict> => {
    if (seedError) return `seed() failed: ${seedError}`;
    const rows = runSqlite(`SELECT m.vendor_type, p.accepts_rfq, p.profile_status FROM manufacturers m
  JOIN manufacturer_profiles p ON p.manufacturer_id = m.id WHERE m.id = ${sqlInt(VENDOR_ID)}`);
    const row = rows[0];
    if (!row) return `vendor ${VENDOR_ID} does not read back from local D1`;
    const ok = row.vendor_type === "battery" && Number(row.accepts_rfq) === 1 && row.profile_status === "active";
    return ok ? null : `vendor ${VENDOR_ID} reads back as ${String(row.vendor_type)}/${String(row.profile_status)}`;
  });

  let unrankedId = "";
  await probe.leg("773b", async (): Promise<LegVerdict> => {
    const draft = await unrankedDraftLeg();
    unrankedId = draft.id;
    return draft.verdict;
  });
  const noDraft = "prerequisite RA-773b (unranked draft id) failed";

  await probe.leg("773c", async (): Promise<LegVerdict> => (unrankedId ? unrankedPreviewLeg(unrankedId) : noDraft));
  await probe.leg("773d", rankedControlLeg);
  await probe.leg("773e", async (): Promise<LegVerdict> => (unrankedId ? submitLeg(unrankedId) : noDraft));
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-773 unranked vendor match against ${BASE_URL}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const id of LEG_IDS) probe.fail(id, detail);
    return;
  }
  let seeded = false;
  let seedError: string | null = null;
  try {
    seed();
    seeded = true;
  } catch (err) {
    seedError = errorText(err);
  }
  try {
    await legs(seedError);
  } finally {
    try {
      cleanup(seeded);
    } catch (err) {
      // Logged, never thrown past finish(): a cleanup error must not hide the leg verdicts.
      console.error(`[EBATT-773] cleanup failed: ${errorText(err)}`);
    }
  }
}

main()
  .catch((err: unknown) => probe.fail("773-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
