/**
 * EBATT-381 Sprint 2 — contract proof for `e2e/fixtures/scene-attribution.ts`
 * (spec §5 Sprint 2's eight declared cases).
 *
 * House pattern: `src/__tests__/e2e/paint-timeline.test.ts`. Nothing here depends on
 * wall-clock; every number asserted on is a literal this file supplies. The sidecar cases
 * write to a REAL filesystem in a `mkdtemp` sandbox rather than to a mock.
 *
 * Collection under vitest is itself part of the proof: the module under test carries no
 * `@playwright/test` import of any kind, so vitest drives it directly. Case 8 asserts that
 * mechanically rather than by assertion-in-prose.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  ATTRIBUTION_CAP,
  ATTRIBUTION_MARKER,
  ATTRIBUTION_SIDECAR_SUFFIX,
  ATTRIBUTION_WINDOW_KEY,
  buildSceneAttributionScript,
  formatAttributionMarker,
  summarizeAttribution,
  writeAttributionSidecar,
  type AttributionSidecar,
  type GlContextEvent,
  type LongTaskSample,
} from "../../../e2e/fixtures/scene-attribution";
import { DIAGNOSTICS_DIR } from "../../../e2e/fixtures/runtime-diagnostics";

const sample = (durationMs: number, containerType: string): LongTaskSample => ({
  startMs: 0,
  durationMs,
  containerType,
});

const GL_EVENTS: GlContextEvent[] = [
  { atMs: 10, kind: "lost" },
  { atMs: 20, kind: "restored" },
  { atMs: 30, kind: "lost" },
];

describe("summarizeAttribution (pure, total reduction)", () => {
  it("1: is zero-safe on empty input and emits no NaN or Infinity", () => {
    const summary = summarizeAttribution([], [], false);
    expect(summary).toEqual({
      blockedMs: 0,
      scriptAttributedMs: 0,
      unattributedMs: 0,
      longTasks: 0,
      truncated: false,
      glContextEvents: [],
    });
    for (const value of Object.values(summary)) {
      if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
    }
  });

  it("2: unattributedMs is the exact residual and never goes negative", () => {
    const mixed = summarizeAttribution(
      [sample(120, "window"), sample(80, "unattributed"), sample(40, "iframe")],
      [],
      false,
    );
    expect(mixed.blockedMs).toBe(240);
    expect(mixed.scriptAttributedMs).toBe(160);
    expect(mixed.unattributedMs).toBe(mixed.blockedMs - mixed.scriptAttributedMs);
    expect(mixed.unattributedMs).toBe(80);

    // An unexpected containerType is still a container: it lands in the script bucket, so
    // the partition stays total and the residual cannot underflow (module :158-166).
    const odd = summarizeAttribution([sample(90, "totally-unexpected")], [], false);
    expect(odd.scriptAttributedMs).toBe(90);
    expect(odd.unattributedMs).toBe(0);
    expect(odd.unattributedMs).toBeGreaterThanOrEqual(0);
  });

  it("3: drops non-finite and negative durations rather than summing them", () => {
    const summary = summarizeAttribution(
      [
        sample(Number.NaN, "window"),
        sample(Number.POSITIVE_INFINITY, "window"),
        sample(Number.NEGATIVE_INFINITY, "unattributed"),
        sample(-50, "unattributed"),
        sample(70, "window"),
      ],
      [],
      false,
    );
    // A dropped entry is not a counted entry: it leaves the count as well as the sums.
    expect(summary.longTasks).toBe(1);
    expect(summary.blockedMs).toBe(70);
    expect(summary.scriptAttributedMs).toBe(70);
    expect(summary.unattributedMs).toBe(0);
  });

  it("4: propagates `truncated` verbatim in both states", () => {
    expect(summarizeAttribution([], [], true).truncated).toBe(true);
    expect(summarizeAttribution([], [], false).truncated).toBe(false);
  });

  it("5: copies glContextEvents in arrival order, preserving both kinds", () => {
    const summary = summarizeAttribution([], GL_EVENTS, false);
    expect(summary.glContextEvents).toEqual(GL_EVENTS);
    expect(summary.glContextEvents.map((e) => e.kind)).toEqual([
      "lost",
      "restored",
      "lost",
    ]);
    // Copied out, so a later mutation of the caller's array cannot reach the summary.
    expect(summary.glContextEvents).not.toBe(GL_EVENTS);
  });
});

describe("formatAttributionMarker (byte-pinned log line)", () => {
  const SPEC = "e2e/design-studio/measure-tool.runtime.spec.ts";

  it("6: emits the exact field order and single-space separators Sprint 5 parses", () => {
    const line = formatAttributionMarker(
      SPEC,
      summarizeAttribution(
        [sample(120, "window"), sample(80, "unattributed")],
        GL_EVENTS,
        true,
      ),
    );
    // Byte-exact on purpose: this line IS the artifact grepped out of the CI job log.
    expect(line).toBe(
      `[SCENE_ATTRIBUTION] spec=${SPEC} blockedMs=200 scriptAttributedMs=120 ` +
        `unattributedMs=80 longTasks=2 truncated=true glEvents=3`,
    );
    expect(line.startsWith(ATTRIBUTION_MARKER)).toBe(true);
    expect(line).not.toMatch(/\s$/);
    expect(line.split("\n")).toHaveLength(1);
  });

  it("6: renders non-finite numeric fields as 0 — never NaN or Infinity", () => {
    const line = formatAttributionMarker(SPEC, {
      blockedMs: Number.NaN,
      scriptAttributedMs: Number.POSITIVE_INFINITY,
      unattributedMs: Number.NEGATIVE_INFINITY,
      longTasks: Number.NaN,
      truncated: false,
      glContextEvents: [],
    });
    expect(line).not.toContain("NaN");
    expect(line).not.toContain("Infinity");
    expect(line).toContain("blockedMs=0 scriptAttributedMs=0 unattributedMs=0 longTasks=0");
  });
});

describe("buildSceneAttributionScript (in-page recorder source)", () => {
  it("7: carries the re-entry guard, no default-suppressing call, and valid syntax", () => {
    const source = buildSceneAttributionScript("__K__", 7);
    expect(source).toContain('var KEY = "__K__";');
    expect(source).toContain("var CAP = 7;");
    // `addInitScript` re-runs on every navigation; two observers in one window would
    // double-count every longtask (paint-timeline.ts:113 precedent).
    expect(source).toContain("if (window[KEY]) return;");
    // Suppressing the context-lost default would ask the browser to restore the context
    // and could change whether a row passes — spec §7.1's perturbation budget. The
    // rationale lives in the module's JSDoc, deliberately OUTSIDE the emitted string, so
    // that this by-name assertion cannot false-positive on its own explanation.
    expect(source).not.toContain("preventDefault");
    // A syntax error here would otherwise ship silently into `addInitScript`.
    expect(() => new Function(source)).not.toThrow();
    expect(() =>
      new Function(buildSceneAttributionScript(ATTRIBUTION_WINDOW_KEY, ATTRIBUTION_CAP)),
    ).not.toThrow();
  });
});

const MODULE_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../e2e/fixtures/scene-attribution.ts",
);

describe("vitest-taint guard", () => {
  it("8: carries no @playwright/test import of any kind", () => {
    const source = readFileSync(MODULE_PATH, "utf-8");
    // Match import STATEMENTS only. A bare substring check false-positives on the
    // docblock, which names the module it must not import — exactly the shape of
    // paint-timeline.ts:14 and runtime-diagnostics.ts:12.
    const imported = [
      ...source.matchAll(/^\s*import\b[^;]*?from\s+["']([^"']+)["']/gm),
    ].map((m) => m[1]);
    expect(imported).not.toContain("@playwright/test");
    expect(imported.every((m) => m.startsWith("node:") || m.startsWith("."))).toBe(true);
    // Stricter than deadline-probe.ts:40's erased `import type` — this module is driven
    // by vitest directly, like paint-timeline.ts.
    expect(source).not.toMatch(/^\s*import\s+type\s[^;]*@playwright\/test/m);
    // W5 (EBATT-381 Sprint 3): a BARE side-effect import carries no `from` clause and is
    // matched by NEITHER pattern above. Sprint 3 puts Playwright-importing siblings directly
    // beside this module, so the gap is closed now rather than after it is exploited. Not
    // extended to the recorder or the fixture — those legitimately import Playwright.
    expect(source).not.toMatch(/^\s*import\s+["']@playwright\/test["']/m);
  });
});

/**
 * `rawSourceOf`/`executableSourceOf` are REPLICATED from
 * `ebatt-378-row6-arm-guard.test.ts:62-71` rather than imported — module-local there, not
 * exported. Paths resolve from THIS file via the `MODULE_PATH` idiom above, not from
 * `process.cwd()`, because the sidecar suite below `chdir`s into a sandbox. Only BLOCK
 * comments are stripped (stripping `//` would corrupt `https://` literals), so the guarded
 * files' `//` comments must never quote a guarded construct. They currently do not.
 */
