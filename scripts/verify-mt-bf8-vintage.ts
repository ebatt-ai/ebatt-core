/**
 * EBATT-645 §8.A runtime acceptance (mt-bf BF-8, OD-15) — the DCSC catalog
 * data vintage and review status reach the RFQ on the real Workers edge.
 *
 * The serializer (`src/hooks/useRequestQuote.ts`) and the quote card
 * (`src/components/quotes/QuoteSourceCard.tsx`) are CLIENT-side, so a
 * browser-free probe cannot prove the configurator passed the fields (the
 * convention at scripts/verify-dsc-controller.ts:41 — probes never value-import
 * a `"use client"` module). What this probe proves on the edge is the two
 * halves that can be proven without a browser:
 *
 *   (1) `POST /api/v1/dc-systems/recommend` still supplies `dataVintage` and
 *       `reviewStatus` on the recommended system (the values the client copies,
 *       filled at src/app/api/v1/dc-systems/recommend/route.ts:111-112 from the
 *       D1 row), and
 *   (2) the quotes API stores and returns the opaque `sourceDataJson` unchanged,
 *       including both keys, while still refusing to serve it anonymously.
 *
 * The configurator → serializer → card link is proven by unit case 4 and by
 * e2e/mt-bf8-vintage.runtime.spec.ts (Tester-run, browser).
 *
 * NO CONSTANT IS IMPORTED FROM src/ EXCEPT `SESSION_CONFIG` — request plumbing
 * (a cookie name), never an asserted value. Every needle below is hardcoded and
 * cited: importing the value under test would only prove it equals itself.
 *
 * Legs (SPEC §8.A + amendment A2):
 *   RA-BF8a  E2E_SESSION_COOKIE present — else every session leg FAILs
 *   RA-BF8b  POST /recommend → 2xx; options[0].dataVintage === "2019-2020" and
 *            options[0].reviewStatus === "unreviewed"; cheapest, when non-null,
 *            carries the same two labels
 *   RA-BF8c  POST /api/v1/quotes with the §4.1 key set, the vintage/review
 *            values COPIED FROM THE LIVE RA-BF8b RESPONSE (never the literals)
 *            → 201 with a non-empty result.id
 *   RA-BF8d  GET /api/v1/quotes/{id} → 2xx; sourceType dcsc_configurator;
 *            parsed sourceDataJson carries both keys with the seeded literals
 *   RA-BF8e  the same GET with no cookie → 401 authentication_error (the stored
 *            payload is not readable anonymously)
 *   RA-BF8f  DEFECT-SENSITIVE (A2): anonymous GET /quotes/new → 2xx; every
 *            referenced JS chunk → 200; the route is identified by the chunks
 *            the flight payload lists for its own `__PAGE__` segment, else by
 *            the route's client-reference manifest `entryJSFiles`; and ≥ 1
 *            fetched chunk contains BOTH ASCII literals
 *            `vintage unknown` and `dc-price-vintage-quote`. Red at the base:
 *            `git grep -n "vintage unknown\|dc-price-vintage-quote" -- src` → 0.
 *
 * A green RA-BF8b/c/d needs no code change from this sprint (they hold at the
 * base); RA-BF8f is the leg that turns red without the fix.
 *
 * Writes: one `quote_requests` row under the fixture user in the local scratch
 * D1. The quote POST is not one of the four paced write routes; it uses 1 of the
 * route's own 20/min budget (src/app/api/v1/quotes/route.ts:22-24).
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts   # mints E2E_SESSION_COOKIE
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- mt-bf8-vintage
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed. Never self-skips.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { probeFetch } from "./lib/probe-fetch";
import { eagerChunks, pageChunks } from "./lib/served-chunks";
import { DCSC_RFQ_PREMISES } from "./lib/rfq-premises";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

const RECOMMEND_PATH = "/api/v1/dc-systems/recommend";
const QUOTES_PATH = "/api/v1/quotes";
const NEW_QUOTE_PAGE = "/quotes/new";

/** The two defect-sensitive literals (A2). ASCII only, so no minifier escaping
 *  can make a correct build miss them; the `·` text is deliberately NOT used. */
const LITERAL_VINTAGE_UNKNOWN = "vintage unknown";
const LITERAL_TESTID = "dc-price-vintage-quote";

/** Seeded catalog values — hardcoded and cited, never imported (SPEC §8.A):
 *  every row is `data_vintage '2019-2020'` (migrations/0064_dc-systems-catalog-
 *  seed.sql) and `review_status 'unreviewed'` (scripts/verify-dc-recommend-
 *  runtime.ts:106-107). */
