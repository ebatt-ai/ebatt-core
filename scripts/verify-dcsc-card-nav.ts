/**
 * EBATT-356 Sprint 1 — browser-free route-health probe for EBATT-347 matrix row
 * 13 ("/tools/dc-system-configurator card-nav never returns a 2xx document").
 *
 * WHAT IT DISCRIMINATES. Row 13's [RA-1] failure
 * (e2e/ebatt-321-discoverability.runtime.spec.ts) has two candidate causes: (a)
 * the product — /tools or /tools/dc-system-configurator does not serve a 2xx
 * document; (b) the test — [RA-1] waits for a resourceType() === "document"
 * response, which App-Router <Link> client navigation never produces (it fetches
 * an RSC payload, "fetch"). This answers ONLY (a); [RA-1] itself is Sprint 2's.
 *
 * WHY BROWSER-FREE. The defect IS a browser-navigation artifact, so a browser is
 * the one instrument that cannot answer cleanly — a plain fetch is immune to
 * hydration timing, <Link> click interception and locator strictness, and needs
 * no opennext build (that build false-halted a prior dispatch, #333).
 *
 * EXIT-CODE CONTRACT (EBATT-702). 0 = ROUTE HEALTHY. 1 = ROUTE BROKEN, or the
 * base URL was unreachable. An unreachable base prints NO VERDICT: line, so an
 * environment failure can never be read as a product verdict. ROUTE BROKEN sets
 * process.exitCode = 1 so leg .github/ra-legs/2720-dcsc-card-nav.sh (EBATT-702,
 * #886) can gate on the exit code alone; both verdicts are still printed.
 *
 * INVOCATION (no package.json script, by design — spec §10 / plan §5.2):
 *   E2E_PREVIEW_BASE_URL=https://ebatt.ai npx tsx scripts/verify-dcsc-card-nav.ts
 *   BASE_URL=http://localhost:8788       npx tsx scripts/verify-dcsc-card-nav.ts
 */

import { probeFetch, type ProbeResponse } from "./lib/probe-fetch";

// Module scope, not a global script: tsconfig compiles every scripts/*.ts, and a
// sibling already declares a top-level `main` — without this, TS2393.
export {};

/** Exit 0 only on ROUTE HEALTHY; exit 1 on ROUTE BROKEN or an unreachable preview. */
type RouteVerdict = "ROUTE HEALTHY" | "ROUTE BROKEN";

interface ProbeResult {
  path: string;
  status: number;
  contentType: string | null;
  /** Marker substrings found in the served HTML. */
  markers: Record<string, boolean>;
  location: string | null; // 3xx target — makes a marker-less 3xx diagnosable.
}

// E2E_PREVIEW_BASE_URL is the spec's variable (§4); BASE_URL is what all 31
// sibling scripts/verify-*-runtime.ts probes read. Honour both, spec var first.
const BASE =
  process.env.E2E_PREVIEW_BASE_URL ??
  process.env.BASE_URL ??
  "http://localhost:8788";

const FETCH_TIMEOUT_MS = 15_000;
const PATH_COLUMN = 31;
const INFORMATIONAL = "informational (not part of the verdict — §7.2)";
const NOTE_TAIL = "a finding for a plan revision (§7.2), NOT part of the verdict.";

// Duplicated from e2e/ebatt-321-discoverability.runtime.spec.ts:46 on purpose:
// importing from a Playwright spec would pull @playwright/test into a plain
// `tsx` run. Keep the two definitions identical.
const ok = (status: number): boolean => status >= 200 && status < 400;

