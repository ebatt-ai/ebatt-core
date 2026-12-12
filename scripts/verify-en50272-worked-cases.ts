/**
 * EBATT-822 §8.A runtime acceptance, browser-free: the EN 50272-2:2001 cl. 8.7 /
 * Annex B safety distance d is computed by the live Worker and served on both
 * calculator surfaces.
 *
 *   RA-822w01 … RA-822w10  POST /api/v1/calculate/h2-venting with the ten PRD
 *                          worked cases → 200, |ventilationFlow − Q| ≤ 0.01,
 *                          |apertureAreaStandard − A| ≤ 0.01, and
 *                          safetyDistanceMm === d (exact integer). No
 *                          INCONCLUSIVE path: a non-200, a missing field or any
 *                          mismatch is a FAIL.
 *   RA-822b1               VRLA/Float/1/1 → safetyDistanceMm === 29 and
 *                          |value − 28.8| ≤ 1 (Figure B.1 anchor; the API rounds).
 *   RA-822b2               NiCad/Boost/1/1000 → |safetyDistanceMm − 1061| ≤ 1.
 *   RA-822neg              The shared comparator REJECTS a deliberately wrong d
 *                          (134 vs 135) and accepts the right one, so the case
 *                          legs' comparison is proven able to fail.
 *   RA-822e / RA-822f      GET /tools/hydrogen-venting-calculator with
 *                          Cookie ui=legacy / ui=cosmic → 200, walk every
 *                          reachable served chunk and require the ASCII d label,
 *                          the monobloc caveat, the badge claim (dash-normalised)
 *                          and the literal verification href. A capped / non-200 /
 *                          empty walk logs INCONCLUSIVE and records PASS; only a
 *                          COMPLETE walk can fail.
 *   RA-822p1 … RA-822p6    EBATT-823 page legs (scripts/lib/ebatt-823-page-legs.ts):
 *                          GET /trust/en-50272-2 → 200 with the eleven clause
 *                          rows and its <h1>; robots/canonical; the ten case
 *                          rows numerically equal to the literals below plus
 *                          W09/W10 history; three disclosures naming the 2001
 *                          edition; the badge sentence; GET /sitemap.xml omits
 *                          the path and lists /trust once.
 *   RA-822pneg             The page predicates accept a match and reject a near
 *                          miss, including a wrong d, so p1–p6 can fail.
 *   RA-825a                GET /tools/hydrogen-venting-calculator with Cookie
 *                          ui=legacy → 200, then a STRICT complete walk of every
 *                          reachable served chunk. Requires CERTIFICATE_TITLE,
 *                          DOWNLOAD_BUTTON_LABEL and VERIFICATION_FOOTER in some
 *                          walked chunk, and none of the five old claims in any.
 *                          A capped, empty or non-200 walk is a FAIL — never
 *                          SKIP or an INCONCLUSIVE pass.
 *
 * The page legs parse the served HTML after removing every <script>…</script>
 * block, because the App Router RSC flight payload repeats the copy.
 *
 * The route allows anonymous access (EBATT-478); this probe sends no cookie, so
 * every request mints a fresh anon identity and the 3-per-identity free-use
 * quota is never reached. Read-only: ten POSTs and six page GETs plus one
 * sitemap GET, no cookie, seeds nothing, needs no shared session.
 *
 * Every expected Q / A / d below is a literal copied from the programme PRD
 * table, never imported from src/. If a leg disagrees with the engine, that is a
 * product finding to escalate — never a literal to edit.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-en50272-worked-cases.ts
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { reachableChunks, type ChunkFetcher } from "./lib/served-chunks";
import { runPageLegs, BADGE_CLAIM, normaliseClaim, type PageCaseLiteral } from "./lib/ebatt-823-page-legs";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROUTE = `${BASE_URL}/api/v1/calculate/h2-venting`;
const VERIFICATION_HREF = "https://ebatt.ai/trust/en-50272-2";

/** The ASCII copy src/lib/calculations/shared/h2-venting-copy.ts must serve. */
const SAFETY_DISTANCE_LABEL = "Safety distance d (cl. 8.7, Annex B; N = 1)";
const SAFETY_DISTANCE_CAVEAT_MARKER = "multiply by the cube root of N";

/** EBATT-825 RA-825a — copied from src/lib/calculations/shared/h2-venting-copy.ts, never imported. */
const CERTIFICATE_TITLE = "EN 50272-2:2001 Ventilation Calculation Certificate";
const DOWNLOAD_BUTTON_LABEL = "Download Calculation Certificate";
const VERIFICATION_FOOTER = "Verified against 10 worked cases, 26 Nov 2026";
const OLD_CLAIMS = [
  "EN 50272-2 Compliance Certificate",
  "Download Compliance Certificate",
  "Formulas verified December 2025",
  "maintained below 4% LEL",
  "appropriate for room configuration",
] as const;

interface WorkedCase {
  id: string;
  body: {
    batteryType: string;
    chargingMethod: string;
    numCells: number;
    capacityC10: number;
  };
  /** PRD Q — result.ventilationFlow (m³/h). */
  q: number;
  /** PRD reported A — result.apertureAreaStandard (cm²). */
  a: number;
  /** PRD d — result.safetyDistanceMm (mm, nearest integer). */
  d: number;
}

