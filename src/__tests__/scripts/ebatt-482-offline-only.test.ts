/**
 * EBATT-482 Sprint 2 — guard for RA-1, the offline-only static scanner in
 * `scripts/verify-ebatt-482-ai-feedback-runtime.ts`.
 *
 * RA-1 asserts the PRD §0.1 invariant: no `atlas_*` identifier and no
 * confidence write in any of the eleven shipped feedback code paths. Four ways
 * that leg can silently stop meaning anything, each pinned here:
 *
 *   1. Vacuous pass — a listed path is renamed away and the scan reports clean
 *      over ten files. A file that is not there is not a file that is clean.
 *   2. Over-matching — a bare `/confidence/` grep fails TODAY on
 *      `src/lib/ai/feedback-store.ts:10` ("table, confidence component, or
 *      ranking input"), which is the offline-only DISCLAIMER itself. The
 *      patterns must be identifier-shaped.
 *   3. Under-matching — an `atlas_` reference inside a SQL string literal is a
 *      real violation and must not be filtered away with the comment lines.
 *   4. Import side effects — the probe must not run wrangler or call
 *      process.exit when this file imports its scanners.
 *
 * Static / pure only: the scanner takes an injected reader, so no case here
 * touches D1, wrangler or the network. Same convention as the sibling guards in
 * this directory: no `vi.mock("node:child_process")`.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ATLAS_TABLE_RE,
  CONFIDENCE_WRITE_RE,
  CSV_VOTE_COLUMN,
  OFFLINE_ONLY_PATHS,
  csvDataRowsFor,
  diffTableCounts,
  findJoinedRow,
  parseCsvLine,
  scanOfflineOnlyViolations,
  type AdminFeedbackRow,
} from "../../../scripts/verify-ebatt-482-ai-feedback-runtime";

const PROBE_PATH = join(
  process.cwd(),
  "scripts",
  "verify-ebatt-482-ai-feedback-runtime.ts",
);

/** Reader over an in-memory tree; any path not in the map reads as absent. */
function readerFor(tree: Record<string, string>): (p: string) => string | null {
  return (p) => (p in tree ? tree[p] : null);
}

describe("EBATT-482 RA-1 — a missing path fails, never passes vacuously", () => {
  it("puts an unreadable path in `missing` (spec §5 Sprint 2 case 1)", () => {
    const result = scanOfflineOnlyViolations(
      ["a.ts", "gone.ts"],
      readerFor({ "a.ts": "const clean = 1;\n" }),
    );
    expect(result.missing).toEqual(["gone.ts"]);
    expect(result.hits).toHaveLength(0);
  });

  it("still collects hits from the paths it could read", () => {
    const result = scanOfflineOnlyViolations(
      ["gone.ts", "bad.ts"],
      readerFor({ "bad.ts": 'const t = "atlas_manufacturers";\n' }),
    );
    expect(result.missing).toEqual(["gone.ts"]);
    expect(result.hits).toHaveLength(1);
  });
});

describe("EBATT-482 RA-1 — comment lines vs real references", () => {
  it("ignores atlas_ on a block-comment continuation (spec case 2a)", () => {
    const result = scanOfflineOnlyViolations(
      ["doc.ts"],
      readerFor({
        "doc.ts": "/**\n * writes nothing to atlas_manufacturers, ever.\n */\n",
      }),
    );
    expect(result.hits).toHaveLength(0);
  });

  it("ignores atlas_ on a full-line // comment", () => {
    const result = scanOfflineOnlyViolations(
      ["doc.ts"],
      readerFor({ "doc.ts": "// never touch atlas_products here\n" }),
    );
    expect(result.hits).toHaveLength(0);
  });

  it("DOES flag atlas_ inside a SQL string literal (spec case 2b)", () => {
    const result = scanOfflineOnlyViolations(
      ["store.ts"],
      readerFor({
        "store.ts": 'const q = "INSERT INTO atlas_manufacturers (id) VALUES (?)";\n',
      }),
    );
    expect(result.hits).toHaveLength(1);
    expect(result.hits[0]).toMatchObject({ path: "store.ts", line: 1 });
    expect(result.hits[0].text).toContain("atlas_manufacturers");
  });

  it("does NOT match the prose word 'confidence' — the feedback-store.ts:10 regression", () => {
    const prose =
      " * table, confidence component, or ranking input — the signal feeds admin review";
    expect(CONFIDENCE_WRITE_RE.test(prose)).toBe(false);
    expect(ATLAS_TABLE_RE.test(prose)).toBe(false);
    // Even stripped of its comment marker, prose must not trip the leg: the
    // identifier-shaped pattern is what carries RA-1, not the comment filter.
    const result = scanOfflineOnlyViolations(
      ["store.ts"],
      readerFor({ "store.ts": `${prose.replace(" * ", "const s = '")}';\n` }),
    );
    expect(result.hits).toHaveLength(0);
  });

  it("DOES flag an unprefixed confidence-column write", () => {
    const result = scanOfflineOnlyViolations(
      ["store.ts"],
      readerFor({
        "store.ts": 'await db.prepare("INSERT INTO confidence_scores (v) VALUES (1)");\n',
      }),
    );
    expect(result.hits).toHaveLength(1);
  });
});

