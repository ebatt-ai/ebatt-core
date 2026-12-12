/**
 * EBATT-482 Sprint 1 — SQL-shape guard for the shared `482e` chat fixture,
 * `scripts/seed-ebatt-482-ai-feedback-e2e.ts`.
 *
 * The seed is consumed by both the browser-free probe (Sprints 2–3) and the
 * Playwright spec (Sprint 4). Four ways it can silently break, each turned
 * into a standing assertion here:
 *
 *   1. FK ordering — cleanup deletes child-first, the seed inserts
 *      parent-first. They run in OPPOSITE directions. Only
 *      `ai_message_feedback`'s FKs cascade, so an inverted cleanup leaves
 *      orphan rows in the D1 that every probe in one CI job shares.
 *   2. STRICT typing — `ai_threads`/`ai_messages` are STRICT with INTEGER
 *      `unixepoch()`, while the neighbouring (pre-STRICT) `project_contexts`
 *      INSERT in the same template literal legitimately uses TEXT
 *      `datetime('now')`. The wrong idiom is one copy-paste away in both
 *      directions.
 *   3. `content_json` shape — must be a JSON ARRAY of `{type:'text',text}`
 *      parts. `extractTextFromContent` (`src/lib/ai/chat-store.ts:319-335`)
 *      returns `''` for a non-array, so the object shape used by
 *      `verify-ebatt-471-feedback-schema-runtime.ts:190` would seed green here
 *      and surface as an empty admin `answerText` two sprints later.
 *   4. Owner identity — `339e…001` and its session belong to
 *      `scripts/seed-runtime-acceptance-e2e.ts`. A `users`/`user_sessions`
 *      write here would break the cookie every HTTP leg authenticates with.
 *
 * Static / pure-string only: this test calls the exported builders and reads
 * source text. It never touches D1, wrangler or the network. Importing the
 * seed module is safe because of its invoked-directly guard (file foot:
 * `main()` runs only when `process.argv[1]` matches the seed's own filename —
 * under vitest that is the vitest binary), which case 7 pins. Same convention
 * as the sibling guards in this directory: no `vi.mock("node:child_process")`.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  FIXTURE,
  buildSeedSql,
  buildCleanupSql,
} from "../../../scripts/seed-ebatt-482-ai-feedback-e2e";

const SEED_PATH = join(
  process.cwd(),
  "scripts",
  "seed-ebatt-482-ai-feedback-e2e.ts",
);

const seedSql = buildSeedSql(FIXTURE);
const cleanupSql = buildCleanupSql(FIXTURE);

/**
 * A named statement sliced out of a batch, from `INSERT INTO <table>` (or any
 * prefix) to its terminating `;`. Guarded so a missing statement fails as
 * "not found" rather than silently asserting over an empty string.
 */
function statement(batch: string, prefix: string): string {
  const start = batch.indexOf(prefix);
  expect(start, `batch has no ${prefix}`).toBeGreaterThan(-1);
  const end = batch.indexOf(";", start);
  expect(end, `${prefix} is unterminated`).toBeGreaterThan(start);
  return batch.slice(start, end + 1);
}

/**
 * EVERY seeded `ai_messages` VALUES tuple, in emission order.
 *
 * Deliberately not a first-match helper: the seed emits three tuples in one
 * INSERT, and inspecting only the first would let a malformed assistant or
 * tool row pass cases 2 and 3.
 */
function messageTuples(): string[] {
  const insert = statement(seedSql, "INSERT INTO ai_messages");
  const tuples: string[] = [];
  for (const id of [
    FIXTURE.userMessageId,
    FIXTURE.assistantId,
    FIXTURE.toolMessageId,
  ]) {
    const start = insert.indexOf(`('${id}'`);
    expect(start, `ai_messages INSERT has no tuple for ${id}`).toBeGreaterThan(
      -1,
    );
    const next = insert.indexOf("unixepoch()", start);
    expect(next, `tuple for ${id} has no created_at`).toBeGreaterThan(start);
    tuples.push(insert.slice(start, next));
  }
  return tuples;
}