const SEEDED_VINTAGE = "2019-2020";
const SEEDED_REVIEW_STATUS = "unreviewed";

/** The recommend probe's exact body (scripts/verify-dc-recommend-runtime.ts:41-
 *  54), restated literally per the probe convention. `landedCostCurrency`
 *  defaults to "USD"; the body is nested under `calculation` because
 *  dcSystemRecommendInputSchema is a ZodEffects (dc-systems/schemas.ts:20-29). */
const CALCULATION_BODY = {
  nominalBatteryVoltage: 108,
  futureGrowthContingencyPercent: 10,
  designMarginPercent: 10,
  batteryTemperatureDegreesC: -5,
  depthOfDischargePercent: 75,
  rechargeRatePercent: 10,
  loads: [
    { isContinuous: true, powerWatts: 5000, durationMinutes: 300 },
    { isContinuous: false, powerWatts: 8000, durationMinutes: 1 },
  ],
} as const;

const RECOMMEND_BODY = { calculation: CALCULATION_BODY, landedCostCurrency: "USD" } as const;

type Check = [label: string, ok: boolean, detail?: string];
let failures = 0;

/** One `PASS  RA-BF8x — …` / `FAIL  RA-BF8x — …` line per leg (scripts/
 *  ra-floor-guard.sh counts them; exactly two spaces). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] => [
    ["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)],
  ]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) {
    console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Walk a dotted path into a parsed JSON body. */
function at(obj: unknown, dotted: string): unknown {
  return dotted
    .split(".")
    .reduce<unknown>(
      (acc, key) => (acc && typeof acc === "object" ? (acc as Record<string, unknown>)[key] : undefined),
      obj,
    );
}

const str = (v: unknown): v is string => typeof v === "string" && v.length > 0;

/** Copied from the LIVE RA-BF8b response — never fabricated from the literals. */
let liveVintage: string | null = null;
let liveReviewStatus: string | null = null;
let quoteId: string | null = null;

async function legA(): Promise<Check[]> {
  return [["E2E_SESSION_COOKIE is set", str(SESSION), SESSION ? "present" : "absent — seed it with scripts/seed-runtime-acceptance-e2e.ts"]];
}

async function legB(): Promise<Check[]> {
  if (!str(SESSION)) return [["depends on RA-BF8a", false, "no E2E_SESSION_COOKIE"]];
  const res = await probeFetch(
    `${BASE_URL}${RECOMMEND_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify(RECOMMEND_BODY),
    },
    { retries: 0, label: "ebatt-645 POST /api/v1/dc-systems/recommend" },
  );
  const body = parseJson(res.text);
  const vintage = at(body, "result.recommendation.options.0.dataVintage");
  const review = at(body, "result.recommendation.options.0.reviewStatus");
  if (str(vintage) && str(review)) {
    liveVintage = vintage;
    liveReviewStatus = review;
  }
  // OD-37 (EBATT-703): after the rule flip both picks are null and the seeded row is
  // served as a price-on-request option; options[0] is a seeded row under both rules.
  const cheapest = at(body, "result.recommendation.cheapest");
  const cheapestVintage = at(body, "result.recommendation.cheapest.dataVintage");
  const cheapestReview = at(body, "result.recommendation.cheapest.reviewStatus");
  return [
    [
      "POST /recommend → 2xx",
      res.status >= 200 && res.status < 300,
      `status ${res.status}`,
    ],
    [
      `recommendation.options[0].dataVintage === "${SEEDED_VINTAGE}"`,
      vintage === SEEDED_VINTAGE,
      `got ${JSON.stringify(vintage)}`,
    ],
    [
      `recommendation.options[0].reviewStatus === "${SEEDED_REVIEW_STATUS}"`,
      review === SEEDED_REVIEW_STATUS,
      `got ${JSON.stringify(review)}`,
    ],
    [
      "cheapest, when non-null, carries the same vintage and review status",
      cheapest == null || (cheapestVintage === vintage && cheapestReview === review),
      `cheapest=${JSON.stringify({ cheapestVintage, cheapestReview })}`,
    ],
  ];
}

async function legC(): Promise<Check[]> {
  if (liveVintage == null || liveReviewStatus == null) {
    return [["depends on RA-BF8b", false, "no live dataVintage/reviewStatus to copy"]];
  }
  // §4.1 key set, restated; the sizing premises come from scripts/lib/rfq-premises.ts.
  // The two values under test come from the live recommend response above; the rest
  // are opaque payload fields.
  const sourceData = {
    calculationType: "dcsc_configurator",
    nominalBatteryVoltage: 108,
    optimumBatteryCapacityAh: 665.6,
    optimumChargerContinuousRatingA: 112.9,
    continuousLoadCurrentA: 112.9,
    totalLoadWatts: 5000,
    ...DCSC_RFQ_PREMISES,
    choice: "cheapest",
    selectedSystemId: "bf8-probe-system",
    estimatedLandedCost: 25030,
    landedCostCurrency: "USD",
    dataVintage: liveVintage,
    reviewStatus: liveReviewStatus,
    capacityBasisNote: "Design aid only — not the procurement figure.",
  };
  const res = await probeFetch(
    `${BASE_URL}${QUOTES_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify({
        // A1: non-empty, ≤ 200 chars (src/lib/quotes/schemas.ts:258).
        title: "BF-8 vintage probe — DC System",
        sourceType: "dcsc_configurator",
        sourceDataJson: JSON.stringify(sourceData),
      }),
    },
    { retries: 0, label: "ebatt-645 POST /api/v1/quotes" },
  );
  const body = parseJson(res.text);
  const id = at(body, "result.id");
  if (str(id)) quoteId = id;
  return [
    [
      "POST /api/v1/quotes → 2xx",
      res.status >= 200 && res.status < 300,
      `status ${res.status}`,
    ],
    ["result.id is a non-empty string", str(id), `got ${JSON.stringify(id)}`],
  ];
}