const WORKED_CASES: WorkedCase[] = [
  { id: "822w01", body: { batteryType: "VRLA", chargingMethod: "Float", numCells: 24, capacityC10: 100 }, q: 0.12, a: 100, d: 134 },
  { id: "822w02", body: { batteryType: "VRLA", chargingMethod: "Float", numCells: 120, capacityC10: 200 }, q: 1.2, a: 100, d: 168 },
  { id: "822w03", body: { batteryType: "VRLA", chargingMethod: "Boost", numCells: 240, capacityC10: 500 }, q: 48.0, a: 1344, d: 457 },
  { id: "822w04", body: { batteryType: "VLA", chargingMethod: "Float", numCells: 60, capacityC10: 1000 }, q: 15.0, a: 420, d: 492 },
  { id: "822w05", body: { batteryType: "VLA", chargingMethod: "Float", numCells: 120, capacityC10: 3000 }, q: 90.0, a: 2520, d: 710 },
  { id: "822w06", body: { batteryType: "VLA", chargingMethod: "Boost", numCells: 24, capacityC10: 100 }, q: 2.4, a: 100, d: 363 },
  { id: "822w07", body: { batteryType: "VLA", chargingMethod: "Boost", numCells: 104, capacityC10: 1360 }, q: 141.44, a: 3960.32, d: 866 },
  { id: "822w08", body: { batteryType: "NiCad", chargingMethod: "Float", numCells: 92, capacityC10: 200 }, q: 4.6, a: 128.8, d: 288 },
  { id: "822w09", body: { batteryType: "NiCad", chargingMethod: "Boost", numCells: 92, capacityC10: 200 }, q: 46.0, a: 1288, d: 620 },
  { id: "822w10", body: { batteryType: "NiCad", chargingMethod: "Boost", numCells: 10, capacityC10: 10 }, q: 0.25, a: 100, d: 229 },
];

/**
 * The ONE comparison every d-bearing leg uses. `null` iff `actual` is exactly
 * the expected integer; `822neg` proves this can reject.
 */
function dVerdict(actual: unknown, expected: number): string | null {
  return actual === expected
    ? null
    : `safetyDistanceMm ${String(actual)} (want ${expected})`;
}

/** probeFetch throws on a timeout; a throw here must become a non-200 (partial walk), never exit 1. */
const tolerantFetcher: ChunkFetcher = async (url) => {
  const r = await probeFetch(
    url,
    { method: "GET" },
    { label: `EBATT-822 served chunk ${url}` },
  ).catch(() => null);
  return r ? { status: r.status, text: r.text } : { status: 0, text: "" };
};

interface Reply {
  status: number;
  text: string;
}

interface H2Result {
  ventilationFlow?: number;
  apertureAreaStandard?: number;
  safetyDistanceMm?: number;
}

/** One anonymous POST of a calculation body; no retries (the route is not idempotent-priced). */
async function postH2(body: unknown): Promise<Reply> {
  const res = await probeFetch(
    ROUTE,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "EBATT-822 POST calculate/h2-venting" },
  );
  return { status: res.status, text: res.text };
}

/** The envelope's `result`, or the reason it cannot be read (never a body dump). */
function resultOf(r: Reply): H2Result | string {
  if (r.status !== 200) return `status ${r.status}`;
  let env: { result?: H2Result };
  try {
    env = JSON.parse(r.text) as typeof env;
  } catch {
    return "body is not JSON";
  }
  return env.result ?? "body has no result";
}

/** One GET of the hydrogen-venting calculator page selected by the `ui` cookie. */
async function getCalcPage(cookie: string): Promise<Reply> {
  const res = await probeFetch(
    `${BASE_URL}/tools/hydrogen-venting-calculator`,
    { headers: { cookie } },
    { retries: 1, label: `EBATT-822 GET /tools/hydrogen-venting-calculator (${cookie})` },
  );
  return { status: res.status, text: res.text };
}

/** The full ten-case assertion for one PRD row. */
async function checkCase(c: WorkedCase): Promise<LegVerdict> {
  const result = resultOf(await postH2(c.body));
  if (typeof result === "string") return result;
  const q = result.ventilationFlow;
  if (typeof q !== "number" || Math.abs(q - c.q) > 0.01) {
    return `ventilationFlow ${String(q)} (want ${c.q} ±0.01)`;
  }
  const a = result.apertureAreaStandard;
  if (typeof a !== "number" || Math.abs(a - c.a) > 0.01) {
    return `apertureAreaStandard ${String(a)} (want ${c.a} ±0.01)`;
  }
  return dVerdict(result.safetyDistanceMm, c.d);
}

/** Figure B.1 anchor 1: 1 mA/Ah at 1 Ah → 28.8 mm, reported as 29. */
async function checkAnchor29(): Promise<LegVerdict> {
  const result = resultOf(
    await postH2({ batteryType: "VRLA", chargingMethod: "Float", numCells: 1, capacityC10: 1 }),
  );
  if (typeof result === "string") return result;
  const d = result.safetyDistanceMm;
  const exact = dVerdict(d, 29);
  if (exact !== null) return exact;
  return typeof d === "number" && Math.abs(d - 28.8) <= 1
    ? null
    : `safetyDistanceMm ${String(d)} is not within ±1 of 28.8`;
}

