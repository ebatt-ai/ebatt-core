/**
 * EBATT-527 — `selectBatteries` exactly as it stood at each programme stage (S0–S7), beside
 * the live one. A stage engine is its MATERIALISED files (the two engine files that changed
 * across the programme, §2.5, plus `queries.ts` and `schemas.ts`, whose SQL and payload shape are
 * part of the engine, #1194, EBATT-715 A1, `discharge-adequacy.ts`, which EBATT-956 Sprint 1
 * changed under every stage, and `selection-reasoning.ts`, which EBATT-956 Sprint 2 changed) `git show`n at the stage SHA, plus today's tree for
 * everything they import: exact, not approximate. That claim is re-proved on every load by
 * walking the copies' value-import closure and refusing (throwing) if any closure file
 * differs from the stage SHA — a replay must never mix two engines.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { selectBatteries } from "../../src/lib/batteries/selection-engine";

type LiveSelect = typeof selectBatteries;
/** Every stage's call shape. S0–S5 predate EBATT-BUGFIX-1531 and take a bare tenant id, so LIVE
 *  and the post-1531 stages (S6+) are adapted to it (below) rather than every caller being handed
 *  a BatteryVisibility. */
export type SelectFn = (
  db: Parameters<LiveSelect>[0],
  tenantId: string,
  input: Parameters<LiveSelect>[2],
  opts?: Parameters<LiveSelect>[3],
) => ReturnType<LiveSelect>;

export interface Stage {
  id: "S0" | "S1" | "S2" | "S3" | "S4" | "S5" | "S6" | "S7" | "LIVE";
  /** Full 40-hex SHA reachable from main (S0–S5 on first-parent main; S6 and S7 are EBATT-956
   *  branch commits that main reaches through each sprint's merge commit); null = the working tree. */
  sha: string | null;
  item: string;
  label: string;
  /** EBATT-BUGFIX-1531: this engine takes a BatteryVisibility, not a bare tenant id. */
  takesVisibility?: boolean;
}

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const ENGINE_DIR = "src/lib/batteries";

/** §2.5's table, verbatim. Order is load-bearing: consecutive pairs are the attribution steps. */
export const STAGES: readonly Stage[] = [
  { id: "S0", sha: "c793d89fe2fe9421cec0de45302e2d562d5287fc", item: "pre-programme (#973)", label: "baseline" },
  { id: "S1", sha: "e4f08404513ab337c49dd03ac26d89b909b39e46", item: "P01 EBATT-500 window (#977)", label: "window" },
  { id: "S2", sha: "0ceea74d821de877226072d202cf94550d4c1d46", item: "P02 EBATT-509 exclusions (#999)", label: "exclusions" },
  { id: "S3", sha: "fe56aa35a95f0f019fdab520df237d6fb27d1299", item: "P03 EBATT-515 Wh/kg (#1021)", label: "Wh/kg" },
  { id: "S4", sha: "b711f3598b26928a173b44068d21603564682227", item: "P04 EBATT-522 design life out (#1041)", label: "design life out" },
  { id: "S5", sha: "1dac9f2e9ac24e948a61468a08fde5171fbd6a14", item: "P05 EBATT-524 fields retired (#1052)", label: "fields retired" },
  // EBATT-956 Sprint 1 is a verbatim move (no behaviour change), so S5 → S6 must be zero movement.
  // EBATT-960 Sprint 1 re-baselined S6 from 6e54d209 to f8f009c76: its four-line additive change to
  // src/lib/api/tenant.ts (rowToTenantConfig reads two brand columns) is in every post-1531 engine's
  // closure via queries.ts → visibility.ts, and the batteries engine files are byte-identical at
  // both SHAs, so the reference engine is the same and the replay stays exact with zero movement.
  { id: "S6", sha: "f8f009c763705132b0159214cb5e9df321cad7a4", item: "W2 EBATT-956 recommendation gates", label: "recommendation gates", takesVisibility: true },
  // EBATT-956 Sprint 2 is the two-check change; S6 → S7 carries this spec's verdict movement.
  // EBATT-960 Sprint 1 re-baselined S7 from 33fe0138 to ebabcfe3 (the merge of main that carries
  // both EBATT-956 Sprint 2 and the additive tenant.ts change). The batteries engine files are
  // byte-identical at both SHAs, so S7's verdict movement is unchanged.
  { id: "S7", sha: "ebabcfe39bf9d1de16ed074209ac9b0124b72648", item: "W2 EBATT-956 recommendation gates", label: "recommendation gates", takesVisibility: true },
  { id: "LIVE", sha: null, item: "working tree", label: "live" },
];

