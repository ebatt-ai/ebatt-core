/**
 * EBATT-369 Sprint 2 (P09) guard: the skip budget cannot silently drift from the
 * specs it describes, and the classifier's reducers stay importable without I/O.
 *
 * The budget pre-declares 20 expected skips so the Sprint-3 gate can fail on the
 * 21st. That only works if every entry still corresponds to a real guard on a
 * real test, and if no env-gated entry is gated on a variable the shared seed
 * actually exports — such an entry would pre-bless a skip that should have
 * EXECUTED. EBATT-BUGFIX-2358 adds an owner-gated source-constant class
 * (`guardConstant`, `guardVars: []`), checked by its own iff test at the end of
 * this file: the entry exists only while the constant has its skipping value.
 *
 * Static-source only: `readFileSync` + regex, resolved from `process.cwd()`, no
 * network and no `tsx` shell-out — the sibling convention
 * (`runtime-results-visibility-guard.test.ts:15-17`). Every assertion matches on
 * CONTENT, never line number.
 *
 * NOT here, deliberately: `npx tsx scripts/rebaseline-runtime-matrix.ts
 * --selftest` (SPEC §5 Sprint 2 case 5). That is a PROCESS assertion — it is
 * §8.A.2, run as a command by the builder and the tester. Spawning `tsx` from
 * vitest would make a unit test depend on a package install.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { INTERVIEW_AI_MODE_RELEASED } from "@/lib/interviews/ai/chat-access";
import { SKIP_BUDGET } from "../../../scripts/green-board-skip-budget";

const SEED = join(process.cwd(), "scripts/seed-runtime-acceptance-e2e.ts");
const MATRIX = join(process.cwd(), "scripts/rebaseline-runtime-matrix.ts");

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than silently passing on a renamed/removed file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/**
 * The six variables the shared seed really exports, read out of the emitting
 * call so budget and seed cannot drift.
 *
 * ANCHORED on `console.log(\`export …` on purpose. A naive /E2E_[A-Z0-9_]+/g
 * scan of the same file yields TEN names, because `:434-437` is a comment naming
 * E2E_RFQ_ID / E2E_MFR_SESSION / E2E_ORPHAN_RFQ_ID to say they must NOT be
 * exported, and `:6`/`:8` mention E2E_PREVIEW_BASE_URL / E2E_SESSION_COOKIE in
 * prose. Using the naive form inverts this whole invariant and fails the seven
 * legitimate ebatt-333/334 entries.
 */