function rawSourceOf(relPath: string): string {
  const full = resolve(dirname(fileURLToPath(import.meta.url)), "../../../", relPath);
  expect(existsSync(full), `${relPath} is missing — renamed or deleted?`).toBe(true);
  return readFileSync(full, "utf-8");
}

function executableSourceOf(relPath: string): string {
  return rawSourceOf(relPath).replace(/\/\*[\s\S]*?\*\//g, "");
}

const ATTR_FIXTURE = "e2e/fixtures/scene-attribution.fixture.ts";
const ATTR_RECORDER = "e2e/fixtures/scene-attribution-recorder.ts";
const PAINT_FIXTURE = "e2e/fixtures/paint-timeline.fixture.ts";
const ROW_SIX = "e2e/design-studio/measure-tool.runtime.spec.ts";

/** Occurrences of `token` in `haystack` — a count, never a boolean. */
const countOf = (haystack: string, token: string): number =>
  haystack.split(token).length - 1;

describe("EBATT-381 Sprint 3: the tier is wired and stays passive (W1..W4)", () => {
  it("W1: the new tier exports what its consumer imports and still composes over deadline-probe", () => {
    const executable = executableSourceOf(ATTR_FIXTURE);
    // paint-timeline.fixture imports all THREE from its base; a missing re-export is a
    // COLLECTION-time failure, which vitest cannot see.
    expect(executable).toMatch(/export\s*\{[^}]*\bexpect\b[^}]*\}/);
    expect(executable).toMatch(/export\s*\{[^}]*\bspecLabelOf\b[^}]*\}/);
    expect(
      executable,
      `${ATTR_FIXTURE} must extend ./deadline-probe.fixture — the transitive property S3-8 ` +
        "can no longer see. Without it the EBATT-354 event recorder and the EBATT-375 " +
        "deadline recorder rows 1/4/6/8 depend on are dropped from every paint consumer.",
    ).toMatch(
      /import\s*\{[^}]*test as base[^}]*\}\s*from\s*["']\.\/deadline-probe\.fixture["']/,
    );
    expect(executable).toMatch(/base\.extend<\s*\{\s*attribution:\s*void\s*\}\s*>/);
    expect(
      executable,
      `${ATTR_FIXTURE} dropped { auto: true }; nothing destructures \`attribution\` (void), ` +
        "so an opt-in fixture would never install and never record.",
    ).toMatch(/\{\s*auto:\s*true\s*\}/);
  });

  it("W2: paint-timeline.fixture's base is the new tier, with no half-applied revert", () => {
    const executable = executableSourceOf(PAINT_FIXTURE);
    expect(executable).toMatch(
      /import\s*\{[^}]*test as base[^}]*\}\s*from\s*["']\.\/scene-attribution\.fixture["']/,
    );
    expect(
      executable,
      `${PAINT_FIXTURE} still names ./deadline-probe.fixture in executable source. Importing ` +
        "both tiers leaves TWO `test` objects reachable — a half-applied revert.",
    ).not.toMatch(/["']\.\/deadline-probe\.fixture["']/);
  });

  it("W3: row 6 still imports from the paint fixture (S5-G1, re-asserted here on purpose)", () => {
    // Duplicating S5-G1 deliberately: this sprint re-based the fixture BENEATH row 6, so the
    // invariant should fail here too and name the cause.
    expect(executableSourceOf(ROW_SIX)).toContain(
      'import { test, expect } from "../fixtures/paint-timeline.fixture"',
    );
  });

  it("W4: the recorder's perturbation budget is pinned at two page contacts", () => {
    const recorder = executableSourceOf(ATTR_RECORDER);
    // Spec §4.5: ONE registration at setup, ONE read at teardown, ZERO in-page calls between.
    // A third contact is the 09d5a5b7 defect returning.
    expect(countOf(recorder, "addInitScript(")).toBe(1);
    expect(
      countOf(recorder, "page.evaluate("),
      `${ATTR_RECORDER} makes more than one page read — the dilation that flipped row 6 ` +
        "green and was reverted at 09d5a5b7.",
    ).toBe(1);
    const playwrightImports = recorder
      .split("\n")
      .filter((line) => line.includes("@playwright/test"));
    expect(playwrightImports).toHaveLength(1);
    expect(
      playwrightImports.every((line) => /^import type /.test(line.trim())),
      `${ATTR_RECORDER} took a VALUE import from @playwright/test — that breaks vitest ` +
        "collection for every file importing it, including this one.",
    ).toBe(true);
    // Suppressing the context-lost default asks the browser to restore the context and can
    // change whether a row passes (spec §7.1).
    expect(recorder).not.toContain("preventDefault");
    expect(
      executableSourceOf(ATTR_FIXTURE),
      `${ATTR_FIXTURE} performs a page read; every page contact belongs in the recorder core.`,
    ).not.toMatch(/page\.evaluate/);
  });
});

