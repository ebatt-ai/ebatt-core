/**
 * EBATT-416 §8.A runtime acceptance (Sprint 3) — browser-free leg.
 *
 * WHY THIS EXISTS. Sprints 1-2 shipped the discharge-provenance claim surface:
 * the classifier (`discharge-provenance.ts`), three SPEC-normative copy
 * constants (`badge-copy.ts`), and the per-row badges plus table footnote in
 * `DischargeRateTable.tsx`. The only evidence any of it reached a browser was a
 * one-off manual `curl` run by hand after the Sprint 2 deploy. That evidence is
 * not repeatable and expires at the next deploy. This probe turns it into a
 * gate that runs on every change, in ~5 s, with no chromium download and no
 * `opennextjs-cloudflare` build, so it fits inside a single agent dispatch.
 *
 * WHAT IT PROVES — exactly this, and no more:
 *   A1      GET /batteries/1 returns 2xx, not 500. This is the failure class
 *           jsdom cannot see: a server/client-boundary break or a bad import
 *           renders fine under mocks and 500s on the edge (drawings-500, #304).
 *   A2-A3   The served HTML's flight payload still lists >=1 chunk for the
 *           route's own `__PAGE__` segment (Next 16 / Turbopack chunks are flat
 *           hashed names, so the segment is how a chunk is tied to the route),
 *           and every one of them is actually retrievable.
 *   A4-A6   The three copy constants are present, BYTE-EXACT, in those shipped
 *           page chunks. The constants are IMPORTED from `src/lib/batteries/badge-copy`
 *           rather than retyped here, so this file cannot drift from the render
 *           sites: a retyped literal would only ever be compared against itself.
 *   A7      The hyphen variant "Synthesised - constant-Ah" is ABSENT. A4 alone
 *           would pass on a mangled near-match; A7 is the falsifier that makes
 *           the em-dash (U+2014) claim real. Neither assertion pins the dash on
 *           its own — only the pair does.
 *   A8      The chunk also carries "LiFePO4" and " V/cell", the two labels
 *           `DischargeRateTable` renders around the badges. Without A8, A4-A6
 *           would still pass if the constants shipped in the bundle while the
 *           table that renders them was deleted.
 *   A9      BOTH directions of the Legacy calculator's §5 caption fix, over a
 *           chunk set WIDENED past the served HTML. The calculator sits behind a
 *           lazy import, so the 14 chunks the legacy HTML references contain no
 *           Legacy-calculator code at all — sweeping only those made the old
 *           one-directional check STRUCTURALLY vacuous (it would have printed
 *           PASS with the retired claim re-introduced, because the string would
 *           land in a chunk the sweep never fetched). Discovery now walks the
 *           served chunks breadth-first from the HTML-referenced set, following
 *           every `static/chunks/*.js` string inside each fetched chunk
 *           (`scripts/lib/served-chunks.ts`); A9b fails unless that walk reaches
 *           >=1 chunk beyond the eager set, every walked chunk answers 200 and
 *           the walk stays under its cap. A9d then asserts the REPLACEMENT caption is
 *           present, which is simultaneously the positive half of §5 and the
 *           non-vacuity guard that A2 provides for the /batteries leg; only if
 *           it holds may A9e assert the retired claim is absent.
 *
 * WHAT IT DOES NOT PROVE, stated plainly so nobody reports it as covered:
 *
 *   - DOM PRESENCE. Every assertion here is a substring search over downloaded
 *     JavaScript. A string in the bundle is NOT a string on screen — it can be
 *     dead code behind a branch that never runs. This probe cannot tell the
 *     difference. Spec §8.A steps 4-6, in the rendered-DOM sense, are Sprint 4's
 *     Playwright work.
 *   - ROW ATTRIBUTION. That the CORRECT row carries the CORRECT badge, and that
 *     a `measured` row carries NONE (spec §8.A step 5's negative half), needs a
 *     rendered table. Not covered here. Sprint 4.
 *   - THAT THE LEGACY CAPTION RENDERS. A9d proves the replacement caption is in
 *     the shipped lazy chunk, byte-for-byte. It does NOT prove the collapsed
 *     "Show Discharge Rates" panel that holds it ever opens, nor that the <p>
 *     reaches the screen. Same bundle-vs-DOM limit as above; Sprint 4.
 *   - THAT THE LEGACY CAPTION IS DRIFT-PROOF. Unlike A4-A6, A9d's needle is
 *     RETYPED here, not imported: the render site holds it as an inline JSX
 *     literal (`LegacyIEEE485SizingCalculator.tsx:820`), so there is no constant
 *     to import. A9d therefore catches an edit to the component alone; it would
 *     NOT catch someone editing the component and this file together. Promoting
 *     the caption into `badge-copy.ts` would close that gap and is recommended,
 *     but it edits a Sprint 2 render site and is out of scope for this fix.
 *
 * NETWORK NOTE. The deployed edge filters on user-agent: `python-urllib` gets
 * HTTP 403 on static chunks where `curl` and Node's `fetch` get 200. This probe
 * uses `probeFetch` (Node `fetch`), which was tested against https://ebatt.ai
 * and returns 200 on both the page and the chunk. A chunk that does not return
 * 200 is counted as "not swept" rather than failed, and the non-vacuity guards
 * in A3 (all discovered chunks fetched) and A9d (a known Legacy-calculator
 * string was actually reached) stop a blackout from passing vacuously.
 *
 * All requests are idempotent GETs of public pages: no D1 row, no anon quota,
 * no cookie. Keep `probeFetch` at its default `retries: 0` anyway, matching the
 * sibling probes.
 *
 * Usage: `npm run preview:local -- --port 8788`, then
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:provenance-surface`.
 * Against the deployed edge: `BASE_URL=https://ebatt.ai npm run verify:runtime:provenance-surface`.
 *
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";
import {
  lazyChunkPaths,
  pageChunks,
  reachableChunks,
} from "./lib/served-chunks";
// Relative (not "@/") import at the entry point, mirroring the other probes.
// `badge-copy.ts` has no imports and no `import 'server-only'`, so it is safe to
// pull into a `tsx` script. Importing rather than retyping is the whole point:
// see A4-A6 in the header.
import {
  NON_MEASURED_SERIES_FOOTNOTE,
  SYNTHESISED_SERIES_BADGE,
  UNVERIFIED_SERIES_BADGE,
} from "../src/lib/batteries/badge-copy";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const BATTERY_PATH = "/batteries/1";
const LEGACY_PATH = "/tools/ieee-485-battery-sizing";

/**
 * The falsifier for A7. If the em-dash were replaced by a hyphen anywhere in the
 * pipeline (source edit, minifier transform, encoding loss), this variant would
 * appear and the byte-exactness claim would be false.
 */
