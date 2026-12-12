#!/usr/bin/env node
/**
 * cosmic-scaffold-guard.ts
 *
 * Tier-1 static scaffold-marker guard for EBATT-COSMIC-008A-3.
 *
 * Scans the SOURCE of every file under src/components/tools/** and
 * src/lib/calculations/** for development scaffold markers and exits non-zero
 * on any hit, so a scaffold component can never again ship to prod as a green
 * 200 (see issues #236 / #237 — the H2 venting cosmic scaffold that rendered
 * "SPRINT 2A SCAFFOLD · PHASE B — form sections wire from Legacy" yet returned
 * HTTP 200, passing the route crawler).
 *
 * Markers are CASE-SENSITIVE by design: the real scaffolds that shipped were
 * uppercase (SPRINT 2A SCAFFOLD, PHASE A/B, "wire from"), so case-sensitive
 * matching catches them while NOT false-positiving on legitimate lowercase
 * prose (e.g. the comment at CosmicIEEE485SizingCalculator.tsx:71 referencing a
 * "Sprint 1c-i scaffold"). The marker set is the single exported source of
 * truth shared with the Tier-2 rendered-HTML check in
 * scripts/cosmic-cutover-route-check.ts.
 *
 * This module is Playwright-free so `npm run guard:scaffold` runs in CI in
 * milliseconds with no server and no browser.
 *
 * Usage:
 *   npm run guard:scaffold
 *   npx tsx scripts/cosmic-scaffold-guard.ts
 *
 * BEFORE any future DEFAULT_FLAG flip or per-component cosmic enablement
 * (e.g. removing a FORCE_LEGACY pin), the mandatory interactive smoke in
 * docs/plans/COSMIC-008A-smoke-halt-gate.md MUST be performed and recorded.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Scaffold markers, CASE-SENSITIVE, as a single regex (FR-guard-1 / FR-guard-2).
 * Shared source of truth: imported by scripts/cosmic-cutover-route-check.ts so
 * Tier 1 (this guard) and Tier 2 (rendered HTML) cannot drift (Risk X1).
 */
export const SCAFFOLD_MARKERS = /SCAFFOLD|PHASE A|PHASE B|wire from|Sprint 2A/;

/** Directories scanned by the guard (relative to repo root). */
export const GUARD_SCOPE = [
  "src/components/tools",
  "src/lib/calculations",
] as const;

export interface MarkerHit {
  file: string;
  line: number;
  marker: string;
  text: string;
}

function walk(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...walk(full));
    else results.push(full);
  }
  return results;
}

/**
 * Scan the given directories for scaffold markers. Returns every hit as
 * file:line so failures are actionable (FR-guard-1). Reads source only — never
 * writes (NFR-noflag-1 / §5.3: the guard reads the calc trees, never edits).
 */
export function scanForMarkers(
  scopeDirs: readonly string[] = GUARD_SCOPE,
  rootDir: string = process.cwd()
): MarkerHit[] {
  const hits: MarkerHit[] = [];
  for (const scope of scopeDirs) {
    const abs = path.resolve(rootDir, scope);
    for (const file of walk(abs)) {
      let content: string;
      try {
        content = fs.readFileSync(file, "utf8");
      } catch {
        continue;
      }
      const lines = content.split("\n");
      for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(SCAFFOLD_MARKERS);
        if (m) {
          hits.push({
            file: path.relative(rootDir, file),
            line: i + 1,
            marker: m[0],
            text: lines[i].trim(),
          });
        }
      }
    }
  }
  return hits;
}

function main(): void {
  const hits = scanForMarkers();

  if (hits.length === 0) {
    console.log(
      `PASS: no scaffold markers in ${GUARD_SCOPE.join(", ")} ` +
        `(markers: ${SCAFFOLD_MARKERS.source}).`
    );
    process.exit(0);
  }

  console.error(
    `FAIL: ${hits.length} scaffold marker(s) found in production-route source.`
  );
  for (const hit of hits) {
    console.error(`  ${hit.file}:${hit.line} — "${hit.marker}"  ${hit.text}`);
  }
  console.error(
    "\nA scaffold marker in a production-route component must not ship. " +
      "Remove the marker or complete the wiring before merging."
  );
  process.exit(1);
}

// Only run main() when invoked directly (e.g. `tsx scripts/cosmic-scaffold-guard.ts`),
// so the route-check (Tier 2) and the self-test can import SCAFFOLD_MARKERS /
// scanForMarkers without triggering process.exit (FB-B).
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main();
}
