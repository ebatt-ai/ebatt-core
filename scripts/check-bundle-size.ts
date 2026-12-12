#!/usr/bin/env node
/**
 * check-bundle-size.ts
 *
 * EBATT-308 Sprint 6 — PRD §10 bundle-size guard for the /design-studio route
 * (spec §5-Sprint-6, plan D5/D6), extended by EBATT-BUGFIX-1341 (#1341) with a
 * lazy budget and ported to Next 16 by EBATT-639.
 *
 * Next 16.4.5 no longer writes `.next/app-build-manifest.json` (the field was
 * removed from `next/dist`), so this guard now reads the manifests that the
 * same `npm run build` does emit:
 *
 * EAGER: `.next/server/app/design-studio/page_client-reference-manifest.js`
 *        (`entryJSFiles`, Turbopack) plus `.next/build-manifest.json`
 *        (`rootMainFiles`, the shared App Router bootstrap chunks). This is the
 *        same measurement the Next 15 `app-build-manifest.json` produced for
 *        `pages["/design-studio/page"]`: rootMainFiles ∪ page entrypoint JS.
 *        Entry CSS and the sibling error/global-error entries are deliberately
 *        not counted, matching the old `pages[route]` basis.
 *
 * LAZY: Turbopack does not emit `.next/react-loadable-manifest.json`. It emits
 *       per-route "loader" chunks instead: a reachable client chunk whose body
 *       is a table like
 *       `s.v(t=>Promise.all(["static/chunks/a.js","static/chunks/b.js"]).map(...))`.
 *       A reachability fixpoint rooted at the eager set reads every reachable
 *       JS chunk, takes the `static/chunks/*.js` paths it references, verifies
 *       each file exists on disk and de-duplicates against the eager set. Those
 *       are the import() / next/dynamic chunks the route can load.
 *
 * Every failure mode is EXPLICIT — missing manifest / route key / entryJSFiles /
 * rootMainFiles / chunk file / budget key, empty eager or lazy list, over budget
 * — never a silent pass. Both budgets are reported before the exit.
 *
 * Re-baseline (plan R2): `npm run build && npm run guard:bundle`, then commit
 * the printed MEASURED eager total + 51200 as designStudioGzipBytes and/or the
 * MEASURED lazy total + 51200 as designStudioLazyGzipBytes.
 *
 * tsx/Node only (CI: guards.yml, bundle step) — Workers runtime constraints do not
 * apply to scripts/ (guard:worker scans src/ server surfaces only).
 *
 * Usage: npm run guard:bundle   |   npx tsx scripts/check-bundle-size.ts
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/** Exact app-route key for the guarded route. */
export const ROUTE_KEY = "/design-studio/page";

/** Headroom the re-baseline procedure adds on top of a fresh measurement. */
export const BUDGET_HEADROOM_BYTES = 51_200;

/** Next 16 per-route client-reference manifest, relative to `.next`. */
const MANIFEST_REL = path.join("server", "app", `${ROUTE_KEY.slice(1)}_client-reference-manifest.js`);

/** Turbopack chunk reference inside a loader chunk, e.g.
 *  `["static/chunks/a.js","static/chunks/b.js"].map(t=>t.l(t))`. */