const TOOLS_MARKERS: Record<string, string> = {
  dcscCardHref: 'href="/tools/dc-system-configurator"',
  hybridCardHref: 'href="/hybrid-calculator"',
};
const DCSC_MARKERS: Record<string, string> = {
  heading: "DC System Configurator",
  // DCSC_PAGE_VINTAGE_NOTICE (src/lib/dc-systems/vintage-disclaimer.ts:16-17,
  // rendered at src/app/tools/dc-system-configurator/page.tsx:84-86), en dash U+2013 written
  // as an escape so no editor or encoding step can mangle the byte-pinned text.
  vintageNotice: "2019\u20132020 vintage",
};

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function probe(path: string, markers: Record<string, string>): Promise<ProbeResult> {
  let res: ProbeResponse;
  try {
    // #557: bounded (connect + headers + body under one window); retries default 0.
    res = await probeFetch(
      new URL(path, BASE).toString(),
      { redirect: "manual", headers: { accept: "text/html" } },
      { timeoutMs: FETCH_TIMEOUT_MS, label: `GET ${path}` },
    );
  } catch (err) {
    // Path-tagged rethrow → main() exits 1: a refusal is not a bad status.
    throw new Error(`GET ${path} — ${reason(err)}`);
  }
  const contentType = res.headers.get("content-type");
  const body = contentType?.includes("text/html") ? res.text : "";
  return {
    path,
    status: res.status,
    contentType,
    markers: Object.fromEntries(
      Object.entries(markers).map(([k, needle]) => [k, body.includes(needle)]),
    ),
    location: res.headers.get("location"),
  };
}

function formatProbe(result: ProbeResult, suffix: string): string {
  const markers = Object.entries(result.markers)
    .map(([n, found]) => `${n}=${found ? "PASS" : "MISSING"}`)
    .join(" ");
  const detail = [markers, suffix].filter((part) => part.length > 0).join(" ");
  const type = result.contentType ?? "(no content-type)";
  return `  ${result.path.padEnd(PATH_COLUMN)} ${result.status} ${type}  ${detail}`.trimEnd();
}

/** Verdict rule (spec §5): 2xx/3xx AND text/html AND every marker present. */
function problemsFor(result: ProbeResult): string[] {
  const problems: string[] = [];
  if (!ok(result.status)) problems.push(`status ${result.status} (expected 2xx/3xx)`);
  const type = result.contentType ?? "(absent)"; // never includes text/html
  if (!type.includes("text/html")) problems.push(`content-type ${type} (want text/html)`);
  const gone = Object.keys(result.markers).filter((name) => !result.markers[name]);
  if (gone.length > 0) problems.push(`missing markers: ${gone.join(", ")}`);
  // Diagnostic only, never a problem by itself: ok() deliberately accepts 3xx.
  if (problems.length > 0 && result.location !== null) {
    problems.push(`location: ${result.location}`);
  }
  return problems;
}

/** Probe 3, informational ONLY (spec §7.2) — never an input to the verdict. */
async function probeHybridInformationally(): Promise<void> {
  try {
    const hybrid = await probe("/hybrid-calculator", {});
    console.log(formatProbe(hybrid, INFORMATIONAL));
    if (problemsFor(hybrid).length > 0) {
      console.log(`NOTE: /hybrid-calculator ${hybrid.status} — ${NOTE_TAIL}`);
    }
  } catch (err) {
    console.log(`NOTE: /hybrid-calculator unreachable (${reason(err)}) — ${NOTE_TAIL}`);
  }
}

async function main(): Promise<void> {
  console.log(`[EBATT-356 Sprint 1] base=${BASE}`);

  let verdictProbes: ProbeResult[]; // Probes 1-2 — the only verdict-bearing ones.
  try {
    const tools = await probe("/tools", TOOLS_MARKERS);
    console.log(formatProbe(tools, ""));
    const dcsc = await probe("/tools/dc-system-configurator", DCSC_MARKERS);
    console.log(formatProbe(dcsc, ""));
    verdictProbes = [tools, dcsc];
  } catch (err) {
    // No VERDICT: line on this path — spec §5 test case 2 requires an
    // environment failure to resolve to neither verdict.
    console.error(`PREVIEW UNREACHABLE: ${BASE} — ${reason(err)}`);
    process.exitCode = 1;
    return;
  }

  await probeHybridInformationally();

  const failures = verdictProbes.flatMap((result) => {
    const problems = problemsFor(result);
    return problems.length === 0 ? [] : [`${result.path}: ${problems.join("; ")}`];
  });
  for (const failure of failures) console.log(`  BROKEN  ${failure}`);

  const verdict: RouteVerdict = failures.length ? "ROUTE BROKEN" : "ROUTE HEALTHY";
  // Always the last line of stdout. EBATT-702: ROUTE BROKEN now exits 1 so a CI leg
  // can fail on it; an unreachable preview still exits 1 with no VERDICT: line.
  console.log(`VERDICT: ${verdict}`);
  if (failures.length) process.exitCode = 1;
}

void main();