describe("writeAttributionSidecar (real filesystem)", () => {
  let sandbox: string;
  let originalCwd: string;

  beforeEach(() => {
    originalCwd = process.cwd();
    sandbox = mkdtempSync(join(tmpdir(), "ebatt381-"));
    process.chdir(sandbox);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(sandbox, { recursive: true, force: true });
  });

  const sidecarOf = (testTitle: string): AttributionSidecar => ({
    specFile: "e2e/design-studio/measure-tool.runtime.spec.ts",
    testTitle,
    summary: summarizeAttribution([], [], false),
  });

  const readAll = (): { name: string; parsed: AttributionSidecar }[] =>
    readdirSync(join(sandbox, DIAGNOSTICS_DIR)).map((name) => ({
      name,
      parsed: JSON.parse(
        readFileSync(join(sandbox, DIAGNOSTICS_DIR, name), "utf-8"),
      ) as AttributionSidecar,
    }));

  it("creates the diagnostics directory when absent and writes an all-zero summary", () => {
    expect(existsSync(join(sandbox, DIAGNOSTICS_DIR))).toBe(false);
    // An absent file is ambiguous between "armed, observed nothing" and "never armed";
    // an empty one is evidence.
    writeAttributionSidecar(sidecarOf("row 4 observed nothing"));
    const [written] = readAll();
    expect(written.parsed.summary.blockedMs).toBe(0);
    expect(written.parsed.summary.glContextEvents).toEqual([]);
  });

  it("sanitizes the filename only — the JSON body keeps the title byte-verbatim", () => {
    const title = "measure tool [§8.A #3] — row 4";
    writeAttributionSidecar(sidecarOf(title));
    const [written] = readAll();
    expect(written.name.endsWith(ATTRIBUTION_SIDECAR_SUFFIX)).toBe(true);
    expect(written.name.slice(0, -ATTRIBUTION_SIDECAR_SUFFIX.length)).toMatch(
      /^[A-Za-z0-9._-]+$/,
    );
    expect(written.parsed.testTitle).toBe(title);
  });
});

