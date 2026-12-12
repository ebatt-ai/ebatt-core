/**
 * EBATT-650 §8.A runtime acceptance — browser-free.
 *
 * WHAT THIS PROVES.
 *   RA-650a  The Workers preview serves (HTTP 200) every built client chunk carrying the NiCd literal
 *            8507.30, and those bytes contain >= MIN_SITES chemistry -> HS switches (each switch counted
 *            once per distinct 200-character preceding window).
 *   RA-650b  Every such switch defaults lead-acid (VRLA/VLA) to HS 8507.20, none to 8507.10.
 *
 * WHAT THIS DOES NOT PROVE. No PDF is rendered here: the rendered text is covered by
 * src/__tests__/components/sds-templates.test.tsx and src/lib/deliverables/__tests__/shipping-content.test.ts.
 *
 * NEVER SELF-SKIPS: a missing build dir, zero sites, a non-200 chunk or an unreachable preview
 * FAILs both legs and exits 1.
 *
 * Prereqs: npm run preview (builds .open-next, serves :8788), then
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-650-lead-acid-hs
 * Writes: nothing.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { probeFetch } from "./lib/probe-fetch";

export {};

const BUILD_DIRS = [".open-next/assets/_next/static/chunks", ".next/static/chunks"];
/** Every chunk bundling one of the three switches carries the NiCd subheading literal. */
const MARKER = "8507.30";
/**
 * One chemistry -> HS switch, minified: the lithium literal, the "nicad" key, the NiCd literal, then the
 * lead-acid default (group 1). Matches `case"nicad":return"8507.30";default:return"…"` and
 * `"nicad"===e?"8507.30":"…"`.
 */
const SITE =
  /["']8507\.60["'][^"']{0,40}["']nicad["'][^"']{0,40}["']8507\.30["'][^"']{0,40}["'](8507\.\d\d)["']/g;
const LEAD_ACID_HS = "8507.20";
/** sds-content.ts and HazmatDeclarationPDF.tsx; shipping-content.ts's copy may be tree-shaken. */
const MIN_SITES = 2;
/** Characters of served text immediately preceding a match that identify one switch site. */
const WINDOW_CHARS = 200;
/** Characters of context printed around each MARKER when no site matches. */
const CONTEXT_CHARS = 80;

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const LEG_A = "RA-650a the preview serves >= 2 chemistry-to-HS switches in its client chunks";
const LEG_B = "RA-650b every served switch defaults lead-acid (VRLA/VLA) to HS 8507.20";

let failures = 0;

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures += 1;
}

interface Site {
  rel: string;
  code: string;
  snippet: string;
  window: string;
}

/** Relative paths of every built chunk carrying MARKER, from the first build dir that exists. */
function markerChunks(): string[] | null {
  for (const dir of BUILD_DIRS) {
    if (!fs.existsSync(dir)) continue;
    return fs
      .readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".js"))
      .filter((f) => fs.readFileSync(path.join(dir, f), "utf8").includes(MARKER))
      .map((f) => f.split(path.sep).join("/"));
  }
  return null;
}

/** GET each chunk from the preview and collect every raw switch site in the SERVED bytes. */
async function servedSites(rels: string[]): Promise<{ rawSites: Site[]; bad: string[] }> {
  const rawSites: Site[] = [];
  const bad: string[] = [];
  for (const rel of rels) {
    const res = await probeFetch(`${BASE_URL}/_next/static/chunks/${rel}`, {}, {
      retries: 1,
      label: `ebatt-650 GET ${rel}`,
    });
    if (res.status !== 200) {
      bad.push(`${rel} → ${res.status}`);
      continue;
    }
    const found = [...res.text.matchAll(SITE)].map((m) => {
      const at = m.index ?? 0;
      return {
        rel,
        code: m[1],
        snippet: m[0],
        window: res.text.slice(Math.max(0, at - WINDOW_CHARS), at),
      };
    });
    if (found.length === 0) {
      const at = res.text.indexOf(MARKER);
      console.log(`  no site in ${rel}; context: ${res.text.slice(Math.max(0, at - CONTEXT_CHARS), at + CONTEXT_CHARS)}`);
    }
    rawSites.push(...found);
  }
  return { rawSites, bad };
}

/** One entry per distinct preceding window; identical switches in different chunks count once. */
function distinctSites(rawSites: Site[]): Site[] {
  const byWindow = new Map<string, Site>();
  for (const site of rawSites) {
    if (!byWindow.has(site.window)) byWindow.set(site.window, site);
  }
  return [...byWindow.values()];
}

/** Which source switch a site most likely came from, from its preceding window. */
function siteTag(site: Site): string {
  if (site.window.includes("VRLA (Valve-Regulated Lead-Acid)")) return "sds/shipping";
  if (site.window.includes("UN2800") || site.window.includes("UN2795")) return "hazmat";
  return "unidentified";
}

function reportSites(sites: Site[]): void {
  for (const site of sites) {
    console.log(`  site ${site.rel} [${siteTag(site)}]: ${site.snippet}`);
    console.log(`    window: ${site.window}`);
  }
}

async function main(): Promise<void> {
  const rels = markerChunks();
  if (rels === null) {
    const reason = `no build dir (${BUILD_DIRS.join(", ")}); run npm run preview first`;
    check(LEG_A, false, reason);
    check(LEG_B, false, reason);
    return;
  }
  const { rawSites, bad } = await servedSites(rels);
  const sites = distinctSites(rawSites);
  reportSites(sites);
  check(
    LEG_A,
    bad.length === 0 && sites.length >= MIN_SITES,
    `${sites.length} distinct site(s) in ${rels.length} marker chunk(s), need ${MIN_SITES}${bad.length ? `; ${bad.join("; ")}` : ""}`,
  );
  const wrong = rawSites.filter((s) => s.code !== LEAD_ACID_HS);
  check(
    LEG_B,
    sites.length >= MIN_SITES && wrong.length === 0,
    `${wrong.length} of ${rawSites.length} raw site(s) not ${LEAD_ACID_HS}: ${wrong.map((s) => `${s.rel}=${s.code}`).join(", ") || "too few sites"}`,
  );
}

main()
  .catch((err: unknown) => {
    const reason = `probe crashed: ${err instanceof Error ? err.message : String(err)}`;
    check(LEG_A, false, reason);
    check(LEG_B, false, reason);
  })
  .finally(() => process.exit(failures === 0 ? 0 : 1));