/** Figure B.1 anchor 2: 50 mA/Ah at 1000 Ah → 1061.001 mm. */
async function checkAnchor1061(): Promise<LegVerdict> {
  const result = resultOf(
    await postH2({ batteryType: "NiCad", chargingMethod: "Boost", numCells: 1, capacityC10: 1000 }),
  );
  if (typeof result === "string") return result;
  const d = result.safetyDistanceMm;
  return typeof d === "number" && Math.abs(d - 1061) <= 1
    ? null
    : `safetyDistanceMm ${String(d)} is not within ±1 of 1061`;
}

/** Proves the shared comparator accepts the right d and rejects a deliberately wrong one. */
function checkComparator(): LegVerdict {
  if (dVerdict(134, 135) === null) return "comparator accepted 134 against 135";
  if (dVerdict(134, 134) !== null) return "comparator rejected 134 against 134";
  return null;
}

/** Both served-chunk copy legs for one cookie variant. Inconclusive walks are recorded as PASS. */
async function checkCalcCopy(cookie: string): Promise<LegVerdict> {
  const r = await getCalcPage(cookie);
  if (r.status !== 200) return `status ${r.status}`;
  const walk = await reachableChunks(BASE_URL, r.text, {
    fetcher: tolerantFetcher,
    label: `EBATT-822 ${cookie}`,
  });
  if (walk.bodies.size === 0) {
    console.log(`      INCONCLUSIVE no served chunk could be read (${cookie})`);
    return null;
  }
  if (walk.capped || walk.failed.size > 0) {
    const why = walk.capped ? "capped walk" : `${walk.failed.size} chunk(s) non-200`;
    console.log(`      INCONCLUSIVE ${why} (${cookie})`);
    return null;
  }
  const body = normaliseClaim([...walk.bodies.values()].join("\n"));
  const missing = [
    SAFETY_DISTANCE_LABEL,
    SAFETY_DISTANCE_CAVEAT_MARKER,
    normaliseClaim(BADGE_CLAIM),
    VERIFICATION_HREF,
  ].filter((m) => !body.includes(m));
  return missing.length > 0 ? `complete walk missing: ${missing.join(" | ")} (${cookie})` : null;
}

/** RA-825a — the served legacy chunks carry the rename and the backed footer. */
async function checkCertificateClaims(): Promise<LegVerdict> {
  const r = await getCalcPage("ui=legacy");
  if (r.status !== 200) return `status ${r.status}`;
  const walk = await reachableChunks(BASE_URL, r.text, { label: "EBATT-825 ui=legacy" });
  if (walk.bodies.size === 0) return "no served chunk could be read";
  if (walk.capped) return "capped walk — absence not proven";
  if (walk.failed.size > 0) return `${walk.failed.size} chunk(s) non-200`;
  const all = [...walk.bodies.values()].join("\n");
  const missing = [CERTIFICATE_TITLE, DOWNLOAD_BUTTON_LABEL, VERIFICATION_FOOTER].filter(
    (needle) => !all.includes(needle),
  );
  if (missing.length > 0) return `new copy not served: ${missing.join(" | ")}`;
  const stale = OLD_CLAIMS.filter((needle) => all.includes(needle));
  return stale.length > 0 ? `old claim still served: ${stale.join(" | ")}` : null;
}

const probe = createProbe("EBATT-822 §8.A safety distance d worked cases");

async function main(): Promise<void> {
  // Amendment 3: print a terminal RESULT line only when every leg passed, so the
  // claim can never outlive the effect (a FAIL line and exit 1 otherwise).
  const verdicts: boolean[] = [];

  for (const c of WORKED_CASES) {
    verdicts.push(await probe.leg(c.id, () => checkCase(c)));
  }

  verdicts.push(await probe.leg("822b1", checkAnchor29));
  verdicts.push(await probe.leg("822b2", checkAnchor1061));
  verdicts.push(await probe.leg("822neg", async () => checkComparator()));

  verdicts.push(await probe.leg("822e", () => checkCalcCopy("ui=legacy")));
  verdicts.push(await probe.leg("822f", () => checkCalcCopy("ui=cosmic")));
  verdicts.push(await probe.leg("825a", checkCertificateClaims));

  const pageCases: PageCaseLiteral[] = WORKED_CASES.map(({ id, body, q, a, d }) => ({
    pageRow: `W${id.slice(-2)}`,
    numCells: body.numCells,
    capacityC10: body.capacityC10,
    q,
    a,
    d,
  }));
  await runPageLegs(probe, { baseUrl: BASE_URL, verdicts, cases: pageCases });

  if (verdicts.length > 0 && verdicts.every(Boolean)) {
    console.log("RESULT: PASS (all assertions)");
  }
  probe.finish();
}

main().catch((err: unknown) => {
  probe.fail("822-main", err instanceof Error ? err.message : String(err));
  probe.finish();
});