const CHUNK_REF_RE = /static\/chunks\/([^"'\s)]+?\.js)(?=["')])/g;

export class BundleGuardError extends Error {
  override name = "BundleGuardError";
}

export interface ClientReferenceManifest {
  entryJSFiles?: Record<string, string[]>;
  clientModules?: Record<string, { chunks?: unknown[] }>;
}
export interface LazyChunks {
  files: string[];
  /** Lazy file → the reachable file that references it. */
  referencedBy: Record<string, string>;
}
export interface ChunkSize {
  file: string;
  raw: number;
  gzip: number;
}
export interface BundleBudget {
  designStudioGzipBytes?: unknown;
  designStudioLazyGzipBytes?: unknown;
}
export interface BudgetResult {
  key: "designStudioGzipBytes" | "designStudioLazyGzipBytes";
  pass: boolean;
  message: string;
}

const fmt = (n: number): string => n.toLocaleString("en-US");

/** Normalise a manifest/loader path to the `.next`-relative form used by readChunk.
 *  Turbopack entryJSFiles are bare `static/chunks/x.js`; clientModules and some
 *  loader tables use `/_next/static/chunks/x.js`; build-manifest uses
 *  `static/chunks/x.js`. Query strings (webpack `?dpl=…`) are dropped. */
export function normalizeAsset(raw: string): string {
  const p = raw.split("?")[0].replace(/\\/g, "/");
  if (p.startsWith("/_next/")) return p.slice("/_next/".length);
  if (p.startsWith(".next/")) return p.slice(".next/".length);
  if (p.startsWith("/")) return p.slice(1);
  return p;
}

const isJsFile = (raw: string): boolean => normalizeAsset(raw).endsWith(".js");

function readJsonFile(file: string, missingHint: string): unknown {
  if (!fs.existsSync(file)) throw new BundleGuardError(`${file} not found — ${missingHint}`);
  return JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
}

function readChunk(nextDir: string, file: string): Buffer {
  const abs = path.join(nextDir, file);
  if (!fs.existsSync(abs)) throw new BundleGuardError(`chunk file listed in a manifest is missing on disk: .next/${file}`);
  return fs.readFileSync(abs);
}

/** Parse the JS-wrapped `globalThis.__RSC_MANIFEST["<route>"] = { … }` asset. */
export function readClientReferenceManifest(nextDir: string): ClientReferenceManifest {
  const file = path.join(nextDir, MANIFEST_REL);
  if (!fs.existsSync(file)) {
    throw new BundleGuardError(
      `${file} not found — run \`npm run build\` first (Next 16 writes the per-route client reference manifest).`,
    );
  }
  const source = fs.readFileSync(file, "utf8");
  const marker = `globalThis.__RSC_MANIFEST["${ROUTE_KEY}"]`;
  const at = source.indexOf(marker);
  if (at < 0) {
    const keys = [...source.matchAll(/globalThis\.__RSC_MANIFEST\["([^"]+)"\]/g)].map((m) => m[1]);
    const candidates = keys.filter((k) => k.includes("design-studio"));
    throw new BundleGuardError(
      `manifest key "${ROUTE_KEY}" missing from ${MANIFEST_REL}. ` +
        (candidates.length > 0
          ? `Candidate design-studio keys: ${candidates.join(", ")}`
          : `Keys present: ${keys.length > 0 ? keys.join(", ") : "(none)"} — the route may have moved.`),
    );
  }
  const eq = source.indexOf("=", at + marker.length);
  if (eq < 0) throw new BundleGuardError(`${MANIFEST_REL}: could not find the assignment after "${ROUTE_KEY}".`);
  let body = source.slice(eq + 1).trim();
  if (body.endsWith(";")) body = body.slice(0, -1).trim();
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch (err) {
    throw new BundleGuardError(`${MANIFEST_REL} is not parseable JSON: ${(err as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new BundleGuardError(`${MANIFEST_REL} does not parse to a client reference manifest object.`);
  }
  return parsed as ClientReferenceManifest;
}

/** The page entry inside `entryJSFiles` (Turbopack keys carry a project prefix). */
function pageEntryKey(keys: string[]): string {
  const suffix = ROUTE_KEY.replace(/^\//, "");
  const key = keys.find((k) => k === suffix || k.endsWith(`/${suffix}`) || k.endsWith(suffix));
  if (!key) {
    throw new BundleGuardError(
      `entryJSFiles has no entry for ${ROUTE_KEY}. Keys present: ${keys.join(", ") || "(none)"}. ` +
        "The route may have moved, or the build used a bundler that does not emit entryJSFiles.",
    );
  }
  return key;
}

/** Shared App Router bootstrap JS from `.next/build-manifest.json`. */
export function readRootMainFiles(nextDir: string): string[] {
  const manifest = readJsonFile(
    path.join(nextDir, "build-manifest.json"),
    "run `npm run build` first (the guard measures the real Next build).",
  ) as { rootMainFiles?: unknown };
  const root = manifest.rootMainFiles;
  if (!Array.isArray(root) || root.length === 0) {
    throw new BundleGuardError(
      "build-manifest.json has no non-empty rootMainFiles array — the shared App Router chunks cannot be measured.",
    );
  }
  const files = root.filter((f): f is string => typeof f === "string" && isJsFile(f)).map(normalizeAsset);
  if (files.length === 0) throw new BundleGuardError("build-manifest.json rootMainFiles lists no .js chunks.");
  return files;
}

/** Eager JS of ROUTE_KEY: entryJSFiles[page] ∪ build-manifest rootMainFiles. */
export function readEagerChunks(nextDir: string): string[] {
  const manifest = readClientReferenceManifest(nextDir);
  if (!manifest.entryJSFiles) {
    throw new BundleGuardError(
      `${MANIFEST_REL} has no entryJSFiles — Next 16 only writes it for a Turbopack build. ` +
        "Run `npm run build` (the CI command, Turbopack) rather than `next build --webpack`.",
    );
  }
  const keys = Object.keys(manifest.entryJSFiles);
  if (keys.length === 0) throw new BundleGuardError(`${MANIFEST_REL} entryJSFiles is empty — nothing to measure.`);
  const entry = manifest.entryJSFiles[pageEntryKey(keys)];
  if (!Array.isArray(entry) || entry.length === 0) {
    throw new BundleGuardError(`entryJSFiles["${pageEntryKey(keys)}"] lists zero chunk files — nothing to measure.`);
  }
  const files = new Set<string>();
  for (const f of entry) if (typeof f === "string" && isJsFile(f)) files.add(normalizeAsset(f));
  for (const f of readRootMainFiles(nextDir)) files.add(f);
  const chunks = [...files];
  if (chunks.length === 0) {
    throw new BundleGuardError(`entryJSFiles["${pageEntryKey(keys)}"] and rootMainFiles contain no JS chunk files.`);
  }
  return chunks;
}

/** Lazy chunks reachable from `eager`, de-duplicated against it. */
export function collectLazyChunks(nextDir: string, eager: string[]): LazyChunks {
  const eagerSet = new Set(eager);
  const reachable = new Set(eager);
  const scanned = new Set<string>();
  const referencedBy: Record<string, string> = {};
  for (let changed = true; changed; ) {
    changed = false;
    for (const file of [...reachable]) {
      if (scanned.has(file) || !isJsFile(file)) continue;
      scanned.add(file);
      const text = readChunk(nextDir, file).toString("utf8");
      for (const m of text.matchAll(CHUNK_REF_RE)) {
        const ref = normalizeAsset(`static/chunks/${m[1]}`);
        if (reachable.has(ref)) continue;
        // A reference to a file that is not on disk means an incomplete build.
        readChunk(nextDir, ref);
        reachable.add(ref);
        referencedBy[ref] = file;
        changed = true;
      }
    }
  }
  const files = [...reachable].filter((f) => !eagerSet.has(f)).sort();
  if (files.length === 0) {
    throw new BundleGuardError(
      `zero lazy chunks reachable from ${ROUTE_KEY} — no Turbopack chunk references were found in the eager set. ` +
        "Rebuild with `npm run build` (Turbopack) rather than `next build --webpack`, or investigate before changing the guard.",
    );
  }
  return { files, referencedBy };
}

export function measureGzip(nextDir: string, files: string[]): ChunkSize[] {
  return files.map((file) => {
    const raw = readChunk(nextDir, file);
    return { file, raw: raw.length, gzip: gzipSync(raw).length };
  });
}

export function readBudget(budgetPath: string, eagerTotal: number, lazyTotal: number): BundleBudget {
  const suggest =
    `commit { "designStudioGzipBytes": ${eagerTotal + BUDGET_HEADROOM_BYTES}, ` +
    `"designStudioLazyGzipBytes": ${lazyTotal + BUDGET_HEADROOM_BYTES} } (measured + ${BUDGET_HEADROOM_BYTES} headroom).`;
  return readJsonFile(budgetPath, suggest) as BundleBudget;
}

/** One result per budget key; a missing/non-numeric key is a failure. */
export function evaluateBudgets(eagerTotal: number, lazyTotal: number, budget: BundleBudget): BudgetResult[] {
  const checks = [
    { key: "designStudioGzipBytes", label: "eager", total: eagerTotal },
    { key: "designStudioLazyGzipBytes", label: "lazy", total: lazyTotal },
  ] as const;
  return checks.map(({ key, label, total }): BudgetResult => {
    const limit = budget[key];
    if (typeof limit !== "number") {
      return { key, pass: false, message: `"${key}" missing or not a number in scripts/bundle-budget.json.` };
    }
    if (total > limit) {
      return {
        key,
        pass: false,
        message:
          `/design-studio ${label} client-chunk gzip total ${fmt(total)} B exceeds ${key} ${fmt(limit)} B ` +
          "(scripts/bundle-budget.json). Shrink the diff, or re-baseline deliberately: " +
          `\`npm run build && npm run guard:bundle\`, then commit the printed MEASURED ${label} total + ` +
          `${BUDGET_HEADROOM_BYTES} as ${key}.`,
      };
    }
    return { key, pass: true, message: `${key} ${fmt(limit)} B — within budget (headroom ${fmt(limit - total)} B).` };
  });
}

function printTable(label: string, rows: ChunkSize[]): number {
  for (const r of rows) console.log(`  ${r.file}  raw=${fmt(r.raw)} B  gzip=${fmt(r.gzip)} B`);
  const total = rows.reduce((sum, r) => sum + r.gzip, 0);
  console.log(`MEASURED ${label} total gzip: ${fmt(total)} B (${rows.length} chunks)`);
  return total;
}

function run(nextDir: string, budgetPath: string): boolean {
  const eager = readEagerChunks(nextDir);
  console.log(`Eager client chunks for ${ROUTE_KEY} (entryJSFiles[page] + build-manifest.json rootMainFiles):`);
  const eagerTotal = printTable("eager", measureGzip(nextDir, eager));
  const lazy = collectLazyChunks(nextDir, eager);
  console.log(`Lazy client chunks for ${ROUTE_KEY} (Turbopack chunk references reachable from the eager set):`);
  for (const file of lazy.files) console.log(`  ${file}  (referenced by ${lazy.referencedBy[file]})`);
  const lazyTotal = printTable("lazy", measureGzip(nextDir, lazy.files));
  const results = evaluateBudgets(eagerTotal, lazyTotal, readBudget(budgetPath, eagerTotal, lazyTotal));
  for (const r of results) (r.pass ? console.log : console.error)(`${r.pass ? "PASS" : "FAIL"}: ${r.message}`);
  return results.every((r) => r.pass);
}

function main(): void {
  try {
    process.exit(run(path.resolve(".next"), path.resolve("scripts", "bundle-budget.json")) ? 0 : 1);
  } catch (err) {
    if (!(err instanceof BundleGuardError)) throw err;
    console.error(`FAIL: ${err.message}`);
    process.exit(1);
  }
}

// Run only when invoked directly (donor discipline, cosmic-scaffold-guard.ts).
if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
) {
  main();
}