const SEED_EXPORT_RE = /console\.log\(`export (E2E_[A-Z0-9_]+)=/g;

const seedSrc = readFileOrFail(SEED, "seed-runtime-acceptance-e2e.ts");
const matrixSrc = readFileOrFail(MATRIX, "rebaseline-runtime-matrix.ts");

const seedExported = new Set(
  [...seedSrc.matchAll(SEED_EXPORT_RE)].map((m) => m[1]),
);

/** EBATT-BUGFIX-2358: the env-gated entries the seed-export invariant applies to. */
const ENV_GATED = SKIP_BUDGET.filter((e) => e.guardConstant === undefined);

/**
 * The (specFile, testTag) join key. A JSON tuple rather than a delimiter-joined
 * string: `testTag` may itself contain a space (registry rows 17/26 are
 * `[§8.A #3]`), so any printable delimiter needs an argument about why it cannot
 * collide. JSON needs none.
 */
function pairKey(entry: { specFile: string; testTag: string }): string {
  return JSON.stringify([entry.specFile, entry.testTag]);
}

/** The nine symbols Sprint 2 made importable (SPEC §4.1), and their export form. */
const EXPORTED_SYMBOLS: readonly [string, string][] = [
  ["RuntimeStatus", "export type RuntimeStatus ="],
  ["Signature", "export type Signature ="],
  ["MatrixRow", "export interface MatrixRow {"],
  ["PwSpec", "export interface PwSpec {"],
  ["PwSuite", "export interface PwSuite {"],
  ["PwReport", "export interface PwReport {"],
  ["FlatSpec", "export interface FlatSpec {"],
  ["flattenSpecs", "export function flattenSpecs("],
  ["buildMatrix", "export function buildMatrix("],
];

describe("EBATT-369 skip budget", () => {
  it("declares exactly the 20 budgeted skips, with no duplicate (specFile, testTag) pair", () => {
    expect(SKIP_BUDGET).toHaveLength(20);

    const keys = SKIP_BUDGET.map(pairKey);
    expect(new Set(keys).size, `duplicate (specFile, testTag): ${keys}`).toBe(
      SKIP_BUDGET.length,
    );
  });

  it("gates every entry on an E2E_ var the shared seed does NOT export", () => {
    // Anti-vacuity: if the seed's export idiom changes, the regex returns [] and
    // the "not seed-exported" half of this test becomes trivially true.
    expect(
      seedExported.size,
      `SEED_EXPORT_RE extracted ${seedExported.size} names, expected 6 — the seed's ` +
        `export idiom changed, so this invariant is no longer meaningful. Fix the ` +
        `regex, do not delete the assertion.`,
    ).toBe(6);

    // Anti-vacuity: the owner-gated class is excluded from this loop, so pin that
    // all 20 env-gated entries are still checked by it.
    expect(
      ENV_GATED,
      "the 20 env-gated entries must all still be checked by this invariant",
    ).toHaveLength(20);

    for (const entry of ENV_GATED) {
      expect(
        entry.guardVars.length,
        `${pairKey(entry)} declares no guard var`,
      ).toBeGreaterThan(0);

      for (const v of entry.guardVars) {
        expect(v, `${entry.testTag}: guard var is not an E2E_ env name`).toMatch(
          /^E2E_/,
        );
        expect(
          seedExported.has(v),
          `${pairKey(entry)} is budgeted on ${v}, which the shared seed DOES export ` +
            `— that test would have executed, so this entry is a contradiction, not ` +
            `an expected skip.`,
        ).toBe(false);
      }
    }
  });

  it("pre-blesses no 403 self-skip and no preview:local skip", () => {
    // P19 removed that class. A reappearance must fail the Sprint-3 gate as
    // unbudgeted, never be absorbed by a budget entry's reason.
    for (const entry of SKIP_BUDGET) {
      expect(
        entry.reason,
        `${pairKey(entry)} reason mentions a removed skip class`,
      ).not.toMatch(/403|preview:local/);
    }
  });

  it("names a spec file that exists and contains its testTag byte-verbatim", () => {
    for (const entry of SKIP_BUDGET) {
      const specPath = join(process.cwd(), entry.specFile);
      expect(existsSync(specPath), `${entry.specFile} does not exist`).toBe(true);
      expect(
        readFileSync(specPath, "utf-8").includes(entry.testTag),
        `${entry.specFile} no longer contains ${entry.testTag} — a renamed test turns ` +
          `a real skip into a silent budget miss. Correct the entry, do not loosen this.`,
      ).toBe(true);
    }
  });
});

describe("EBATT-369 classifier reducers stay importable", () => {
  it("retains the direct-invocation guard, so importing the module runs no I/O", () => {
    expect(matrixSrc).toContain("/rebaseline-runtime-matrix(\\.ts)?$/");
    // Exactly one call site, and it sits inside the argv guard.
    expect(matrixSrc.split("main();").length - 1).toBe(1);
    expect(matrixSrc).toMatch(
      /if \(process\.argv\[1\] &&[\s\S]{0,120}main\(\);/,
    );
  });

  it("keeps the export keyword on all nine reducers and types", () => {
    for (const [symbol, needle] of EXPORTED_SYMBOLS) {
      expect(
        matrixSrc.includes(needle),
        `${symbol} lost its export keyword — the gate must reuse this join, not copy it`,
      ).toBe(true);
    }
  });
});

/** The env var EBATT-390 gates registry rows 4, 6 and 8 on (row 1 via EBATT-769). */
const GPU_GATE_VAR = "E2E_GPU_INTERACTIVE_CAPABLE";

/**
 * Registry rows 1, 4, 6 and 8 (row 1 via EBATT-769), each paired with the
 * `test.setTimeout` literal the gate must leave byte-identical. The pairing is the point: the gate is
 * only honest if the row still asserts what it always asserted when the
 * capability var IS set.
 */
const GPU_GATED_ROWS: readonly (readonly [string, string])[] = [
  ["e2e/design-studio/auto-update.runtime.spec.ts", "test.setTimeout(120_000);"],
  ["e2e/design-studio/drag-edit.runtime.spec.ts", "test.setTimeout(120_000);"],
  ["e2e/design-studio/measure-tool.runtime.spec.ts", "test.setTimeout(120_000);"],
  ["e2e/design-studio/walkthrough.runtime.spec.ts", "test.setTimeout(180_000);"],
] as const;

/** Registry row 1, `[S4-A-R3]`, capability-gated by EBATT-769 (narrowed by EBATT-791). */
const AUTO_UPDATE_SPEC = "e2e/design-studio/auto-update.runtime.spec.ts";

/**
 * Block comments only, matching the sibling convention
 * (`ebatt-381-arm-guard.test.ts:38-40`): stripping `//` to end-of-line would
 * corrupt `https://` literals. Reading the spec AS TEXT rather than importing it
 * is forced — importing a `*.runtime.spec.ts` from vitest pulls
 * `@playwright/test` in as a VALUE and fails collection.
 */
function executableSpecSourceOf(specPath: string): string {
  const full = join(process.cwd(), specPath);
  return readFileOrFail(full, specPath).replace(/\/\*[\s\S]*?\*\//g, "");
}

describe("EBATT-390 runner-capability gates on rows 1, 4, 6 and 8 (row 1 via EBATT-769)", () => {
  it("reads the capability var in executable source, not merely in a comment", () => {
    for (const [spec] of GPU_GATED_ROWS) {
      expect(
        executableSpecSourceOf(spec).includes(`!process.env.${GPU_GATE_VAR}`),
        `${spec} does not read !process.env.${GPU_GATE_VAR} in executable code. A ` +
          `gate that lives only in a comment skips nothing, and the budget entry ` +
          `describing it would be a claim with no matching effect.`,
      ).toBe(true);
    }
  });

  it("keeps the gate conditional — a capability switch, not a permanent disable", () => {
    for (const [spec] of GPU_GATED_ROWS) {
      const executable = executableSpecSourceOf(spec);

      // The gate's condition is the NEGATED env read and nothing else: setting
      // GPU_GATE_VAR=1 must make the predicate false and RUN the row unchanged.
      // Anchored on `test.skip(` immediately preceding it so a stray mention
      // elsewhere in the file cannot satisfy this.
      expect(
        executable,
        `${spec}'s ${GPU_GATE_VAR} read is not the first argument of a test.skip(. ` +
          `The gate must be exactly test.skip(!process.env.${GPU_GATE_VAR}, …) ` +
          `(SPEC §7, §10) — anything else risks skipping when the runner IS capable.`,
      ).toMatch(
        new RegExp(String.raw`test\.skip\(\s*!process\.env\.${GPU_GATE_VAR}\s*,`),
      );

      // No unconditional disable anywhere in the row. Deliberately NOT "every
      // skip starts with `!`": drag-edit carries a legitimate conditional skip
      // whose predicate is a comparison, and rejecting that shape would assert
      // a style rule this spec never claimed.
      expect(
        executable,
        `${spec} contains an argument-less test.skip() — an unconditional disable.`,
      ).not.toMatch(/test\.skip\(\s*\)/);
      expect(
        executable,
        `${spec} contains test.skip(true …) — an unconditional disable.`,
      ).not.toMatch(/test\.skip\(\s*true\b/);
    }
  });

  it("declares one budget entry per gated row, gated on that var and nothing else", () => {
    const gated = SKIP_BUDGET.filter((e) => e.guardVars.includes(GPU_GATE_VAR));

    expect(
      gated.map((e) => e.specFile).sort(),
      `the ${GPU_GATE_VAR} budget entries do not correspond one-to-one with the ` +
        `rows that carry the gate — an undeclared skip fails R1-skips, and an ` +
        `entry with no gate is a reason describing a guard site that does not exist.`,
    ).toEqual(GPU_GATED_ROWS.map(([spec]) => spec).sort());

    for (const entry of gated) {
      expect(
        entry.guardVars,
        `${entry.specFile} ${entry.testTag}: guardVars must name only ${GPU_GATE_VAR}. ` +
          `${GPU_GATE_VAR} and E2E_FPS_PROBE_CAPABLE assert different claims; ` +
          `conflating them makes each name a lie about what it gates.`,
      ).toEqual([GPU_GATE_VAR]);
    }
  });

  it("moves no deadline literal in any gated row — the gate is the whole change", () => {
    for (const [spec, deadline] of GPU_GATED_ROWS) {
      expect(
        executableSpecSourceOf(spec).includes(deadline),
        `${spec} no longer contains \`${deadline}\`. EBATT-390 §2.3 forbids widening ` +
          `any deadline: a skipped-and-declared row is honest, a passing row that ` +
          `measures nothing is not.`,
      ).toBe(true);
    }
  });

  it("the [S4-A-R3] entry names its ruling, issue and stall", () => {
    const entry = SKIP_BUDGET.find(
      (e) => e.specFile === AUTO_UPDATE_SPEC && e.testTag === "[S4-A-R3]",
    );

    expect(entry, `no SKIP_BUDGET entry for ${AUTO_UPDATE_SPEC} [S4-A-R3]`).toBeDefined();
    for (const token of ["EBATT-769", "#698", "#654"]) {
      expect(entry?.reason, `[S4-A-R3] reason does not name ${token}`).toContain(token);
    }
  });

  it("[S4-A-R3] keeps its 2000 ms deadline", () => {
    const executable = executableSpecSourceOf(AUTO_UPDATE_SPEC);

    // A gated row that widened its deadline would pass on a capable runner while
    // measuring less than it claims.
    expect(executable).toContain('deadline.measure("row1.autoRefreshResponse", 2_000,');
    expect(executable).toContain("waitForOptimizeResponse(2_000)");
  });

  it("narrows the GPU gate to [S4-A-R3] and leaves [S4-A] ungated", () => {
    const parts = executableSpecSourceOf(AUTO_UPDATE_SPEC).split(/^test\(/m);
    expect(parts, "the file must hold exactly two top-level test( calls").toHaveLength(3);
    expect(parts[1], "[S4-A] must not read the GPU capability var").not.toContain(
      `!process.env.${GPU_GATE_VAR}`,
    );
    expect(parts[2], "[S4-A-R3] must carry the GPU gate").toContain(
      `!process.env.${GPU_GATE_VAR}`,
    );
    // Amendment 3: pin where the deadline lives, not merely that it survives.
    expect(parts[2], "the 2 000 ms deadline must live in [S4-A-R3]").toContain(
      'deadline.measure("row1.autoRefreshResponse", 2_000,',
    );
    expect(parts[2], "the gated 2 000 ms wait must live in [S4-A-R3]").toContain(
      "waitForOptimizeResponse(2_000)",
    );
    expect(parts[1], "[S4-A] must measure no deadline").not.toContain("deadline.measure(");
  });
});

/**
 * EBATT-BUGFIX-2358: the live value of every owner-gated constant, keyed
 * `module#name`. An entry naming a constant missing here fails the constant test rather than
 * passing vacuously.
 */
const OWNER_GATED_CONSTANTS: Readonly<Record<string, boolean>> = {
  "src/lib/interviews/ai/chat-access.ts#INTERVIEW_AI_MODE_RELEASED": INTERVIEW_AI_MODE_RELEASED,
};

/** The `reason` tokens each owner-gated entry must carry, keyed like the table above. */
const OWNER_GATED_REASON_TOKENS: Readonly<Record<string, readonly string[]>> = {
  "src/lib/interviews/ai/chat-access.ts#INTERVIEW_AI_MODE_RELEASED": ["EBATT-732 A1", "R-7"],
};

const OWNER_GATED = SKIP_BUDGET.filter((e) => e.guardConstant !== undefined);

const INTERVIEW_AI_SPEC = "e2e/interview-ai-ui.runtime.spec.ts";
const INTERVIEW_AI_TAG = "[732-S5]";

function constantKey(entry: (typeof SKIP_BUDGET)[number]): string {
  const c = entry.guardConstant;
  return c === undefined ? "" : `${c.module}#${c.name}`;
}

describe("EBATT-BUGFIX-2358 owner-gated source-constant entries", () => {
  it("declares the [732-S5] entry if and only if INTERVIEW_AI_MODE_RELEASED is false", () => {
    const present = OWNER_GATED.some(
      (e) => e.specFile === INTERVIEW_AI_SPEC && e.testTag === INTERVIEW_AI_TAG,
    );
    const released =
      OWNER_GATED_CONSTANTS["src/lib/interviews/ai/chat-access.ts#INTERVIEW_AI_MODE_RELEASED"];

    expect(
      present,
      `INTERVIEW_AI_MODE_RELEASED is ${String(released)} and the ${INTERVIEW_AI_TAG} budget ` +
        `entry is ${present ? "present" : "absent"}. If the owner flipped the flag, remove ` +
        `the entry so the budget cannot hide a test that is meant to run. If the flag is ` +
        `still false, restore the entry or R1-skips goes red nightly.`,
    ).toBe(released === false);
  });

  it("names a real constant that currently holds its skipping value, and no env var", () => {
    for (const entry of OWNER_GATED) {
      const c = entry.guardConstant;
      if (c === undefined) throw new Error(`${pairKey(entry)} lost its guardConstant`);
      const key = constantKey(entry);

      expect(
        entry.guardVars,
        `${pairKey(entry)}: an owner-gated entry carries no env var — the two classes never mix`,
      ).toEqual([]);
      expect(
        Object.keys(OWNER_GATED_CONSTANTS),
        `${key} is not in OWNER_GATED_CONSTANTS — import its live value here`,
      ).toContain(key);
      expect(
        OWNER_GATED_CONSTANTS[key],
        `${key} no longer equals ${String(c.skipsWhile)}, so the test runs: remove ${pairKey(entry)}`,
      ).toBe(c.skipsWhile);
      expect(
        readFileOrFail(join(process.cwd(), c.module), c.module),
        `${c.module} no longer exports \`${c.name}\``,
      ).toContain(`export const ${c.name} =`);
    }
  });

  it("gives every owner-gated entry a reason naming its ruling", () => {
    for (const entry of OWNER_GATED) {
      const key = constantKey(entry);
      const tokens = OWNER_GATED_REASON_TOKENS[key];
      expect(tokens, `${key} has no expected reason tokens`).toBeDefined();
      for (const token of tokens ?? []) {
        expect(entry.reason, `${pairKey(entry)} reason does not name ${token}`).toContain(
          token,
        );
      }
    }
  });

  it("keeps the [732-S5] guard executable and conditional on the constant", () => {
    const executable = executableSpecSourceOf(INTERVIEW_AI_SPEC);

    expect(
      executable,
      `${INTERVIEW_AI_SPEC} no longer skips on test.skip(!INTERVIEW_AI_MODE_RELEASED, …). ` +
        `A guard that lives only in a comment skips nothing, and the budget entry ` +
        `describing it would be a claim with no matching effect.`,
    ).toMatch(/test\.skip\(\s*!INTERVIEW_AI_MODE_RELEASED\s*,/);
    expect(executable).toContain('from "../src/lib/interviews/ai/chat-access"');
  });

  it("holds no owner-gated entry after the 2026-12-01 release, and every entry is in exactly one class", () => {
    expect(OWNER_GATED, "adding an owner-gated entry must be a deliberate edit").toHaveLength(0);
    expect(ENV_GATED.length + OWNER_GATED.length).toBe(SKIP_BUDGET.length);
  });
});
