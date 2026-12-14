/**
 * EBATT-989 §8.A Runtime Acceptance — the Design Studio's first load no longer
 * ships the panels the first view never shows, and the bundle guard still passes.
 *
 * Browser-free, anonymous, always runs (the leg 5670 CI probe). Against a real
 * Workers preview (`npm run preview:local -- --port 8788`):
 *
 *   RA-989a  GET /design-studio → 200, text/html, and the SSR marker "3D Battery Room".
 *   RA-989b  every eager chunk the served HTML names → 200; the walk is not capped; the
 *            eager set includes ≥ 1 chunk the flight payload lists for the route's own
 *            __PAGE__ segment (a non-vacuous negative); and no eager chunk body contains
 *            any of the moved panels' markers (attach-filter, next-step-card,
 *            landedCostCurrencyConversion, Generate drawings, candidate-cards,
 *            vent-separation-warning, method-popover).
 *   RA-989c  each moved marker except method-popover is present in ≥ 1 lazily reachable
 *            chunk (positive control: the panel still ships, just later).
 *   RA-989d  "Request quotes" is absent from the eager bodies and present in a lazy one
 *            (BomPanel stays lazy).
 *   RA-989e  the `.next` guard helpers pass for both budget keys; the measured eager total
 *            is at or below 290,000 B; designStudioGzipBytes is at or below 325,200 B.
 *   RA-989f  method-popover has a positive control outside the studio: it is present in a
 *            chunk reachable from /tools/ieee-485-battery-sizing (operator amendment A5),
 *            so RA-989b cannot pass merely because the marker was renamed.
 *
 * Writes: none. No model call, no database read or write.
 *
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-studio-first-load.ts
 *   BASE_URL=http://localhost:8788 npm run verify -- studio-first-load
 *   npx tsx scripts/verify-studio-first-load.ts   # BASE_URL defaults to localhost:8788
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import * as fs from "node:fs";
import * as path from "node:path";

import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import {
  chunksContaining,
  lazyChunkPaths,
  pageChunks,
  reachableChunks,
  type ReachableChunks,
} from "./lib/served-chunks";
import {
  collectLazyChunks,
  evaluateBudgets,
  measureGzip,
  readBudget,
  readEagerChunks,
  ROUTE_KEY,
} from "./check-bundle-size";

const LABEL = "EBATT-989 studio first load";
const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const STUDIO_PATH = "/design-studio";
const CALCULATOR_PATH = "/tools/ieee-485-battery-sizing";
const STUDIO_MARKER = "3D Battery Room";

/** Lazy panels this sprint moved; the studio must not ship their code eagerly. */
const MOVED_MARKERS = [
  "attach-filter",
  "next-step-card",
  "landedCostCurrencyConversion",
  "Generate drawings",
  "candidate-cards",
  "vent-separation-warning",
] as const;
/** The header fix: floating-ui must leave the route's root main files. Positive control is RA-989f. */
const FLOATING_UI_MARKER = "method-popover";
/** Already-lazy BomPanel's quotation surface, pinned so it stays off the eager path. */
const QUOTES_MARKER = "Request quotes";
/** Operator amendment A4: the target the measured eager total must still meet. */
const EAGER_TARGET_BYTES = 290_000;
/** Operator amendment A4: the limit is kept; it may not go up. */
const EAGER_LIMIT_BYTES = 325_200;
const NEXT_DIR = path.resolve(".next");
const BUDGET_PATH = path.resolve("scripts", "bundle-budget.json");

interface StudioPage {
  status: number;
  contentType: string;
  text: string;
}

/** The two walks are expensive; fetch each page once and let the legs read what was fetched. */
const fetched: { studio: StudioPage | null; studioWalk: ReachableChunks | null } = {
  studio: null,
  studioWalk: null,
};

async function fetchStudio(): Promise<StudioPage> {
  const page = await probeFetch(
    `${BASE_URL}${STUDIO_PATH}`,
    { method: "GET" },
    { retries: 1, label: `${LABEL} GET ${STUDIO_PATH}` },
  );
  return {
    status: page.status,
    contentType: page.headers.get("content-type") ?? "",
    text: page.text,
  };
}

const fmt = (n: number): string => n.toLocaleString("en-US");

async function legA(): Promise<LegVerdict> {
  const page = await fetchStudio();
  fetched.studio = page;
  if (page.status !== 200) return `GET ${STUDIO_PATH} → ${page.status}`;
  if (!page.contentType.includes("text/html")) return `content-type ${page.contentType}, expected text/html`;
  if (!page.text.includes(STUDIO_MARKER)) return `SSR body does not contain "${STUDIO_MARKER}"`;
  return null;
}

/** The eager bodies from a walk: what the served page loads before any interaction. */
function eagerBodies(walk: ReachableChunks): Map<string, string> {
  const eager = new Set(walk.eager);
  return new Map([...walk.bodies].filter(([p]) => eager.has(p)));
}

/** The walked bodies the HTML did not name: what only an import()/next/dynamic reaches. */
function lazyBodies(walk: ReachableChunks): Map<string, string> {
  const lazy = new Set(lazyChunkPaths(walk));
  return new Map([...walk.bodies].filter(([p]) => lazy.has(p)));
}

