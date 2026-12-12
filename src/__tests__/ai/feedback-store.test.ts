/**
 * EBATT-471 Sprint 2: feedback-store unit tests.
 *
 * Mocked D1 with a bind-recorder — the chat-store mock discards bound args and
 * six of these cases assert bind ORDER. These tests prove the SQL text has the
 * right shape and that tenant scoping lives in the query; they cannot prove
 * SQLite accepts the statements. That is spec §8.A RA-5..RA-8 (Sprint 5).
 */
import { describe, it, expect, vi } from "vitest";
import {
  findOwnedMessage,
  listToolResultsForTurn,
  upsertMessageFeedback,
  deleteMessageFeedback,
  listThreadFeedbackForUser,
  type AiMessageFeedbackRow,
} from "@/lib/ai/feedback-store";
import type { D1Database } from "@/lib/cloudflare-types";

const T = "tenant-x";
const U = "user-1";
const TH = "th-1";
const M = "msg-1";

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface Recorded {
  sql: string;
  args: unknown[];
}

function mockDb(
  handlers: {
    first?: (sql: string) => unknown;
    all?: (sql: string) => unknown;
    runChanges?: number;
  } = {},
) {
  const calls: Recorded[] = [];
  const prepare = vi.fn((sql: string) => ({
    bind: vi.fn((...args: unknown[]) => {
      calls.push({ sql, args });
      return {
        first: vi.fn(async () => handlers.first?.(sql) ?? null),
        all: vi.fn(async () => handlers.all?.(sql) ?? { results: undefined }),
        run: vi.fn(async () => ({ meta: { changes: handlers.runChanges ?? 1 } })),
      };
    }),
  }));
  const db = { prepare } as unknown as D1Database;
  return { db, calls, prepare };
}

function feedbackRow(
  overrides: Partial<AiMessageFeedbackRow> = {},
): AiMessageFeedbackRow {
  return {
    id: "fb-1",
    tenant_id: T,
    user_id: U,
    thread_id: TH,
    message_id: M,
    vote: 1,
    qualifier: null,
    comment: null,
    model_id: null,
    surfaced_manufacturers_json: null,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
    ...overrides,
  };
}

const upsertInput = {
  tenantId: T,
  userId: U,
  threadId: TH,
  messageId: M,
  vote: 1 as const,
  qualifier: "great" as const,
  comment: "clear",
  modelId: "claude-haiku-4-5-20251001",
  surfacedManufacturersJson: '["acme"]',
};