describe("EBATT-482 seed — cleanup ordering", () => {
  it("deletes child-first: feedback → messages → threads → project", () => {
    const feedback = cleanupSql.indexOf("DELETE FROM ai_message_feedback");
    const messages = cleanupSql.indexOf("DELETE FROM ai_messages");
    const threads = cleanupSql.indexOf("DELETE FROM ai_threads");
    const project = cleanupSql.indexOf("DELETE FROM project_contexts");
    expect(feedback, "no ai_message_feedback DELETE").toBeGreaterThan(-1);
    expect(messages).toBeGreaterThan(feedback);
    expect(threads).toBeGreaterThan(messages);
    expect(project).toBeGreaterThan(threads);
  });

  it("opens with PRAGMA defer_foreign_keys = TRUE", () => {
    expect(cleanupSql.startsWith("PRAGMA defer_foreign_keys = TRUE;")).toBe(
      true,
    );
  });
});

describe("EBATT-482 seed — message turn layout", () => {
  it("emits exactly one role='assistant' row, at turn_index 1", () => {
    const assistants = messageTuples().filter((t) => t.includes("'assistant'"));
    expect(assistants).toHaveLength(1);
    expect(assistants[0]).toContain(`('${FIXTURE.assistantId}'`);
    expect(assistants[0]).toContain(", 1, 'assistant'");
    expect(assistants[0]).toContain(`'${FIXTURE.modelId}'`);
  });

  it("places the tool row at turn_index 2, immediately after the assistant turn, with no duplicate turn_index", () => {
    const tuples = messageTuples();
    const turns = tuples.map((t) => {
      const m = t.match(/,\s*(\d+),\s*'(user|assistant|tool|system)'/);
      expect(m, `tuple has no turn_index/role pair: ${t}`).not.toBeNull();
      return { index: Number(m![1]), role: m![2] };
    });
    expect(turns).toEqual([
      { index: 0, role: "user" },
      { index: 1, role: "assistant" },
      { index: 2, role: "tool" },
    ]);
    // Guards UNIQUE INDEX idx_ai_messages_thread_turn (0050:77-78).
    expect(new Set(turns.map((t) => t.index)).size).toBe(turns.length);
    // listToolResultsForTurn(threadId, 1) selects role='tool' rows with
    // turn_index > 1 below the next NON-tool turn; there is none above 2.
    const above = turns.filter((t) => t.index > 1 && t.role !== "tool");
    expect(above).toEqual([]);
  });

  // The tool row's payload must be readable BY KEY, not merely present as a
  // substring. `extractSurfacedManufacturers`
  // (`src/lib/ai/surfaced-manufacturers.ts:10`) collects only
  // `MANUFACTURER_KEYS = {"manufacturer","manufacturerName"}` and skips every
  // other key (:97), so a blob keyed `name` — which is what SPEC §5 Sprint 1
  // literally specifies — parses fine, contains the manufacturer string, and
  // still extracts to `[]`. That would surface two sprints later as SPEC §8.A
  // criterion 2 (RA-4) failing with `manufacturers: []`. A `toContain` on the
  // raw tuple cannot tell the two apart; parse the blob and assert the key.
  it("seeds tool_results_json under a key extractSurfacedManufacturers actually reads", () => {
    const MANUFACTURER_KEYS = ["manufacturer", "manufacturerName"];
    const blobLiteral = messageTuples()[2].match(/'(\[.*?\])'/);
    expect(blobLiteral, "tool row has no quoted JSON tool_results_json blob")
      .not.toBeNull();

    const blob = JSON.parse(blobLiteral![1]) as Array<Record<string, unknown>>;
    expect(Array.isArray(blob)).toBe(true);
    expect(blob[0]).toHaveProperty("manufacturer", FIXTURE.manufacturer);

    // Belt and braces: whatever the shape, at least one key carrying the
    // fixture manufacturer must be one the extractor recognises.
    const readableKeys = Object.entries(blob[0])
      .filter(([, v]) => v === FIXTURE.manufacturer)
      .map(([k]) => k);
    expect(readableKeys.some((k) => MANUFACTURER_KEYS.includes(k))).toBe(true);
  });
});