async function legD(): Promise<Check[]> {
  if (!str(quoteId)) return [["depends on RA-BF8c", false, "no quote id"]];
  const res = await probeFetch(
    `${BASE_URL}${QUOTES_PATH}/${quoteId}`,
    { headers: { cookie: COOKIE } },
    { retries: 0, label: `ebatt-645 GET /api/v1/quotes/${quoteId}` },
  );
  const body = parseJson(res.text);
  const sourceType = at(body, "result.quote.sourceType");
  const sourceDataJson = at(body, "result.quote.sourceDataJson");
  const stored = typeof sourceDataJson === "string" ? parseJson(sourceDataJson) : null;
  const vintage = at(stored, "dataVintage");
  const review = at(stored, "reviewStatus");
  return [
    ["GET /api/v1/quotes/{id} → 2xx", res.status >= 200 && res.status < 300, `status ${res.status}`],
    ["result.quote.sourceType === \"dcsc_configurator\"", sourceType === "dcsc_configurator", `got ${JSON.stringify(sourceType)}`],
    [
      `stored sourceDataJson.dataVintage === "${SEEDED_VINTAGE}"`,
      vintage === SEEDED_VINTAGE,
      `got ${JSON.stringify(vintage)}`,
    ],
    [
      `stored sourceDataJson.reviewStatus === "${SEEDED_REVIEW_STATUS}"`,
      review === SEEDED_REVIEW_STATUS,
      `got ${JSON.stringify(review)}`,
    ],
  ];
}

async function legE(): Promise<Check[]> {
  if (!str(quoteId)) return [["depends on RA-BF8c", false, "no quote id"]];
  const res = await probeFetch(
    `${BASE_URL}${QUOTES_PATH}/${quoteId}`,
    {},
    { retries: 0, label: `ebatt-645 anonymous GET /api/v1/quotes/${quoteId}` },
  );
  const body = parseJson(res.text);
  const type = at(body, "error.type");
  return [
    ["anonymous GET → 401", res.status === 401, `status ${res.status}`],
    ["error.type === \"authentication_error\"", type === "authentication_error", `got ${JSON.stringify(type)}`],
  ];
}

