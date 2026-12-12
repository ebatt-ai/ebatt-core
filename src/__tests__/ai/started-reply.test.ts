/**
 * EBATT-792 Sprint 1 — the started-reply counter helper.
 *
 * Proves begin increments once and is best-effort (a failed prepare logs, never throws), release
 * decrements once with a `settled` guard and a zero-clamp, the abort classifier keeps a cancel
 * counted, and `releaseOnStreamError` (streamText's stream-level callback, amendment 1) schedules
 * the release only for a non-abort error.
 *
 * Case 7 runs the PRODUCTION `RELEASE_PENDING_SQL` on real SQLite (`node:sqlite`), so a wrong clamp
 * fails here rather than only string-matching.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  BEGIN_PENDING_SQL,
  RELEASE_PENDING_SQL,
  beginStartedReply,
  releaseOnStreamError,
  releaseStartedReply,
  shouldReleaseOnError,
} from "@/lib/ai/started-reply";

const { mockSchedule } = vi.hoisted(() => ({ mockSchedule: vi.fn() }));
vi.mock("@/lib/schedule-background", () => ({ scheduleBackground: mockSchedule }));

type Row = Record<string, unknown>;
/** node:sqlite statements execute on `all(...params)`; the local helper types only sourceSQL/all(). */
type BindableStatement = { all(...params: unknown[]): Row[] };

interface StatementCall {
  sql: string;
  binds: unknown[];
}

function makeDb(runImpl: () => Promise<unknown> = async () => ({ success: true })) {
  const statements: StatementCall[] = [];
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        statements.push({ sql, binds });
        return { run: vi.fn(runImpl) };
      },
    })),
  } as unknown as D1Database;
  return { db, statements };
}

const threadId = "th-792";
const requestId = "req-792";

beforeEach(() => {
  mockSchedule.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EBATT-792 — beginStartedReply", () => {
  it("case 5a: should issue exactly one increment for the thread and mark the token begun", async () => {
    const { db, statements } = makeDb();
    const state = await beginStartedReply(db, threadId, requestId);

    expect(statements).toEqual([{ sql: BEGIN_PENDING_SQL, binds: [threadId] }]);
    expect(BEGIN_PENDING_SQL).toContain("pending_turns = pending_turns + 1");
    expect(state).toMatchObject({ threadId, requestId, begun: true, settled: false });
  });

  it("case 5b: should log one count error and resolve with begun=false when prepare throws", async () => {
    const db = { prepare: vi.fn(() => { throw new Error("no prepare"); }) } as unknown as D1Database;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const state = await beginStartedReply(db, threadId, requestId);

    expect(state.begun).toBe(false);
    expect(state.settled).toBe(false);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toMatchObject({
      event: "chat_started_reply_count_error",
      phase: "begin",
      requestId,
      threadId,
      error: "no prepare",
    });
  });
});

describe("EBATT-792 — releaseStartedReply", () => {
  it("case 6a: should issue exactly one clamp release for the thread only", async () => {
    const { db, statements } = makeDb();
    const state = await beginStartedReply(db, threadId, requestId);
    statements.length = 0;

    await releaseStartedReply(state);
    await releaseStartedReply(state); // settled guard

    expect(statements).toEqual([{ sql: RELEASE_PENDING_SQL, binds: [threadId] }]);
    expect(RELEASE_PENDING_SQL).toContain("CASE WHEN pending_turns > 0");
    expect(state.settled).toBe(true);
  });

  it("case 6b: should issue no query for null or a not-begun token", async () => {
    const { db, statements } = makeDb();
    const notBegun = { db, threadId, requestId, begun: false, settled: false };

    await releaseStartedReply(null);
    await releaseStartedReply(notBegun);

    expect(notBegun.settled).toBe(false);
    expect(statements).toEqual([]);
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("case 6c: should log one release count error and resolve when run throws", async () => {
    let runs = 0;
    const { db } = makeDb(async () => {
      runs += 1;
      if (runs === 1) return { success: true };
      throw new Error("d1 down");
    });
    const state = await beginStartedReply(db, threadId, requestId);
    expect(state.begun).toBe(true);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(releaseStartedReply(state)).resolves.toBeUndefined();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toMatchObject({
      event: "chat_started_reply_count_error",
      phase: "release",
      requestId,
      threadId,
      error: "d1 down",
    });
  });
});

describe("EBATT-792 — the production release SQL on real SQLite", () => {
  let db: SqliteDb;
  beforeEach(() => {
    db = openSqlite(":memory:");
    db.exec("CREATE TABLE ai_threads (id TEXT PRIMARY KEY, pending_turns INTEGER NOT NULL DEFAULT 0)");
    db.exec("INSERT INTO ai_threads (id, pending_turns) VALUES ('a', 1), ('b', 0)");
  });
  afterEach(() => db.close());

  const release = (id: string): Row[] =>
    (db.prepare(RELEASE_PENDING_SQL) as unknown as BindableStatement).all(id);
  const pending = (id: string): Row[] =>
    (db.prepare("SELECT pending_turns FROM ai_threads WHERE id = ?") as unknown as BindableStatement)
      .all(id);

  it("case 7: should decrement 1 to 0 and clamp 0 at 0 (never -1)", () => {
    release("a");
    release("b");

    expect(pending("a")).toEqual([{ pending_turns: 0 }]);
    expect(pending("b")).toEqual([{ pending_turns: 0 }]);
  });
});

describe("EBATT-792 — error classification", () => {
  it("case 8a: should release for a plain, provider or retry error", () => {
    expect(shouldReleaseOnError(new Error("provider down"))).toBe(true);
    expect(shouldReleaseOnError({ name: "AI_APICallError", statusCode: 500 })).toBe(true);
    expect(shouldReleaseOnError({ lastError: { name: "RetryError" } })).toBe(true);
  });

  it("case 8b: should keep the unit for every abort shape", () => {
    expect(shouldReleaseOnError({ name: "AbortError" })).toBe(false);
    expect(shouldReleaseOnError({ code: "ABORT_ERR" })).toBe(false);
    expect(shouldReleaseOnError({ lastError: { name: "AbortError" } })).toBe(false);
    expect(shouldReleaseOnError({ cause: { code: "ABORT_ERR" } })).toBe(false);
  });

  it("case 8c: stream-level onError schedules only a non-abort release and returns undefined", async () => {
    const { db } = makeDb();
    const state = await beginStartedReply(db, threadId, requestId);
    const onError = releaseOnStreamError(state);

    expect(onError({ error: new Error("provider down") })).toBeUndefined();
    expect(mockSchedule).toHaveBeenCalledTimes(1);
    expect(mockSchedule.mock.calls[0][1]).toBe("chat_started_reply_release_failed");

    const abort = Object.assign(new Error("aborted"), { name: "AbortError" });
    expect(onError({ error: abort })).toBeUndefined();
    expect(onError({ error: { code: "ABORT_ERR" } })).toBeUndefined();
    expect(onError({ error: { cause: { name: "AbortError" } } })).toBeUndefined();
    expect(mockSchedule).toHaveBeenCalledTimes(1);
  });

  it("case 8d: releaseOnStreamError(null) never throws and an abort schedules nothing", () => {
    const onError = releaseOnStreamError(null);

    expect(onError({ error: { name: "AbortError" } })).toBeUndefined();
    expect(mockSchedule).not.toHaveBeenCalled();
  });
});