describe("EBATT-482 seed — the two timestamp conventions", () => {
  it("uses TEXT datetime('now') for the pre-STRICT project_contexts row", () => {
    const insert = statement(seedSql, "INSERT INTO project_contexts");
    expect(insert).toContain("datetime('now')");
    expect(insert).not.toContain("unixepoch()");
  });

  it("uses INTEGER unixepoch() — never datetime('now') — for the STRICT ai_* tables", () => {
    for (const prefix of ["INSERT INTO ai_threads", "INSERT INTO ai_messages"]) {
      const insert = statement(seedSql, prefix);
      expect(insert, `${prefix} must use unixepoch()`).toContain("unixepoch()");
      expect(insert, `${prefix} must not use datetime('now')`).not.toContain(
        "datetime('now')",
      );
    }
  });
});

describe("EBATT-482 seed — content_json is an array of text parts", () => {
  it("builds the assistant content as json_array(json_object('type','text',…))", () => {
    const assistant = messageTuples()[1];
    const start = assistant.indexOf("json_array(");
    expect(start, "assistant row has no json_array(").toBeGreaterThan(-1);
    expect(assistant).toContain("json_object('type','text','text',");
    // The 471 object shape '{"text":…}' renders as '' through
    // extractTextFromContent — it must not appear here.
    expect(assistant).not.toContain('{"text":');
  });

  it("the array shape SQLite emits parses to [{type:'text', text:string}]", () => {
    // Mirrors what json_array(json_object(...)) produces, so the assertion is
    // about the shape the admin join reads, not about SQLite's serializer.
    const text = `Recommended: a 40-cell string from ${FIXTURE.manufacturer}.`;
    const parsed: unknown = JSON.parse(
      JSON.stringify([{ type: "text", text }]),
    );
    expect(Array.isArray(parsed)).toBe(true);
    expect((parsed as Array<{ type: string; text: string }>)[0].type).toBe(
      "text",
    );
    expect(seedSql).toContain(text);
  });
});

describe("EBATT-482 seed — owner identity is reused, never re-seeded", () => {
  it("writes to neither users nor user_sessions, and deletes from neither", () => {
    for (const batch of [seedSql, cleanupSql]) {
      expect(batch).not.toMatch(/INSERT(\s+OR\s+\w+)?\s+INTO\s+users\b/);
      expect(batch).not.toMatch(/INSERT(\s+OR\s+\w+)?\s+INTO\s+user_sessions\b/);
      expect(batch).not.toMatch(/DELETE\s+FROM\s+users\b/);
      expect(batch).not.toMatch(/DELETE\s+FROM\s+user_sessions\b/);
    }
    expect(FIXTURE.userId).toBe("339e0000-0000-4000-8000-000000000001");
  });

  it("prints no export E2E_ line — this module mints no session", () => {
    expect(readFileSync(SEED_PATH, "utf8")).not.toContain("export E2E_SESSION");
  });
});

describe("EBATT-482 seed — invoked-directly guard", () => {
  it("gates main() on process.argv[1] matching this file's own name", () => {
    const source = readFileSync(SEED_PATH, "utf8");
    expect(source).toContain("process.argv[1]");
    expect(source).toContain(
      "/seed-ebatt-482-ai-feedback-e2e(\\.ts)?$/.test(process.argv[1])",
    );
    // --local must stay a hardcoded argv element, never env-derived, so the
    // seed can never be aimed at remote D1.
    expect(source).toContain('"--local"');
    expect(source).not.toMatch(/process\.env\.\w*LOCAL/);
  });
});
