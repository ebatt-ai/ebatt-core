/**
 * EBATT-855 Sprint 1 (SPEC §5 T1–T4, §8.1): the completion reward over the real `node:sqlite`
 * adapter. `migrationSql("initial-schema")` (0001) is applied because it carries the `credits`
 * table (with its FK to `users`, so one `users` row is seeded) and its triggers; the grant and the
 * read run for real. No mock of the unit under test. T3 uses a `prepare` that throws.
 *
 * The production shape of `credits` is the 0042 rebuild (no FK); the shape here is the 0001 table
 * the grant's explicit column list fits, and the migrated shape is covered by the §8.A e2e.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  INTERVIEW_COMPLETION_REWARD_CREDITS,
  ensureInterviewCompletionReward,
  grantInterviewCompletionReward,
  interviewRewardReference,
  readInterviewCompletionReward,
} from "@/lib/interviews/completion-reward";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";

const USER_ID = "u-respondent-1";
const RESPONDENT_ID = "irsp-1";
const REQUEST_ID = "req-855-1";

interface CreditRow {
  user_id: string;
  credit_type: string;
  credits_granted: number;
  credits_remaining: number;
  expires: number;
  expiry_date: string | null;
  stripe_session_id: string | null;
  stripe_price_id: string | null;
  credits_used: number;
  tenant_id?: string | null;
}

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];
let consoleError: MockInstance;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("initial-schema"));
  db.exec(`
    INSERT INTO users (id, email, email_domain, domain_type)
    VALUES ('${USER_ID}', 'invited@example.com', 'example.com', 'business');
  `);
  ({ db: d1, runs } = createSqliteD1(db));
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  consoleError.mockRestore();
  db.close();
});

const creditRows = (): CreditRow[] =>
  db.prepare(
    `SELECT user_id, credit_type, credits_granted, credits_remaining, expires,
            expiry_date, stripe_session_id, stripe_price_id, credits_used
       FROM credits`,
  ).all() as unknown as CreditRow[];

describe("EBATT-855 — interview completion reward (T1-T4)", () => {
  it("T1: a first grant inserts exactly one promotional 3-credit row", async () => {
    const result = await grantInterviewCompletionReward({
      db: d1, userId: USER_ID, respondentId: RESPONDENT_ID, requestId: REQUEST_ID,
    });

    expect(result).toEqual({ granted: true, failed: false });
    expect(INTERVIEW_COMPLETION_REWARD_CREDITS).toBe(3);
    const rows = creditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: USER_ID,
      credit_type: "promotional",
      credits_granted: 3,
      credits_remaining: 3,
      credits_used: 0,
      expires: 0,
      expiry_date: null,
      stripe_session_id: "interview-reward:irsp-1",
      stripe_price_id: "interview_reward",
    });
    expect(interviewRewardReference(RESPONDENT_ID)).toBe("interview-reward:irsp-1");
  });

  it("T2: a second grant adds no row (the WHERE NOT EXISTS guard)", async () => {
    const input = {
      db: d1, userId: USER_ID, respondentId: RESPONDENT_ID, requestId: REQUEST_ID,
    };
    expect(await grantInterviewCompletionReward(input)).toEqual({ granted: true, failed: false });
    expect(await grantInterviewCompletionReward(input)).toEqual({ granted: false, failed: false });
    expect(creditRows()).toHaveLength(1);
  });

  it("T3: a DB error never throws and logs only the event and requestId", async () => {
    const throwingDb = {
      prepare: () => {
        throw new Error("prepare exploded");
      },
    } as unknown as D1Database;

    const result = await grantInterviewCompletionReward({
      db: throwingDb, userId: USER_ID, respondentId: RESPONDENT_ID, requestId: REQUEST_ID,
    });

    expect(result).toEqual({ granted: false, failed: true });
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = String(consoleError.mock.calls[0][0]);
    expect(logged).toContain("interview_completion_reward_failed");
    expect(logged).toContain(REQUEST_ID);
    expect(logged).not.toContain("invited@example.com");
    expect(logged).not.toContain("Pat Example");
    expect(logged).not.toContain("answer");
  });

  it("T4: the read reports credits_granted, never credits_remaining", async () => {
    expect(await readInterviewCompletionReward(d1, RESPONDENT_ID)).toBeNull();

    await grantInterviewCompletionReward({
      db: d1, userId: USER_ID, respondentId: RESPONDENT_ID, requestId: REQUEST_ID,
    });
    expect(await readInterviewCompletionReward(d1, RESPONDENT_ID)).toBe(3);

    // Spend the row by hand: the reported amount is what was granted, not what is left.
    db.exec("UPDATE credits SET credits_remaining = 0, credits_used = 3");
    expect(await readInterviewCompletionReward(d1, RESPONDENT_ID)).toBe(3);
  });
});

/** A fresh grant input per call: reads the current `d1`, never a stale module constant. */
const grantInput = (database: D1Database = d1) => ({
  db: database, userId: USER_ID, respondentId: RESPONDENT_ID, requestId: REQUEST_ID,
});

const insertRuns = (): RunLog[] => runs.filter((run) => /INSERT INTO credits/.test(run.sql));

describe("EBATT-BUGFIX-2781 — ensureInterviewCompletionReward (E1-E3)", () => {
  it("E1: a missing row grants exactly once and returns 3", async () => {
    expect(await ensureInterviewCompletionReward(grantInput())).toBe(3);
    expect(creditRows()).toHaveLength(1);
    expect(insertRuns()).toHaveLength(1);
  });

  it("E2: an existing row is read without a second INSERT", async () => {
    await grantInterviewCompletionReward(grantInput());
    runs.length = 0;

    expect(await ensureInterviewCompletionReward(grantInput())).toBe(3);
    expect(insertRuns()).toHaveLength(0);
    expect(creditRows()).toHaveLength(1);
  });

  it("E3: a failed grant is swallowed, logs once, and the retry returns null", async () => {
    const throwingDb = {
      prepare: (sql: string) => {
        if (sql.includes("INSERT INTO credits")) throw new Error("insert exploded");
        return d1.prepare(sql);
      },
    } as unknown as D1Database;

    expect(await ensureInterviewCompletionReward(grantInput(throwingDb))).toBeNull();
    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = String(consoleError.mock.calls[0][0]);
    expect(logged).toContain("interview_completion_reward_failed");
    expect(logged).toContain(REQUEST_ID);
    expect(logged).not.toContain("invited@example.com");
    expect(logged).not.toContain("Pat Example");
    expect(logged).not.toContain("answer");
  });
});