const HYPHEN_VARIANT = "Synthesised - constant-Ah";

/** The claim Sprint 2 retired from the Legacy calculator's caption (§5). */
const RETIRED_LEGACY_CLAIM = "what this battery can deliver";

/**
 * The caption Sprint 2 put in its place, retyped from
 * `LegacyIEEE485SizingCalculator.tsx:820` (an inline JSX literal — there is no
 * constant to import; see the header's drift caveat). The dash is an em-dash
 * (U+2014). JSX collapses the source's surrounding newlines, so the minified
 * bundle carries exactly these bytes.
 */
const REPLACEMENT_LEGACY_CAPTION =
  "Reference only — the discharge figures recorded for this battery.";

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/**
 * Fetch every chunk, returning the concatenated text of those that returned 200
 * and how many that was. A non-200 chunk is "not swept", not a failure — the
 * caller decides whether a zero sweep is fatal (it always is, but the guard
 * belongs at the assertion, where it can be named).
 */
async function sweepChunks(
  paths: string[],
  label: string,
): Promise<{ text: string; sweptCount: number }> {
  const bodies: string[] = [];
  for (const path of paths) {
    const res = await probeFetch(
      `${BASE_URL}${path}`,
      { method: "GET" },
      { label: `${label} ${path}` },
    );
    if (res.status === 200) {
      bodies.push(res.text);
    } else {
      console.log(`      not swept (HTTP ${res.status}): ${path}`);
    }
  }
  return { text: bodies.join("\n"), sweptCount: bodies.length };
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-416 discharge-provenance claim surface against ${BASE_URL}`,
  );

  // ── A1: the battery detail route survives the edge. ───────────────────────
  const page = await probeFetch(
    `${BASE_URL}${BATTERY_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-416 battery detail route GET" },
  );
  check(
    `A1 GET ${BATTERY_PATH} is 2xx (not 500)`,
    page.status >= 200 && page.status < 300,
    `got ${page.status}, ${page.bytes} bytes`,
  );

  // ── A2: the route's own __PAGE__ chunks are still listed. ─────────────────
  const routeChunks = pageChunks(page.text);
  // A zero match is a FAILURE, not a skip: A4-A8 would otherwise search an
  // empty string and every "absent" assertion would pass vacuously.
  check(
    "A2 flight payload lists >=1 __PAGE__ chunk for /batteries/[id]",
    routeChunks.length > 0,
    "found none — __PAGE__ discovery is stale or the route stopped shipping a " +
      "client bundle; A4-A8 would pass vacuously, so this is fatal",
  );
  if (routeChunks.length > 0) {
    console.log(`      discovered: ${routeChunks.join(", ")}`);
  }

  const route = await sweepChunks(routeChunks, "§8.A EBATT-416 route chunk");
  check(
    "A3 every __PAGE__ chunk fetched 200",
    routeChunks.length > 0 && route.sweptCount === routeChunks.length,
    `swept ${route.sweptCount}/${routeChunks.length}`,
  );

  // ── A4-A6: the three constants ship, byte-exact, in that bundle. ──────────
  check(
    "A4 chunk contains SYNTHESISED_SERIES_BADGE (byte-exact, imported)",
    route.text.includes(SYNTHESISED_SERIES_BADGE),
    `absent from ${route.sweptCount} swept chunk(s): ${JSON.stringify(SYNTHESISED_SERIES_BADGE)}`,
  );
  check(
    "A5 chunk contains UNVERIFIED_SERIES_BADGE (byte-exact, imported)",
    route.text.includes(UNVERIFIED_SERIES_BADGE),
    `absent from ${route.sweptCount} swept chunk(s): ${JSON.stringify(UNVERIFIED_SERIES_BADGE)}`,
  );
  check(
    "A6 chunk contains NON_MEASURED_SERIES_FOOTNOTE (byte-exact, imported)",
    route.text.includes(NON_MEASURED_SERIES_FOOTNOTE),
    `absent from ${route.sweptCount} swept chunk(s): ${JSON.stringify(NON_MEASURED_SERIES_FOOTNOTE)}`,
  );

  // ── A7: the em-dash falsifier. ────────────────────────────────────────────
  check(
    `A7 chunk does NOT contain the hyphen variant ${JSON.stringify(HYPHEN_VARIANT)}`,
    route.sweptCount > 0 && !route.text.includes(HYPHEN_VARIANT),
    route.sweptCount === 0
      ? "nothing was swept, so the absence proves nothing"
      : "present — the em-dash (U+2014) was replaced by a hyphen somewhere in " +
          "the pipeline and A4's byte-exactness claim is false",
  );

  // ── A8: the copy is still wired to the table that renders it. ─────────────
  check(
    'A8 chunk contains the DischargeRateTable labels "LiFePO4" and " V/cell"',
    route.text.includes("LiFePO4") && route.text.includes(" V/cell"),
    `LiFePO4: ${route.text.includes("LiFePO4")}, " V/cell": ${route.text.includes(" V/cell")} — ` +
      "the constants may still ship while the table rendering them is gone",
  );

  // ── A9: the Legacy caption, both directions, over a WIDENED chunk set. ────
  const legacyPage = await probeFetch(
    `${BASE_URL}${LEGACY_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-416 legacy calculator route GET" },
  );
  check(
    `A9a GET ${LEGACY_PATH} is 2xx`,
    legacyPage.status >= 200 && legacyPage.status < 300,
    `got ${legacyPage.status}, ${legacyPage.bytes} bytes`,
  );

  // The HTML-referenced chunks alone do NOT contain the calculator (it is lazily
  // imported), so walk outward from them through every chunk each one names.
  const walk = await reachableChunks(BASE_URL, legacyPage.text, {
    label: "§8.A EBATT-416 legacy chunk",
  });
  const lazyCount = lazyChunkPaths(walk).length;
  check(
    `A9b lazy chunk walk from ${LEGACY_PATH} reached >=1 chunk beyond the HTML`,
    lazyCount > 0 && !walk.capped && walk.failed.size === 0,
    walk.capped
      ? "the walk hit its chunk cap, so an absence over it proves nothing"
      : walk.failed.size > 0
        ? `non-200 chunk(s): ${[...walk.failed].map(([p, st]) => `${p} ${st}`).join(", ")}`
        : "the walk reached no lazy chunk — discovery no longer follows the " +
          "calculator's lazy import, making A9e vacuous",
  );
  console.log(
    `      legacy walk: ${walk.eager.length} HTML-referenced, ` +
      `${walk.bodies.size} fetched 200 (${lazyCount} lazy)`,
  );
  const legacy = {
    text: [...walk.bodies.values()].join("\n"),
    sweptCount: walk.bodies.size,
  };

  // A9d is the non-vacuity guard AND §5's positive half in one assertion: the
  // replacement caption can only be found if the sweep genuinely reached the
  // Legacy calculator's own chunk.
  const captionPresent = legacy.text.includes(REPLACEMENT_LEGACY_CAPTION);
  check(
    "A9d replacement caption present, byte-exact, in the swept legacy set",
    legacy.sweptCount > 0 && captionPresent,
    legacy.sweptCount === 0
      ? "the walk fetched no chunk"
      : `absent from ${legacy.sweptCount} swept chunk(s): ` +
          `${JSON.stringify(REPLACEMENT_LEGACY_CAPTION)} — either §5's caption fix ` +
          "was reverted/edited, or chunk discovery no longer reaches the Legacy " +
          "calculator (in which case A9e below proves nothing)",
  );
  check(
    `A9e retired claim ${JSON.stringify(RETIRED_LEGACY_CLAIM)} absent from all ${legacy.sweptCount} swept legacy chunk(s)`,
    captionPresent && !legacy.text.includes(RETIRED_LEGACY_CLAIM),
    !captionPresent
      ? "gated on A9d — the sweep did not demonstrably reach the Legacy " +
          "calculator, so this absence is structural, not evidential"
      : "the retired claim has been re-introduced — this is the claim↔effect " +
          "regression Sprint 2 fixed",
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] EBATT-416 provenance-surface assertions passed (A1-A9e). " +
      "These prove the strings are IN THE SHIPPED BUNDLE, not that they render " +
      "in the DOM or that the right row carries the right badge — see the header.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
