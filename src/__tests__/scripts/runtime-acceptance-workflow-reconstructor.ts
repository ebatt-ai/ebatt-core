/**
 * EBATT parallelism P2 (ops/p2-ra-manifest, 2026-09-24): e2e-runtime-acceptance.yml
 * moved every §8.A per-leg step out of its own YAML into one file per leg
 * under .github/ra-legs/, run in sorted order by scripts/ra-run-legs.sh from
 * a single "§8.A runtime legs (manifest: .github/ra-legs/)" step. A large
 * family of pre-existing "gate wiring" guard tests parse the workflow's raw
 * text for a step's name / `if:` / `timeout-minutes:` / `run:` line and its
 * position relative to sibling steps (ordering assertions between two
 * probes, or a probe and a setup step, are common).
 *
 * Rather than rewrite each guard's bespoke text-scanning logic to know about
 * .github/ra-legs/, this reconstructs an EQUIVALENT workflow text: every leg
 * file, in manifest (sorted-filename) order, reinserted as its own
 * `      - name: … / run: |` step at the exact position the single
 * manifest-runner step now occupies. A guard doing line-offset or
 * regex-on-raw-text assertions against this text sees the same shape it
 * always did, because every non-moved step (setup, teardown) is untouched
 * and every moved step's name/env/run content is reproduced verbatim from
 * its leg file (scripts/ra-run-legs.sh runs that exact content).
 *
 * This is a TEST FIXTURE, not something CI runs, and it is not fully
 * faithful to the live semantics — two things are reconstructed rather than
 * read off the leg file, because the leg-file format (by design; see the PR
 * that introduced this file) does not carry them:
 *
 *   - `if: always()` is reinserted for every leg EXCEPT the fixed list in
 *     NO_IF_LEG_FILES below (the three legs that never carried it — the
 *     runner's continue-after-failure subsumes the other 91's `if:`, and for
 *     these 3 it is an intentional, documented behaviour change, not a text
 *     fact this fixture can rediscover from the leg file alone).
 *   - a leg's `export KEY=value` line becomes a synthetic YAML `env:` entry
 *     (`KEY: value`), the reverse of how scripts/lib/seed-step-block.sh's own
 *     leg fallback treats env. Only one leg (the EBATT-340 seed) carries any.
 */
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(__dirname, "../../..");
const WORKFLOW_PATH = path.join(
  REPO_ROOT,
  ".github/workflows/e2e-runtime-acceptance.yml",
);
const LEGS_DIR = path.join(REPO_ROOT, ".github/ra-legs");

const MANIFEST_STEP_NAME =
  /^ {6}- name: .*§8\.A runtime legs \(manifest: \.github\/ra-legs\/\)/;

/** The three legs that never carried `if: always()` before the move (see
 * module doc above) — preview-origin-posture, expert-authz-origin
 * discriminator, and the bare "runtime gate" step. */
const NO_IF_LEG_FILES = new Set([
  "0010-preview-origin-posture-browser-free-deterministic-ebatt-366.sh",
  "0020-expert-authz-origin-discriminator-ebatt-355.sh",
  "0030-runtime-gate-browser-free-deterministic.sh",
]);

function parseLeg(fname: string): {
  name: string;
  timeout: string | undefined;
  envPairs: [string, string][];
  scriptLines: string[];
} {
  const text = fs.readFileSync(path.join(LEGS_DIR, fname), "utf-8");
  const lines = text.split("\n");
  const name = lines[0].replace(/^#\s?/, "");
  const timeoutLine = lines.find((l) => l.startsWith("# timeout-minutes:"));
  const timeout = timeoutLine
    ? timeoutLine.replace("# timeout-minutes:", "").trim()
    : undefined;

  let started = false;
  const envPairs: [string, string][] = [];
  const scriptLines: string[] = [];
  for (const line of lines.slice(1)) {
    if (started) {
      scriptLines.push(line);
      continue;
    }
    const exportMatch = line.match(/^export ([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (exportMatch) {
      envPairs.push([exportMatch[1], exportMatch[2]]);
      continue;
    }
    if (/^#/.test(line) || /^\s*$/.test(line)) continue;
    started = true;
    scriptLines.push(line);
  }
  // Drop a single trailing blank line the generator always appends.
  while (scriptLines.length && scriptLines[scriptLines.length - 1] === "") {
    scriptLines.pop();
  }
  return { name, timeout, envPairs, scriptLines };
}

function legFiles(): string[] {
  return fs
    .readdirSync(LEGS_DIR)
    .filter((f) => f.endsWith(".sh"))
    .sort();
}

function legStepBlock(fname: string): string[] {
  const { name, timeout, envPairs, scriptLines } = parseLeg(fname);
  const block: string[] = [`      - name: ${name}`];
  if (!NO_IF_LEG_FILES.has(fname)) block.push("        if: always()");
  if (timeout) block.push(`        timeout-minutes: ${timeout}`);
  if (envPairs.length) {
    block.push("        env:");
    for (const [k, v] of envPairs) block.push(`          ${k}: ${v}`);
  }
  block.push("        run: |");
  for (const line of scriptLines) {
    block.push(line.length ? `          ${line}` : "");
  }
  return block;
}

/**
 * Returns the reconstructed workflow text (see module doc). Cached per
 * process — the underlying files do not change mid-test-run.
 */
let cached: string | undefined;
export function reconstructedRuntimeAcceptanceWorkflow(): string {
  if (cached !== undefined) return cached;

  const raw = fs.readFileSync(WORKFLOW_PATH, "utf-8");
  const lines = raw.split("\n");
  const manifestAt = lines.findIndex((l) => MANIFEST_STEP_NAME.test(l));
  if (manifestAt === -1) {
    // Nothing to expand -- either the manifest step was renamed/removed, or
    // legs moved back inline. Return the raw text so callers' own
    // assertions fail loudly with a meaningful message, rather than this
    // helper masking the change.
    cached = raw;
    return cached;
  }

  let end = manifestAt + 1;
  while (
    end < lines.length &&
    !/^ {6}- name:/.test(lines[end]) &&
    !/^ {6}- uses:/.test(lines[end]) &&
    !/^[^\s]/.test(lines[end])
  ) {
    end += 1;
  }

  const legBlocks = legFiles().map((f) => legStepBlock(f).join("\n"));

  const before = lines.slice(0, manifestAt);
  const after = lines.slice(end);
  cached = [...before, ...legBlocks, "", ...after].join("\n");
  return cached;
}
