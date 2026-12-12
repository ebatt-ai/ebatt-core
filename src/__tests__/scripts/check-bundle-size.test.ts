import { describe, it, expect, afterEach } from "vitest";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  BundleGuardError,
  ROUTE_KEY,
  collectLazyChunks,
  evaluateBudgets,
  measureGzip,
  normalizeAsset,
  readBudget,
  readClientReferenceManifest,
  readEagerChunks,
  readRootMainFiles,
  type BundleBudget,
} from "../../../scripts/check-bundle-size";

// EBATT-639: the guard now reads the manifests Next 16.4.5 emits —
// page_client-reference-manifest.js (entryJSFiles) + build-manifest.json
// (rootMainFiles) for eager, and Turbopack chunk references for lazy. Each
// case builds a fixture `.next` tree in a temp dir and drives the exported
// helpers main() uses — no process is spawned.

const ENTRY_KEY = "[project]/src/app/design-studio/page";
const RUNTIME = "static/chunks/turbopack-aa.js";
const ROOT_MAIN = "static/chunks/main-app-bb.js";
const PAGE = "static/chunks/page-cc.js";
const LOADER = "static/chunks/loader-dd.js";
const LAZY_A = "static/chunks/100.ee.js";
const LAZY_B = "static/chunks/200.ff.js";
const NESTED = "static/chunks/300.gg.js";
const UNREF = "static/chunks/999.hh.js";
const LOADER_BODY = 's.v(t=>Promise.all(["static/chunks/100.ee.js","static/chunks/200.ff.js"]).map(t=>t.l(t)));';

const tmpDirs: string[] = [];

/** Deterministic, effectively incompressible ASCII payload (hash chain → base64). */
function incompressible(bytes: number, seed: string): string {
  const parts: Buffer[] = [];
  let digest = crypto.createHash("sha256").update(seed).digest();
  for (let size = 0; size < bytes; size += digest.length) {
    parts.push(digest);
    digest = crypto.createHash("sha256").update(digest).digest();
  }
  return Buffer.concat(parts).toString("base64").slice(0, bytes);
}

interface Fixture {
  files?: Record<string, string>;
  entry?: string[];
  entryKey?: string;
  routeKey?: string;
  rootMainFiles?: string[];
  omitManifest?: boolean;
  omitRoot?: boolean;
  manifest?: Record<string, unknown>;
  rawManifest?: string;
}