const normalizeAsset = (raw: string): string =>
  raw
    .split("?")[0]
    .replace(/\\/g, "/")
    .replace(/^\/_next\//, "")
    .replace(/^\.next\//, "")
    .replace(/^\//, "");

/**
 * Route identity fallback (A2/F1): Next 16 Turbopack writes the per-route
 * client-reference manifest at `.next/server/app/quotes/new/page_client-
 * reference-manifest.js` as `globalThis.__RSC_MANIFEST["/quotes/new/page"] = {
 * … entryJSFiles: { "<project>/quotes/new/page": ["static/chunks/…js"] } … }`
 * (the format scripts/check-bundle-size.ts:56,120-152 reads for the bundle
 * guard — restated here, not imported). Returns the eager entry files, or null
 * when the manifest is absent/not parseable.
 */
function manifestEntryPaths(): { file: string; entries: string[] } | null {
  const routeKey = "/quotes/new/page";
  const file = path.join(".next", "server", "app", `${routeKey.slice(1)}_client-reference-manifest.js`);
  if (!fs.existsSync(file)) return null;
  const source = fs.readFileSync(file, "utf8");
  const marker = `globalThis.__RSC_MANIFEST["${routeKey}"]`;
  const atMarker = source.indexOf(marker);
  if (atMarker < 0) return null;
  const eq = source.indexOf("=", atMarker + marker.length);
  if (eq < 0) return null;
  let body = source.slice(eq + 1).trim();
  if (body.endsWith(";")) body = body.slice(0, -1).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
  } catch {
    return null;
  }
  const entryJSFiles = (parsed as { entryJSFiles?: unknown } | null)?.entryJSFiles;
  if (!entryJSFiles || typeof entryJSFiles !== "object") return null;
  const entries = Object.values(entryJSFiles as Record<string, unknown>)
    .flat()
    .filter((f): f is string => typeof f === "string" && f.endsWith(".js"));
  return entries.length > 0 ? { file, entries } : null;
}

async function legF(): Promise<Check[]> {
  const page = await probeFetch(`${BASE_URL}${NEW_QUOTE_PAGE}`, {}, { retries: 1, label: "ebatt-645 GET /quotes/new" });
  const checks: Check[] = [
    [
      "anonymous GET /quotes/new → 2xx",
      page.status >= 200 && page.status < 300,
      `status ${page.status}`,
    ],
  ];
  if (page.status < 200 || page.status >= 300) return checks;

  const paths = eagerChunks(page.text);
  checks.push(["the HTML references ≥ 1 JS chunk", paths.length > 0, `${paths.length} chunk paths`]);
  if (paths.length === 0) return checks;

  const bytes: { path: string; ok: boolean; text: string }[] = [];
  for (const p of paths) {
    const res = await probeFetch(`${BASE_URL}${p}`, {}, { retries: 1, label: `ebatt-645 GET ${p}` });
    bytes.push({ path: p, ok: res.status === 200, text: res.status === 200 ? res.text : "" });
  }
  const bad = bytes.filter((b) => !b.ok).map((b) => b.path);
  checks.push(["every referenced chunk → 200", bad.length === 0, bad.join("; ") || `${bytes.length} chunks`]);

  // Route identity: the chunks the flight payload lists for /quotes/new's own __PAGE__ segment, else
  // the manifest's eager entry list. `page-` paths do not exist on Turbopack (#1833).
  const chunkSet = new Set(paths.map(normalizeAsset));
  const own = pageChunks(page.text).filter((p) => paths.includes(p));
  const manifest = own.length > 0 ? null : manifestEntryPaths();
  const manifestMatch = manifest?.entries.find((entry) => chunkSet.has(normalizeAsset(entry)));
  const routeId =
    own.length > 0
      ? `__PAGE__ segment lists ${own.length} served chunk(s), first ${own[0]}`
      : manifestMatch
        ? `manifest ${manifest?.file}: ${manifestMatch}`
        : null;
  checks.push([
    "route identity: the __PAGE__ segment or the route manifest names a served /quotes/new chunk",
    routeId != null,
    routeId ?? `no __PAGE__ chunk and no entryJSFiles match (manifest ${manifest?.file ?? "absent"})`,
  ]);

  const literalHits = bytes.filter(
    (b) => b.text.includes(LITERAL_VINTAGE_UNKNOWN) && b.text.includes(LITERAL_TESTID),
  );
  checks.push([
    `≥ 1 chunk contains both "${LITERAL_VINTAGE_UNKNOWN}" and "${LITERAL_TESTID}"`,
    literalHits.length >= 1,
    literalHits.map((h) => h.path).join(", ") || `0 of ${bytes.length} chunks`,
  ]);
  return checks;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-645 DCSC vintage + review status runtime acceptance against ${BASE_URL}`);
  await leg("RA-BF8a", "E2E_SESSION_COOKIE is set", legA);
  await leg("RA-BF8b", "recommend supplies dataVintage + reviewStatus", legB);
  await leg("RA-BF8c", "a dcsc_configurator quote is created with the live values", legC);
  await leg("RA-BF8d", "GET returns the stored keys unchanged", legD);
  await leg("RA-BF8e", "the stored payload stays authentication-gated", legE);
  await leg("RA-BF8f", "/quotes/new ships the vintage label in its JS", legF);
  if (failures > 0) {
    console.log(`FAIL  ${failures} leg(s) failed`);
    process.exit(1);
  }
  console.log("PASS  all EBATT-645 §8.A legs");
}

void main();