describe("feedback-store", () => {
  it("should scope findOwnedMessage in the SQL, binding (messageId, tenantId, userId) and joining ai_threads", async () => {
    const { db, calls } = mockDb();

    await findOwnedMessage(db, T, U, M);

    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual([M, T, U]);
    expect(calls[0].sql).toContain("JOIN ai_threads");
    expect(calls[0].sql).toContain("t.tenant_id = ?");
    expect(calls[0].sql).toContain("t.user_id = ?");
  });

  it("should return null from findOwnedMessage when the message is absent or foreign", async () => {
    const { db } = mockDb({ first: () => null });

    await expect(findOwnedMessage(db, T, U, M)).resolves.toBeNull();
  });

  it("should upsert with exactly one statement using ON CONFLICT(message_id, user_id) DO UPDATE", async () => {
    const { db, calls, prepare } = mockDb({ first: () => feedbackRow() });

    await upsertMessageFeedback(db, upsertInput);

    expect(prepare).toHaveBeenCalledTimes(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("ON CONFLICT(message_id, user_id) DO UPDATE");
    expect(calls[0].sql).toContain("RETURNING *");
  });

  it("should refresh updated_at in the DO UPDATE SET list because the column DEFAULT fires on INSERT only", async () => {
    const { db, calls } = mockDb({ first: () => feedbackRow() });

    await upsertMessageFeedback(db, upsertInput);

    expect(calls[0].sql).toContain("updated_at = unixepoch()");
  });

  it("should bind 10 upsert values with a generated UUID first, in column order", async () => {
    const { db, calls } = mockDb({ first: () => feedbackRow() });

    await upsertMessageFeedback(db, upsertInput);

    const args = calls[0].args;
    expect(args).toHaveLength(10);
    expect(String(args[0])).toMatch(UUID_V4);
    expect(args.slice(1)).toEqual([
      T,
      U,
      TH,
      M,
      1,
      "great",
      "clear",
      "claude-haiku-4-5-20251001",
      '["acme"]',
    ]);
  });

  it("should throw an error naming the message id when the upsert returns no row", async () => {
    const { db } = mockDb({ first: () => null });

    await expect(upsertMessageFeedback(db, upsertInput)).rejects.toThrow(M);
  });

  it("should delete scoped by (messageId, userId) and report whether a row changed", async () => {
    const deleted = mockDb({ runChanges: 1 });
    await expect(deleteMessageFeedback(deleted.db, U, M)).resolves.toBe(true);
    expect(deleted.calls[0].args).toEqual([M, U]);
    expect(deleted.calls[0].sql).toContain("user_id = ?");

    const missing = mockDb({ runChanges: 0 });
    await expect(deleteMessageFeedback(missing.db, U, M)).resolves.toBe(false);
  });

  it("should list thread feedback filtered by f.user_id and joined on tenant+user, returning [] when results is undefined", async () => {
    const empty = mockDb();
    await expect(
      listThreadFeedbackForUser(empty.db, T, U, TH),
    ).resolves.toEqual([]);
    expect(empty.calls[0].args).toEqual([TH, U, T, U]);
    expect(empty.calls[0].sql).toContain("JOIN ai_threads");
    expect(empty.calls[0].sql).toContain("f.user_id = ?");
    expect(empty.calls[0].sql).toContain("t.tenant_id = ?");

    const rows = [feedbackRow()];
    const populated = mockDb({ all: () => ({ results: rows }) });
    await expect(
      listThreadFeedbackForUser(populated.db, T, U, TH),
    ).resolves.toEqual(rows);
  });

  // EBATT-479 Sprint 1 — turn_index projection + listToolResultsForTurn.
  // Same limitation as the cases above: the mock records SQL text and bound
  // args, it does not execute SQLite. These pin query SHAPE and BIND ORDER
  // only; that the statement parses and selects the right rows is proven by
  // EBATT-479 §8.A RA-3 (Sprint 6), not here.

  it("should project turn_index in findOwnedMessage without disturbing its tenant/user scoping or binds", async () => {
    const { db, calls } = mockDb();

    await findOwnedMessage(db, T, U, M);

    expect(calls[0].sql).toContain("m.turn_index");
    expect(calls[0].sql).toContain("t.tenant_id = ?");
    expect(calls[0].sql).toContain("t.user_id = ?");
    expect(calls[0].args).toEqual([M, T, U]);
  });

  it("should select only role 'tool' rows above the anchor turn_index", async () => {
    const { db, calls } = mockDb();

    await listToolResultsForTurn(db, TH, 4);

    expect(calls[0].sql).toContain("thread_id = ?");
    expect(calls[0].sql).toContain("role = 'tool'");
    expect(calls[0].sql).toContain("turn_index > ?");
  });

  it("should bound the scan with a subquery for the next non-tool turn_index (SQL shape only — the mock does not execute SQLite)", async () => {
    const { db, calls } = mockDb();

    await listToolResultsForTurn(db, TH, 4);

    expect(calls[0].sql).toContain("COALESCE(MIN(turn_index)");
    expect(calls[0].sql).toContain("role <> 'tool'");
    expect(calls[0].sql).toContain("ORDER BY turn_index ASC");
    expect(calls[0].sql).toContain("LIMIT 50");
  });

  it("should drop null and empty tool_results_json values, preserving row order", async () => {
    const { db } = mockDb({
      all: () => ({
        results: [
          { tool_results_json: "a" },
          { tool_results_json: null },
          { tool_results_json: "" },
          { tool_results_json: "b" },
        ],
      }),
    });

    await expect(listToolResultsForTurn(db, TH, 4)).resolves.toEqual([
      "a",
      "b",
    ]);
  });

  it("should return [] for a turn with no tool rows, including when results is undefined", async () => {
    const undef = mockDb();
    await expect(listToolResultsForTurn(undef.db, TH, 4)).resolves.toEqual([]);

    const empty = mockDb({ all: () => ({ results: [] }) });
    await expect(listToolResultsForTurn(empty.db, TH, 4)).resolves.toEqual([]);
  });

  it("should bind (threadId, turnIndex, threadId, turnIndex) in that order", async () => {
    const { db, calls } = mockDb();

    await listToolResultsForTurn(db, TH, 4);

    expect(calls[0].args).toEqual([TH, 4, TH, 4]);
  });
});