/** The files a stage engine takes from its own SHA; everything else comes from the tree. */
export const MATERIALISED = [
  "selection-engine",
  "selection-schemas",
  "queries", // a stage's data-access SQL is part of the engine it replays (#1194)
  // EBATT-715 amendment A1: `selection-schemas.ts` value-imports `./schemas`, and the payload
  // shape is part of the engine. Materialising it keeps the stage copy at its own SHA, so the
  // closure does not pick up the live file and refuse the replay.
  "schemas",
  // EBATT-956 Sprint 1 moved `formatDischargeVerdict`/`generateReasoning` into
  // `selection-reasoning.ts` and left a compatibility re-export in `discharge-adequacy.ts`. Every
  // stage engine value-imports `./discharge-adequacy`, whose live copy now pulls the new module
  // (and `capacity-basis`) into the closure — the replay would mix two engines. Materialising it
  // keeps each stage's own copy at its SHA (identical from S0 to S5), exactly as EBATT-715 A1 did
  // for `schemas`, so the historical stages stay materialisable and the drift guard still refuses
  // a genuinely mixed engine.
  "discharge-adequacy",
  // EBATT-956 Sprint 2 edits `selection-reasoning.ts`, which S6's engine already value-imports and
  // S6's `discharge-adequacy.ts` re-exports. Materialise it too, so each stage uses its own copy at
  // its own SHA; S0–S5 predate the module, and `loadStageEngine` skips the files a stage SHA lacks.
  "selection-reasoning",
] as const;

/** One regex for both rewrite and scan, so they cannot disagree. Line-anchored so prose in a
 *  comment ("… from ./x") never matches; the clause excludes `;` and quotes so an `export const`
 *  cannot run on into a later statement. Groups: 1 clause, 3 specifier | 5 bare-import spec. */
const IMPORT_RE = /^[ \t]*(?:import|export)\b([^;'"]*?)\bfrom[ \t]*(["'])([^"']+)\2|^[ \t]*import[ \t]*(["'])([^"']+)\4/gm;

const isMaterialisedSpec = (spec: string): boolean => MATERIALISED.some((n) => spec === `./${n}`);

/** A relative or `@/` specifier -> absolute repo `.ts` path (throws if absent); bare -> null. */
function repoPathOf(spec: string, fromDir: string, repoRoot: string): string | null {
  let path: string;
  if (spec.startsWith("@/")) path = join(repoRoot, "src", spec.slice(2)) + ".ts";
  else if (spec.startsWith("./") || spec.startsWith("../")) path = resolve(fromDir, spec) + ".ts";
  else return null;
  if (!existsSync(path)) throw new Error(`stage import "${spec}" resolves to ${path}, which does not exist`);
  return path;
}

/** One specifier in a stage file -> what the temp copy must import to resolve identically.
 *  A MATERIALISED specifier (`./selection-schemas`, `./queries`, `./schemas`, `./discharge-adequacy`,
 *  `./selection-reasoning`) stays relative (its
 *  stage copy sits beside it); any other relative or `@/` specifier -> file:// URL of the repo `.ts`
 *  file; a bare package -> `resolveBare`. */
export function resolveStageSpecifier(
  spec: string,
  fromDir: string,
  repoRoot: string,
  resolveBare: (spec: string) => string,
): string {
  if (isMaterialisedSpec(spec)) return spec;
  const path = repoPathOf(spec, fromDir, repoRoot);
  return path === null ? resolveBare(spec) : pathToFileURL(path).href;
}

export function rewriteStageImports(
  source: string,
  repoRoot: string,
  resolveBare: (spec: string) => string,
): string {
  const fromDir = join(repoRoot, ENGINE_DIR);
  return source.replace(IMPORT_RE, (match: string, ...groups: (string | undefined)[]) => {
    const spec = (groups[2] ?? groups[4]) as string;
    const quote = (groups[1] ?? groups[3]) as string;
    const head = match.slice(0, match.length - spec.length - 1);
    return `${head}${resolveStageSpecifier(spec, fromDir, repoRoot, resolveBare)}${quote}`;
  });
}

/** Specifiers of VALUE imports only — `import type` statements are erased at runtime. */
export function valueImportSpecifiers(source: string): string[] {
  return [...source.matchAll(IMPORT_RE)]
    .filter((m) => m[1] === undefined || !/^\s*type\b/.test(m[1]))
    .map((m) => (m[3] ?? m[5]) as string);
}

/** Repo-relative paths the stage executes besides MATERIALISED, transitively. MATERIALISED
 *  specifiers are skipped only when the importer is a stage source: a TREE file importing
 *  one would load the live copy, so it enters the closure and the drift check refuses it. */
export function stageClosure(repoRoot: string, stageSources: readonly string[]): string[] {
  const seen = new Set<string>();
  const queue = stageSources.map((source) => ({ source, fromDir: join(repoRoot, ENGINE_DIR), stage: true }));
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    for (const spec of valueImportSpecifiers(item.source)) {
      if (item.stage && isMaterialisedSpec(spec)) continue;
      const path = repoPathOf(spec, item.fromDir, repoRoot);
      if (path === null || seen.has(path)) continue;
      seen.add(path);
      queue.push({ source: readFileSync(path, "utf8"), fromDir: dirname(path), stage: false });
    }
  }
  return [...seen].map((p) => relative(repoRoot, p).split(sep).join("/")).sort();
}