function makeNextDir({
  files = {},
  entry = [PAGE, LOADER],
  entryKey = ENTRY_KEY,
  routeKey = ROUTE_KEY,
  rootMainFiles = [RUNTIME, ROOT_MAIN],
  omitManifest = false,
  omitRoot = false,
  manifest,
  rawManifest,
}: Fixture = {}): string {
  const nextDir = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-guard-"));
  tmpDirs.push(nextDir);
  const all: Record<string, string> = {
    [RUNTIME]: "/*runtime*/",
    [ROOT_MAIN]: "/*main-app*/",
    [PAGE]: "/*page*/",
    [LOADER]: LOADER_BODY,
    [LAZY_A]: "/*lazy-a*/",
    [LAZY_B]: "/*lazy-b*/",
    [NESTED]: "/*nested*/",
    [UNREF]: "/*never referenced*/",
    ...files,
  };
  for (const [rel, content] of Object.entries(all)) {
    fs.mkdirSync(path.dirname(path.join(nextDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(nextDir, rel), content);
  }
  if (!omitRoot) {
    fs.writeFileSync(path.join(nextDir, "build-manifest.json"), JSON.stringify({ rootMainFiles }));
  }
  if (!omitManifest) {
    const dir = path.join(nextDir, "server", "app", "design-studio");
    fs.mkdirSync(dir, { recursive: true });
    const body = manifest ?? { entryJSFiles: { [entryKey]: entry } };
    fs.writeFileSync(
      path.join(dir, "page_client-reference-manifest.js"),
      rawManifest ??
        `globalThis.__RSC_MANIFEST = globalThis.__RSC_MANIFEST || {};\n` +
          `globalThis.__RSC_MANIFEST["${routeKey}"] = ${JSON.stringify(body)};\n`,
    );
  }
  return nextDir;
}

function totals(nextDir: string): { eager: number; lazy: number; lazyFiles: string[]; eagerFiles: string[] } {
  const eagerFiles = readEagerChunks(nextDir);
  const lazy = collectLazyChunks(nextDir, eagerFiles);
  const sum = (files: string[]): number => measureGzip(nextDir, files).reduce((s, r) => s + r.gzip, 0);
  return { eager: sum(eagerFiles), lazy: sum(lazy.files), lazyFiles: lazy.files, eagerFiles };
}

const failures = (eager: number, lazy: number, budget: BundleBudget): string[] =>
  evaluateBudgets(eager, lazy, budget)
    .filter((r) => !r.pass)
    .map((r) => r.message);

afterEach(() => {
  while (tmpDirs.length) {
    const dir = tmpDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("check-bundle-size guard (EBATT-639 Next 16 port)", () => {
  it("should read eager chunks from entryJSFiles[page] plus rootMainFiles, normalised and de-duplicated", () => {
    const nextDir = makeNextDir({ entry: [PAGE, LOADER, ROOT_MAIN, `/_next/${PAGE}?dpl=abc`] });
    expect(readEagerChunks(nextDir).sort()).toEqual([RUNTIME, ROOT_MAIN, PAGE, LOADER].sort());
    expect(normalizeAsset(`/_next/static/chunks/x.js?dpl=1`)).toBe("static/chunks/x.js");
    expect(readRootMainFiles(nextDir)).toEqual([RUNTIME, ROOT_MAIN]);
  });

  it("should parse both the compact webpack-style and spaced Turbopack wrappers", () => {
    const compact =
      'globalThis.__RSC_MANIFEST=(globalThis.__RSC_MANIFEST||{});' +
      `globalThis.__RSC_MANIFEST["${ROUTE_KEY}"]={"entryJSFiles":{"${ENTRY_KEY}":["${PAGE}"]}};`;
    const nextDir = makeNextDir({ rawManifest: compact });
    expect(readClientReferenceManifest(nextDir).entryJSFiles?.[ENTRY_KEY]).toEqual([PAGE]);
  });

  it("should fail when the client reference manifest is missing", () => {
    expect(() => readEagerChunks(makeNextDir({ omitManifest: true }))).toThrow(BundleGuardError);
    expect(() => readEagerChunks(makeNextDir({ omitManifest: true }))).toThrow(/not found — run `npm run build`/);
  });

  it("should fail naming candidate design-studio keys when the route key is missing", () => {
    expect(() => readEagerChunks(makeNextDir({ routeKey: "/design-studio-old/page" }))).toThrow(
      /Candidate design-studio keys: \/design-studio-old\/page/,
    );
    expect(() => readEagerChunks(makeNextDir({ routeKey: "/about/page" }))).toThrow(
      /Keys present: \/about\/page/,
    );
    expect(() => readEagerChunks(makeNextDir({ entry: [] }))).toThrow(/lists zero chunk files/);
  });

  it("should fail when entryJSFiles is absent (a webpack build)", () => {
    const nextDir = makeNextDir({ manifest: { clientModules: {} } });
    expect(() => readEagerChunks(nextDir)).toThrow(/no entryJSFiles/);
    expect(() => readEagerChunks(nextDir)).toThrow(/Turbopack/);
  });

  it("should fail when the page entry is missing from entryJSFiles", () => {
    const nextDir = makeNextDir({ manifest: { entryJSFiles: { "[project]/src/app/layout": [PAGE] } } });
    expect(() => readEagerChunks(nextDir)).toThrow(/no entry for \/design-studio\/page/);
  });

  it("should fail when rootMainFiles is missing or empty, not silently under-measure", () => {
    expect(() => readEagerChunks(makeNextDir({ omitRoot: true }))).toThrow(/build-manifest\.json not found/);
    expect(() => readEagerChunks(makeNextDir({ rootMainFiles: [] }))).toThrow(/no non-empty rootMainFiles/);
    expect(() => readEagerChunks(makeNextDir({ rootMainFiles: ["static/chunks/x.css"] }))).toThrow(
      /rootMainFiles lists no \.js chunks/,
    );
  });

  it("should collect lazy chunks referenced by a reachable loader and exclude eager files", () => {
    const nextDir = makeNextDir({ files: { [LOADER]: `${LOADER_BODY}["static/chunks/page-cc.js"]` } });
    const lazy = collectLazyChunks(nextDir, readEagerChunks(nextDir));
    expect(lazy.files).toEqual([LAZY_B, LAZY_A].sort());
    expect(lazy.files).not.toContain(PAGE);
    expect(lazy.files).not.toContain(UNREF);
    expect(lazy.referencedBy[LAZY_A]).toBe(LOADER);
  });

  it("should follow nested lazy references through the fixpoint", () => {
    const nextDir = makeNextDir({
      files: {
        [LAZY_A]: "await r.l('static/chunks/300.gg.js');",
        [NESTED]: "/*nested*/",
      },
    });
    expect(collectLazyChunks(nextDir, readEagerChunks(nextDir)).files).toContain(NESTED);
  });

  it("should fail when no lazy chunk is reachable (stale loader pattern)", () => {
    const nextDir = makeNextDir({ files: { [LOADER]: "/*no chunk references*/" } });
    expect(() => collectLazyChunks(nextDir, readEagerChunks(nextDir))).toThrow(/zero lazy chunks reachable/);
  });

  it("should fail when a referenced lazy chunk is missing on disk", () => {
    const nextDir = makeNextDir({
      files: { [LOADER]: 'Promise.all(["static/chunks/missing.zz.js"].map(t=>t.l(t)))' },
    });
    expect(() => collectLazyChunks(nextDir, readEagerChunks(nextDir))).toThrow(
      /missing on disk: \.next\/static\/chunks\/missing\.zz\.js/,
    );
  });

  it("should pass when eager and lazy totals are both under budget", () => {
    const t = totals(makeNextDir());
    expect(t.lazyFiles.sort()).toEqual([LAZY_B, LAZY_A].sort());
    expect(t.lazy).toBeGreaterThan(0);
    const budget = { designStudioGzipBytes: t.eager + 1_000, designStudioLazyGzipBytes: t.lazy + 1_000 };
    expect(failures(t.eager, t.lazy, budget)).toEqual([]);
  });

  it("should fail naming the lazy budget when a 60 KB lazy chunk is added", () => {
    const base = totals(makeNextDir());
    const budget = { designStudioGzipBytes: base.eager + 51_200, designStudioLazyGzipBytes: base.lazy + 51_200 };
    const heavy = "static/chunks/4495.ff.js";
    const t = totals(
      makeNextDir({
        files: {
          [LOADER]: `${LOADER_BODY}await s.l("static/chunks/4495.ff.js").then(()=>s(94495));`,
          [heavy]: incompressible(82_000, "heavy"),
        },
      }),
    );
    expect(t.lazy - base.lazy).toBeGreaterThan(60_000);
    const msgs = failures(t.eager, t.lazy, budget);
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("designStudioLazyGzipBytes");
    expect(msgs[0]).not.toContain("designStudioGzipBytes");
  });

  it("should fail naming the eager budget when the eager total is over budget", () => {
    const t = totals(makeNextDir());
    const msgs = failures(t.eager, t.lazy, {
      designStudioGzipBytes: t.eager - 1,
      designStudioLazyGzipBytes: t.lazy,
    });
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toContain("eager client-chunk gzip total");
    expect(msgs[0]).toContain("designStudioGzipBytes");
  });

  it("should report both budgets separately when both are over", () => {
    const msgs = failures(10, 10, { designStudioGzipBytes: 9, designStudioLazyGzipBytes: 9 });
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toContain("designStudioGzipBytes");
    expect(msgs[1]).toContain("designStudioLazyGzipBytes");
  });

  it("should fail when a budget key is missing or not a number", () => {
    expect(failures(1, 1, { designStudioGzipBytes: 10 })).toEqual([
      '"designStudioLazyGzipBytes" missing or not a number in scripts/bundle-budget.json.',
    ]);
    expect(failures(1, 1, { designStudioGzipBytes: "10", designStudioLazyGzipBytes: 10 })).toEqual([
      '"designStudioGzipBytes" missing or not a number in scripts/bundle-budget.json.',
    ]);
  });

  it("should fail on a missing budget file, suggesting the measured + headroom values", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "bundle-guard-"));
    tmpDirs.push(empty);
    expect(() => readBudget(path.join(empty, "bundle-budget.json"), 100, 50)).toThrow(
      /"designStudioGzipBytes": 51300, "designStudioLazyGzipBytes": 51250/,
    );
  });

  it("should fail on a chunk file listed in the eager entry but missing on disk", () => {
    const nextDir = makeNextDir({ entry: [PAGE, "static/chunks/gone.js"] });
    expect(() => measureGzip(nextDir, readEagerChunks(nextDir))).toThrow(/missing on disk/);
  });
});