describe("EBATT-482 RA-1 — the path list is the leg's real surface", () => {
  it("lists the eleven feedback code paths, and every one exists on disk", () => {
    expect(OFFLINE_ONLY_PATHS).toHaveLength(11);
    const absent = OFFLINE_ONLY_PATHS.filter(
      (p) => !existsSync(join(process.cwd(), p)),
    );
    expect(absent, "rename a feedback file and this list must be updated too").toEqual(
      [],
    );
  });

  it("scans clean against the real tree today (PRD §0.1 holds)", () => {
    const result = scanOfflineOnlyViolations(OFFLINE_ONLY_PATHS, (p) => {
      const abs = join(process.cwd(), p);
      return existsSync(abs) ? readFileSync(abs, "utf8") : null;
    });
    expect(result.missing).toEqual([]);
    expect(result.hits.map((h) => `${h.path}:${h.line}`)).toEqual([]);
  });
});

describe("EBATT-482 probe — invoked-directly guard", () => {
  it("gates main() on process.argv[1], so importing runs no child process", () => {
    const source = readFileSync(PROBE_PATH, "utf8");
    expect(source).toContain("process.argv[1]");
    expect(source).toContain(
      "/verify-ebatt-482-ai-feedback-runtime(\\.ts)?$/.test(process.argv[1])",
    );
    // The 480 shape — `void main()` at module scope — would run wrangler on
    // import. It must not appear here.
    expect(source).not.toMatch(/^void main\(\)/m);
    // --local stays a hardcoded argv element: the probe can never be aimed at
    // remote D1.
    expect(source).toContain('"--local"');
    expect(source).not.toMatch(/process\.env\.\w*LOCAL/);
  });

  it("cleans the fixture up from main()'s OUTER finally, not from the RA-0 leg", () => {
    // Sprint 3 lifecycle restructure. Through Sprint 2 cleanup lived in
    // `legSeedReadback`'s own `finally`, which would delete the 482e rows
    // before any HTTP leg could vote on them. `cleanupFixture()` must exist,
    // and `legSeedReadback` must no longer own a `finally` (spec §5 Sprint 3,
    // case 5: the teardown still runs when a leg throws).
    const source = readFileSync(PROBE_PATH, "utf8");
    expect(source).toMatch(/function cleanupFixture\(\): void/);
    expect(source).toMatch(/function seedFixture\(\): boolean/);
    // Slice the leg's BODY only — up to the docblock that introduces
    // `cleanupFixture`, which legitimately names both `buildCleanupSql` and
    // `finally` in prose.
    const legBody = source.slice(
      source.indexOf("function legSeedReadback(): void {"),
      source.indexOf("/** Idempotent teardown"),
    );
    expect(legBody).not.toContain("finally");
    expect(legBody).not.toContain("buildCleanupSql");
  });

  it("counts the atlas_* tables WITHOUT a compound SELECT (RA-6 regression)", () => {
    // Measured against this tree's local D1, not theorised: the obvious
    // `SELECT 't', COUNT(*) FROM t UNION ALL …` census fails from as few as
    // EIGHT tables with `too many terms in compound SELECT: SQLITE_ERROR`
    // (SQLITE_MAX_COMPOUND_SELECT is compile-time in the D1 build), and 15
    // atlas_* tables exist today. Chunking would only move the cliff. Scalar
    // subqueries are not compound terms.
    const source = readFileSync(PROBE_PATH, "utf8");
    const body = source.slice(
      source.indexOf("function atlasCounts("),
      source.indexOf("interface AggregateView"),
    );
    expect(body).not.toContain("UNION ALL");
    expect(body).toContain("(SELECT COUNT(*) FROM ");
    // The table list stays schema-derived — a hardcoded list would reintroduce
    // the spec's non-existent `atlas_certificates_new`.
    expect(source).toContain("FROM sqlite_master");
  });

  it("runs the seed/cleanup BATCH through --file, never --command", () => {
    // Observed, not theorised: wrangler parses the `--command` VALUE through
    // yargs, so the seed batch's `-- ` SQL line comments are read as CLI flags
    // and the call dies with `Unknown arguments: Project context …`. RA-0 then
    // degrades to a NOTE and asserts nothing. `--file` is the only safe form
    // for a batch, which is why the Sprint 1 seed uses it too.
    const source = readFileSync(PROBE_PATH, "utf8");
    expect(source).toContain('"--file"');
    expect(source).toMatch(/sqlBatch\(buildSeedSql\(FIXTURE\)/);
    expect(source).toMatch(/sqlBatch\(buildCleanupSql\(FIXTURE\)/);
    expect(source).not.toMatch(/sql\(build(Seed|Cleanup)Sql\(/);
  });
});

// ---------------------------------------------------------------------------
// EBATT-482 Sprint 3 review — the two fail-closed properties that CANNOT be
// exercised without a booted preview (RA-5 runs only inside `runHttpLegs()`,
// and the cleanup branch only fires when local D1 breaks mid-run). Both are
// therefore pinned the same way the four guards above are: against the probe's
// SOURCE. Comment lines are stripped first, so a docblock that merely DESCRIBES
// the property can never satisfy the assertion — only the code can.
// ---------------------------------------------------------------------------

/** The region's executable lines only: `//` comment lines removed. */
function codeOf(region: string): string {
  return region
    .split("\n")
    .filter((line) => !line.trim().startsWith("//") && !line.trim().startsWith("*"))
    .join("\n");
}

describe("EBATT-482 probe — fail-closed properties (source-pinned)", () => {
  it("asserts the RA-5 BASELINE response status, not only the after-status", () => {
    // Without this, a transient non-200 baseline is swallowed by `jsonResult`
    // (`catch { return {}; }`), baseRows/baseDown/baseMfgDown all default to 0,
    // and RA-5 degrades from the delta its name promises into an absolute-count
    // assertion — which at fixture scale still holds, so it prints `PASS  RA-5`
    // for a baseline it never measured. `retries: 0` makes one answer final.
    // A flaky-PASS on a required CI gate is worse than a flaky-FAIL.
    const source = readFileSync(PROBE_PATH, "utf8");
    const ra5 = codeOf(
      source.slice(
        source.indexOf("// -- RA-5: the same vote moves the aggregate"),
        source.indexOf("// -- RA-6:"),
      ),
    );
    expect(ra5).toContain("baselineRes.status === 200");
    expect(ra5).toContain("aggRes.status === 200");
    // The operator reading a red CI log must be able to SEE the baseline status.
    expect(ra5).toContain("baselineStatus=${baselineRes.status}");
  });

  it("fails the run closed when cleanup leaves 482e rows behind under REQUIRE_HTTP_LEGS=1", () => {
    // Spec §5 Sprint 3: every probe in the CI job shares one local D1, so
    // leaking fixture rows is a real defect and must not exit 0. Downgrading to
    // a NOTE is correct only for an ordinary dispatch. `main()`'s outer
    // `finally` runs BEFORE the `failures.length` check, so a `check()` here
    // does drive the exit code.
    const source = readFileSync(PROBE_PATH, "utf8");
    const cleanup = codeOf(
      source.slice(
        source.indexOf("function cleanupFixture(): void {"),
        source.indexOf("// RA-1 — offline-only, static"),
      ),
    );
    expect(cleanup).toContain("REQUIRE_HTTP_LEGS");
    expect(cleanup).toMatch(/check\(/);
    expect(cleanup).toMatch(/note\(/);
    // Teardown is not a §8.A leg: naming it `RA-` would misreport the leg
    // census that scripts/ra-floor-guard.sh reads off `PASS  RA-`/`FAIL  RA-`.
    expect(cleanup).not.toMatch(/check\(\s*["'`]RA-/);
  });

  it("does not claim the catch-all leg only catches transport failures", () => {
    // It is the SOLE handler for everything thrown in `runHttpLegs()`, and
    // `rows` is cast `as AdminFeedbackRow[]` unvalidated, so an admin response
    // missing `manufacturers` arrives here as a TypeError. The leg name must
    // not assert the opposite of what happened.
    const source = readFileSync(PROBE_PATH, "utf8");
    expect(source).toContain("RA-3…RA-7 the HTTP legs ran to completion");
    expect(source).not.toContain(
      "the HTTP legs ran to completion without a transport failure",
    );
  });
});

// ---------------------------------------------------------------------------
// EBATT-482 Sprint 3 — the pure helpers behind RA-4, RA-6 and RA-7.
//
// These three are extracted from the HTTP legs precisely so their logic is
// provable without a preview: the legs themselves need a booted Worker (a
// ~45-min opennext build, #333) and are NOT exercised in an ordinary dispatch,
// so anything that CAN be tested here must be.
// ---------------------------------------------------------------------------

/** Minimal admin row; only the fields the helpers read matter here. */
function row(messageId: string): AdminFeedbackRow {
  return {
    messageId,
    threadId: "482e0000-0000-4000-8000-000000000002",
    vote: -1,
    qualifier: "wrong_numbers",
    comment: null,
    modelId: "claude-haiku-4-5-20251001",
    manufacturers: ["E2E-482-MFG"],
    answerText: "Recommended: a 40-cell string from E2E-482-MFG.",
    questionText: "Size a 48V UPS string for me.",
  };
}

const ASSISTANT_ID = "482e0000-0000-4000-8000-000000000004";

describe("EBATT-482 RA-4 — findJoinedRow", () => {
  it("returns the row whose messageId matches exactly", () => {
    const found = findJoinedRow([row("other"), row(ASSISTANT_ID)], ASSISTANT_ID);
    expect(found?.messageId).toBe(ASSISTANT_ID);
  });

  it("returns null rather than a near-miss when nothing matches", () => {
    expect(findJoinedRow([row("other")], ASSISTANT_ID)).toBeNull();
    expect(findJoinedRow([], ASSISTANT_ID)).toBeNull();
  });

  it("does NOT match on a prefix or substring of the message id", () => {
    // The 482e fixture seeds …003 (user), …004 (assistant) and …005 (tool) in
    // one thread. A prefix match would let the wrong turn satisfy THE JOIN.
    expect(findJoinedRow([row(`${ASSISTANT_ID}-extra`)], ASSISTANT_ID)).toBeNull();
    expect(findJoinedRow([row("482e0000")], ASSISTANT_ID)).toBeNull();
    expect(
      findJoinedRow([row("482e0000-0000-4000-8000-000000000003")], ASSISTANT_ID),
    ).toBeNull();
  });
});

describe("EBATT-482 RA-6 — diffTableCounts", () => {
  it("returns [] for identical maps (the PRD §0.1 clean result)", () => {
    expect(diffTableCounts({ atlas_products: 4, atlas_manufacturers: 2 },
      { atlas_manufacturers: 2, atlas_products: 4 })).toEqual([]);
    expect(diffTableCounts({}, {})).toEqual([]);
  });

  it("names the changed table and both counts", () => {
    const diff = diffTableCounts(
      { atlas_products: 4, atlas_citations: 0 },
      { atlas_products: 5, atlas_citations: 0 },
    );
    expect(diff).toEqual(["atlas_products: 4 → 5"]);
  });

  it("flags a table that appears or disappears between the two scans", () => {
    expect(diffTableCounts({ atlas_products: 4 }, {})).toEqual([
      "atlas_products: 4 → absent",
    ]);
    expect(diffTableCounts({}, { atlas_products: 0 })).toEqual([
      "atlas_products: absent → 0",
    ]);
  });
});

describe("EBATT-482 RA-7 — parseCsvLine / csvDataRowsFor", () => {
  const HEADER =
    "created_at_iso,vote,qualifier,model_id,manufacturers,thread_id,message_id,question,answer,comment";
  const dataRow = (messageId: string, vote: string, comment: string): string =>
    `2026-09-09T00:00:00.000Z,${vote},wrong_numbers,claude-haiku-4-5-20251001,E2E-482-MFG,482e-thread,${messageId},Q,A,${comment}`;

  it("splits quoted fields containing commas and escaped quotes", () => {
    const fields = parseCsvLine('a,"b, still b","he said ""hi""",d');
    expect(fields).toEqual(["a", "b, still b", 'he said "hi"', "d"]);
  });

  it("ignores the header row and returns only matching data rows", () => {
    const csv = [
      HEADER,
      dataRow("other-id", "up", "x"),
      dataRow(ASSISTANT_ID, "down", "EBATT-482 RA-3 join probe"),
      "",
    ].join("\n");
    const rows = csvDataRowsFor(csv, ASSISTANT_ID);
    expect(rows).toHaveLength(1);
    expect(rows[0][CSV_VOTE_COLUMN]).toBe("down");
  });

  it("matches on the message_id COLUMN, not on the record text", () => {
    // A comment quoting the id must not manufacture a second "matching" row —
    // RA-7 asserts EXACTLY one, so a text match would redden a correct export.
    const csv = [
      HEADER,
      dataRow("other-id", "up", `see ${ASSISTANT_ID}`),
      dataRow(ASSISTANT_ID, "down", "EBATT-482 RA-3 join probe"),
    ].join("\n");
    expect(csvDataRowsFor(csv, ASSISTANT_ID)).toHaveLength(1);
  });

  it("returns [] when the id is absent, and never mistakes the header for data", () => {
    expect(csvDataRowsFor(`${HEADER}\n`, ASSISTANT_ID)).toEqual([]);
    expect(csvDataRowsFor("", ASSISTANT_ID)).toEqual([]);
  });
});