function git(repoRoot: string, ...args: string[]): string {
  return execFileSync("git", ["-C", repoRoot, ...args], { encoding: "utf8" });
}

/** `git diff --quiet <sha> -- <path>` compares the commit with the WORKING TREE. Exit 1 (differs)
 *  and 128 (error) both mean "not provably unchanged" -> the caller refuses. */
function unchangedSince(repoRoot: string, sha: string, path: string): boolean {
  return spawnSync("git", ["-C", repoRoot, "diff", "--quiet", sha, "--", path], { stdio: "ignore" }).status === 0;
}

/** Load a stage's selectBatteries. LIVE imports the tree. Otherwise: `git show` every
 *  MATERIALISED file that exists at `sha` (S0–S5 predate `selection-reasoning.ts`); refuse
 *  (throw, naming the paths) if any stageClosure file differs between `sha` and the working
 *  tree; write the rewritten copies to a fresh os.tmpdir() directory; dynamic-import the engine
 *  copy. */
export async function loadStageEngine(stage: Stage, repoRoot = REPO_ROOT): Promise<SelectFn> {
  // `tenant_only` is exactly the pre-1531 read (`b.tenant_id = ?`, `[tenantId]`), and for
  // "ebatt" every scope is that same SQL, so a post-1531 engine still replays like-for-like
  // with S0–S5.
  const fromVisibility = (select: LiveSelect): SelectFn =>
    (db, tenantId, input, opts) => select(db, { tenantId, scope: "tenant_only" }, input, opts);
  if (stage.sha === null) {
    const live = (await import("../../src/lib/batteries/selection-engine")).selectBatteries;
    return fromVisibility(live);
  }
  const sha = stage.sha;
  // A materialised file that did not exist at the stage SHA has no stage copy to take (and no
  // stage source imports it). Writing one anyway would inject a LIVE module into the replay,
  // which is exactly the mixed engine the drift guard refuses.
  const present = MATERIALISED.filter(
    (name) =>
      spawnSync("git", ["-C", repoRoot, "cat-file", "-e", `${sha}:${ENGINE_DIR}/${name}.ts`], {
        stdio: "ignore",
      }).status === 0,
  );
  const sources = present.map((name) => git(repoRoot, "show", `${sha}:${ENGINE_DIR}/${name}.ts`));
  const drifted = stageClosure(repoRoot, sources).filter((path) => !unchangedSince(repoRoot, sha, path));
  if (drifted.length > 0) {
    throw new Error(
      `stage ${stage.id} (${sha}): its import closure changed since the stage — ` +
      `${drifted.join(", ")}. A replay would mix two engines; refusing.`);
  }
  const dir = mkdtempSync(join(tmpdir(), `ebatt-527-${stage.id}-`));
  // os.tmpdir() has no package.json above it: without this tsx would treat the copies as CJS.
  writeFileSync(join(dir, "package.json"), '{"type":"module"}\n');
  const resolveBare = (spec: string): string => import.meta.resolve(spec);
  present.forEach((name, i) =>
    writeFileSync(join(dir, `${name}.ts`), rewriteStageImports(sources[i], repoRoot, resolveBare)));
  const mod: { selectBatteries?: unknown } = await import(pathToFileURL(join(dir, "selection-engine.ts")).href);
  if (typeof mod.selectBatteries !== "function") throw new Error(`stage ${stage.id}: no selectBatteries export`);
  return stage.takesVisibility ? fromVisibility(mod.selectBatteries as LiveSelect) : mod.selectBatteries as SelectFn;
}

/** Smoke: load and execute every stage once (empty replay D1, 110 V VRLA). S0 should consider
 *  [2] and S1…LIVE [2, 3.2, 6, 12] (§2.4); a copy that silently loaded live schemas would not. */
async function smoke(): Promise<void> {
  const { createCatalogueD1 } = await import("./catalogue-d1");
  const input = { requiredCapacityAh: 200, systemVoltage: 110, chemistry: "VRLA", dischargeTimeMinutes: 240, maxResults: 5 } as const;
  for (const stage of STAGES) {
    const select = await loadStageEngine(stage);
    const result = await select(createCatalogueD1({ batteries: [], rates: [] }), "ebatt", input);
    const volts = result.metadata.voltageConfigurationsConsidered.join(", ");
    process.stdout.write(`loaded ${stage.id} ${stage.sha?.slice(0, 7) ?? "tree"} 110V VRLA considers [${volts}]\n`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  smoke().catch((err: unknown) => {
    process.stderr.write(`stage-engines smoke FAILED: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