async function legB(): Promise<LegVerdict> {
  if (!fetched.studio) return "RA-989a did not fetch /design-studio";
  if (fetched.studio.status !== 200) return `RA-989a saw status ${fetched.studio.status}`;
  const walk = await reachableChunks(BASE_URL, fetched.studio.text, { label: LABEL });
  fetched.studioWalk = walk;
  if (walk.bodies.size === 0) return "the walk fetched no chunk body";
  if (walk.failed.size > 0) {
    return `chunks failed: ${[...walk.failed].map(([p, s]) => `${p} → ${s}`).join(", ")}`;
  }
  if (walk.capped) return `the walk hit its ceiling after ${walk.bodies.size} chunks`;
  const own = pageChunks(fetched.studio.text).filter((p) => walk.eager.includes(p));
  if (own.length === 0) return "the eager set has none of the route's own __PAGE__ chunks";
  const eager = eagerBodies(walk);
  const hits = MOVED_MARKERS.filter((marker) => chunksContaining(eager, marker).length > 0);
  const floating = chunksContaining(eager, FLOATING_UI_MARKER);
  if (hits.length > 0 || floating.length > 0) {
    return `eager chunk(s) still contain: ${[
      ...hits.map((m) => `${m} → ${chunksContaining(eager, m).join(", ")}`),
      ...(floating.length > 0 ? [`${FLOATING_UI_MARKER} → ${floating.join(", ")}`] : []),
    ].join("; ")}`;
  }
  return null;
}

async function legC(): Promise<LegVerdict> {
  const walk = fetched.studioWalk;
  if (!walk) return "RA-989b did not complete the served-chunk walk";
  const lazy = lazyBodies(walk);
  const missing = MOVED_MARKERS.filter((marker) => chunksContaining(lazy, marker).length === 0);
  if (missing.length > 0) return `no lazily reachable chunk contains: ${missing.join(", ")}`;
  return null;
}

async function legD(): Promise<LegVerdict> {
  const walk = fetched.studioWalk;
  if (!walk) return "RA-989b did not complete the served-chunk walk";
  const eagerHits = chunksContaining(eagerBodies(walk), QUOTES_MARKER);
  if (eagerHits.length > 0) return `"${QUOTES_MARKER}" is in eager chunk(s): ${eagerHits.join(", ")}`;
  const lazyHits = chunksContaining(lazyBodies(walk), QUOTES_MARKER);
  if (lazyHits.length === 0) return `no lazily reachable chunk contains "${QUOTES_MARKER}"`;
  return null;
}

async function legE(): Promise<LegVerdict> {
  if (!fs.existsSync(NEXT_DIR)) return `.next not found at ${NEXT_DIR} — run npm run build first`;
  const eager = readEagerChunks(NEXT_DIR);
  const eagerTotal = measureGzip(NEXT_DIR, eager).reduce((sum, row) => sum + row.gzip, 0);
  const lazy = collectLazyChunks(NEXT_DIR, eager);
  const lazyTotal = measureGzip(NEXT_DIR, lazy.files).reduce((sum, row) => sum + row.gzip, 0);
  const budget = readBudget(BUDGET_PATH, eagerTotal, lazyTotal);
  const failed = evaluateBudgets(eagerTotal, lazyTotal, budget).filter((r) => !r.pass);
  if (failed.length > 0) return failed.map((r) => r.message).join("; ");
  if (eagerTotal > EAGER_TARGET_BYTES) {
    return `measured eager ${fmt(eagerTotal)} B exceeds the ${fmt(EAGER_TARGET_BYTES)} B target (${eager.length} chunks)`;
  }
  const limit = budget.designStudioGzipBytes;
  if (typeof limit !== "number" || limit > EAGER_LIMIT_BYTES) {
    return `designStudioGzipBytes ${String(limit)} B is not a number at or below ${fmt(EAGER_LIMIT_BYTES)} B`;
  }
  return null;
}

async function legF(): Promise<LegVerdict> {
  const page = await probeFetch(
    `${BASE_URL}${CALCULATOR_PATH}`,
    { method: "GET" },
    { retries: 1, label: `${LABEL} GET ${CALCULATOR_PATH}` },
  );
  if (page.status !== 200) return `GET ${CALCULATOR_PATH} → ${page.status}`;
  const walk = await reachableChunks(BASE_URL, page.text, { label: `${LABEL} calculator` });
  const hits = chunksContaining(walk.bodies, FLOATING_UI_MARKER);
  if (hits.length === 0) {
    const lazy = lazyChunkPaths(walk).length;
    return `"${FLOATING_UI_MARKER}" is in no chunk reachable from ${CALCULATOR_PATH} ` +
      `(${walk.bodies.size} walked, ${lazy} lazy, ${walk.failed.size} failed${walk.capped ? ", CAPPED" : ""})`;
  }
  return null;
}

async function main(): Promise<void> {
  const probe: Probe = createProbe(LABEL);
  console.log(`${LABEL} §8.A probe against ${BASE_URL} (route ${ROUTE_KEY})`);
  try {
    await probe.leg("989a", legA);
    await probe.leg("989b", legB);
    await probe.leg("989c", legC);
    await probe.leg("989d", legD);
    await probe.leg("989e", legE);
    await probe.leg("989f", legF);
  } catch (error) {
    probe.fail("989-setup", errorText(error));
  }
  probe.finish();
}

if (process.argv[1] && /verify-studio-first-load(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-989 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