/** The module whose doc-comment EBATT-381 §7 item 9 handed over for correction. */
const ATTR_MODULE = "e2e/fixtures/scene-attribution.ts";

describe("EBATT-383 Sprint 5: the unattributedMs doc-comment tells the measured truth (S5-3)", () => {
  // RAW, not executable: the comment IS the subject here, so the block-comment strip the
  // other guards in this file apply would delete exactly what is under test.
  it("S5-3a no longer claims GC, raster and GPU waits land in unattributedMs", () => {
    expect(
      rawSourceOf(ATTR_MODULE).includes("GC, raster and GPU waits land here"),
      `${ATTR_MODULE} still states the INTENDED partition as fact. EBATT-381 §3.2 ` +
        "measured it twice: unattributedMs reads 0 in every CI spec, because Chromium " +
        "populates containerType for essentially every top-level-window long task. A " +
        "reader who takes the old sentence at face value reads a zero as `no GC, raster " +
        "or GPU time`, which is the misreading EBATT-383 exists because of.",
    ).toBe(false);
  });

  it("S5-3b the replacement names the measurement and its successor", () => {
    const raw = rawSourceOf(ATTR_MODULE);
    const at = raw.indexOf("unattributedMs: number;");
    expect(at, `${ATTR_MODULE} no longer declares unattributedMs`).toBeGreaterThan(-1);
    // The doc-comment immediately above the declaration, not any other mention.
    const doc = raw.slice(Math.max(0, at - 600), at);
    for (const token of ["EBATT-381", "§3.2", "EBATT-383", "scriptAttributedMs"]) {
      expect(
        doc.includes(token),
        `${ATTR_MODULE}'s unattributedMs doc-comment no longer names "${token}". The ` +
          "correction is only useful if it carries its provenance: which sprint measured " +
          "it, and where the real split is obtained instead.",
      ).toBe(true);
    }
  });

  it("S5-3c the change is comment-only — AttributionSummary's field set is unchanged", () => {
    const executable = executableSourceOf(ATTR_MODULE);
    const at = executable.indexOf("export interface AttributionSummary");
    expect(at, `${ATTR_MODULE} no longer exports AttributionSummary`).toBeGreaterThan(-1);
    const body = executable.slice(at, executable.indexOf("}", at));
    const fields = [...body.matchAll(/^\s*([A-Za-z][A-Za-z0-9]*)\??:/gm)].map((m) => m[1]);
    expect(
      fields,
      `${ATTR_MODULE}'s AttributionSummary fields moved. EBATT-383 Sprint 5 is a ` +
        "COMMENT-ONLY edit: a field added, removed or renamed here changes every " +
        "`.attribution.json` sidecar Sprint 6 parses, and the runtime rows this fixture " +
        "tier is installed on would have to be re-baselined.",
    ).toEqual([
      "blockedMs",
      "scriptAttributedMs",
      "unattributedMs",
      "longTasks",
      "truncated",
      "glContextEvents",
    ]);
  });
});
