/**
 * EBATT-874 Sprint 6 — the daily Letter of Intent follow-up over real SQLite.
 *
 * `quote_letters` and `lead_releases` are the committed migrations; the manufacturer/vendor tables
 * are minimal shapes the real `resolveVendorForQuote`/`resolveVendorEmail` queries read. Only the
 * provider call is mocked, so every claim, timestamp and attempt count is asserted against the
 * engine. The worker branch is read as source text (the `stub-opennext-types.test.ts` convention);
 * leg 874j proves it live on a Worker.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { insertLetter } from "@/lib/quotes/letter-store";
import { claimVendorEmailRetry } from "@/lib/quotes/letter-email";

const mockSend = vi.fn();
vi.mock("@/lib/comms/resend", () => ({
  sendResendEmail: (...args: unknown[]) => mockSend(...args),
}));

import {
  LETTER_EMAIL_MAX_ATTEMPTS,
  LETTER_REMINDER_CRON,
  retryPendingLetterEmails,
  runLetterFollowups,
  sendLetterReminders,
} from "@/lib/cron/letter-reminder";

let sqlite: SqliteDb;
let db: D1Database;

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

interface LetterOptions {
  authorisedAt?: string;
  endDate?: string | null;
  sentAt?: string | null;
  attempts?: number;
  lastError?: string | null;
  agreedAt?: string | null;
  claimedAt?: string | null;
}

/** The vendor tables the two release queries read, with one active admin manufacturer. */
function createVendorTables(): void {
  sqlite.exec(`
    CREATE TABLE manufacturers (id INTEGER PRIMARY KEY, org_id TEXT);
    INSERT INTO manufacturers (id, org_id) VALUES (42, NULL);
    CREATE TABLE quote_responses (
      id TEXT PRIMARY KEY,
      quote_request_id TEXT NOT NULL,
      manufacturer_id INTEGER NOT NULL,
      status TEXT NOT NULL
    );
    CREATE TABLE manufacturer_users (
      id TEXT PRIMARY KEY,
      manufacturer_id INTEGER NOT NULL,
      email TEXT NOT NULL,
      role TEXT NOT NULL,
      email_verified INTEGER,
      account_status TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now'))
    );
    INSERT INTO manufacturer_users
      (id, manufacturer_id, email, role, email_verified, account_status)
    VALUES ('mu-1', 42, 'win@example.test', 'admin', 1, 'active');
  `);
}

/** SQL literal for the test's own constant values (never a request value). */
const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;
const nullable = (value: string | null | undefined): string =>
  value === null || value === undefined ? "NULL" : lit(value);

/** An accepted response so `resolveVendorForQuote` names manufacturer 42. */
function seedAcceptedResponse(quoteId: string): void {
  sqlite.exec(
    `INSERT INTO quote_responses (id, quote_request_id, manufacturer_id, status)
     VALUES (${lit(`resp-${quoteId}`)}, ${lit(quoteId)}, 42, 'accepted')`,
  );
}

async function seedLetter(quoteId: string, options: LetterOptions = {}): Promise<void> {
  seedAcceptedResponse(quoteId);
  await insertLetter(db, {
    quoteId,
    responseId: `resp-${quoteId}`,
    templateVersion: "loi@1",
    bodyText: `body-${quoteId}`,
    bodySha256: "a".repeat(64),
    signatoryName: "Ada Buyer",
    signatoryTitle: "Procurement Lead",
    authorityConfirmed: true,
    consentTextVersion: "loi-authority@1",
    authorisedAt: options.authorisedAt ?? new Date().toISOString(),
    buyerName: "Ada Buyer",
    buyerCompany: "Buyer Co",
    buyerEmail: "buyer@example.test",
    endDate: options.endDate === undefined ? null : options.endDate,
  });
  sqlite.exec(
    `UPDATE quote_letters
        SET vendor_email_sent_at = ${nullable(options.sentAt)},
            vendor_email_attempts = ${options.attempts ?? 0},
            vendor_email_last_error = ${nullable(options.lastError)},
            vendor_agreed_at = ${nullable(options.agreedAt)},
            vendor_reminder_claimed_at = ${nullable(options.claimedAt)}
      WHERE quote_id = ${lit(quoteId)}`,
  );
}

function letterRow(quoteId: string): Record<string, unknown> {
  return sqlite
    .prepare(`SELECT * FROM quote_letters WHERE quote_id = ${lit(quoteId)}`)
    .all()[0] as Record<string, unknown>;
}

function alertsFor(quoteId: string): number {
  return mockSend.mock.calls.filter(([params]) => {
    const key = (params as { idempotencyKey?: string }).idempotencyKey;
    return key === `loi-vendor-failed/${quoteId}`;
  }).length;
}

/** Wraps a D1Database so a `bind` naming the poison quote throws; everything else stays real. */
function dbFailingFor(source: D1Database, poisonQuoteId: string): D1Database {
  return {
    prepare(sql: string) {
      const statement = source.prepare(sql);
      return {
        bind: (...args: unknown[]) => {
          if (args.includes(poisonQuoteId)) throw new Error("D1 exploded");
          return statement.bind(...args);
        },
      };
    },
  } as unknown as D1Database;
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  createVendorTables();
  sqlite.exec(migrationSql("quote-letters"));
  sqlite.exec(migrationSql("lead-releases"));
  ({ db } = createSqliteD1(sqlite));
  mockSend.mockReset();
  mockSend.mockResolvedValue(true);
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

describe("retryPendingLetterEmails", () => {
  it("should retry a failed letter with fewer than the ceiling attempts", async () => {
    await seedLetter("qr-retry", { attempts: 1, lastError: "send_failed" });

    const result = await retryPendingLetterEmails(db, { RESEND_API_KEY: "test-key" });

    expect(result).toEqual({ attempted: 1, sent: 1 });
    const row = letterRow("qr-retry");
    expect(Number(row.vendor_email_attempts)).toBe(2);
    expect(row.vendor_email_sent_at).not.toBeNull();
    expect(row.vendor_email_last_error).toBeNull();
  });

  it("should skip a letter whose waiting email was already sent", async () => {
    await seedLetter("qr-sent", { sentAt: new Date().toISOString(), attempts: 1 });

    expect(await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" })).toEqual({
      attempted: 0,
      sent: 0,
    });
  });

  it("should stop at the maximum number of attempts", async () => {
    await seedLetter("qr-max", {
      attempts: LETTER_EMAIL_MAX_ATTEMPTS,
      lastError: "send_failed",
    });

    expect(await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" })).toEqual({
      attempted: 0,
      sent: 0,
    });
  });

  it("should pick up a letter with zero attempts (a crash before the first send)", async () => {
    await seedLetter("qr-zero", { attempts: 0 });

    const result = await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" });

    expect(result).toEqual({ attempted: 1, sent: 1 });
    expect(Number(letterRow("qr-zero").vendor_email_attempts)).toBe(1);
  });

  it("should let the compare-and-swap refuse a second claim", async () => {
    await seedLetter("qr-cas", { attempts: 0 });

    expect(await claimVendorEmailRetry(db, "qr-cas", 0)).toBe(true);
    expect(await claimVendorEmailRetry(db, "qr-cas", 0)).toBe(false);
    expect(Number(letterRow("qr-cas").vendor_email_attempts)).toBe(1);
  });

  it("should send a waiting email only once across two runs", async () => {
    await seedLetter("qr-twice", { attempts: 0 });

    const first = await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" });
    const second = await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" });

    expect(first.sent).toBe(1);
    expect(second.sent).toBe(0);
    expect(
      mockSend.mock.calls.filter(
        ([p]) => (p as { idempotencyKey?: string }).idempotencyKey === "loi-waiting/qr-twice",
      ),
    ).toHaveLength(1);
  });

  it("should alert the operator once when the last attempt fails", async () => {
    await seedLetter("qr-final", {
      attempts: LETTER_EMAIL_MAX_ATTEMPTS - 1,
      lastError: "send_failed",
    });
    mockSend.mockResolvedValue(false);

    const result = await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" });

    expect(result).toEqual({ attempted: 1, sent: 0 });
    expect(Number(letterRow("qr-final").vendor_email_attempts)).toBe(LETTER_EMAIL_MAX_ATTEMPTS);
    expect(letterRow("qr-final").vendor_email_sent_at).toBeNull();
    expect(alertsFor("qr-final")).toBe(1);

    await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" });
    expect(alertsFor("qr-final")).toBe(1);
  });

  it("should skip a lapsed letter", async () => {
    const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
    await seedLetter("qr-lapsed", { endDate: yesterday, attempts: 0 });

    expect(await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" })).toEqual({
      attempted: 0,
      sent: 0,
    });
  });

  it("should keep retrying the healthy letters when one letter's query fails", async () => {
    await seedLetter("qr-poison", { attempts: 0 });
    await seedLetter("qr-ok", { attempts: 0 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await retryPendingLetterEmails(dbFailingFor(db, "qr-poison"), {
      RESEND_API_KEY: "k",
    });

    expect(result).toEqual({ attempted: 1, sent: 1 });
    const logged = errorSpy.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(logged).toContainEqual({
      event: "letter_email_retry_failed",
      quoteId: "qr-poison",
      error: "D1 exploded",
    });
    expect(Number(letterRow("qr-ok").vendor_email_attempts)).toBe(1);
  });

  it("should warn and continue when the vendor cannot be resolved", async () => {
    await seedLetter("qr-retry-unresolved", { attempts: 0 });
    await seedLetter("qr-retry-ok", { attempts: 0 });
    sqlite.exec(`DELETE FROM quote_responses WHERE quote_request_id = 'qr-retry-unresolved'`);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await retryPendingLetterEmails(db, { RESEND_API_KEY: "k" })).toEqual({
      attempted: 1,
      sent: 1,
    });

    const warned = warnSpy.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(warned).toContainEqual({
      event: "letter_retry_vendor_unresolved",
      quoteId: "qr-retry-unresolved",
    });
  });
});

describe("sendLetterReminders", () => {
  it("should not remind a letter younger than three days and remind one that is exactly three days old", async () => {
    await seedLetter("qr-soon", {
      authorisedAt: new Date(Date.now() - (2 * DAY_MS + 23 * HOUR_MS)).toISOString(),
      sentAt: new Date().toISOString(),
      attempts: 1,
    });
    await seedLetter("qr-due", {
      authorisedAt: new Date(Date.now() - 3 * DAY_MS).toISOString(),
      sentAt: new Date(Date.now() - (3 * DAY_MS + HOUR_MS)).toISOString(),
      attempts: 1,
    });

    const result = await sendLetterReminders(db, { RESEND_API_KEY: "k" });

    expect(result).toEqual({ reminded: 1 });
    expect(letterRow("qr-soon").vendor_reminder_sent_at).toBeNull();
    expect(letterRow("qr-due").vendor_reminder_sent_at).not.toBeNull();
    expect(letterRow("qr-due").vendor_reminder_claimed_at).not.toBeNull();
    expect(
      mockSend.mock.calls.filter(
        ([p]) => (p as { idempotencyKey?: string }).idempotencyKey === "loi-reminder/qr-due",
      ),
    ).toHaveLength(1);
  });

  it("should send no second reminder", async () => {
    await seedLetter("qr-agreed-later", {
      authorisedAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      sentAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      attempts: 1,
    });
    await sendLetterReminders(db, { RESEND_API_KEY: "k" });
    mockSend.mockClear();

    expect(await sendLetterReminders(db, { RESEND_API_KEY: "k" })).toEqual({ reminded: 0 });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("should not remind an agreed letter, a letter whose waiting email never sent, or a lapsed letter", async () => {
    const fourDaysAgo = new Date(Date.now() - 4 * DAY_MS).toISOString();
    const yesterday = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
    await seedLetter("qr-agreed", {
      authorisedAt: fourDaysAgo,
      sentAt: fourDaysAgo,
      attempts: 1,
      agreedAt: new Date().toISOString(),
    });
    await seedLetter("qr-unsent", { authorisedAt: fourDaysAgo, attempts: 0 });
    await seedLetter("qr-old-lapsed", {
      authorisedAt: fourDaysAgo,
      sentAt: fourDaysAgo,
      attempts: 1,
      endDate: yesterday,
    });

    expect(await sendLetterReminders(db, { RESEND_API_KEY: "k" })).toEqual({ reminded: 0 });
    expect(mockSend).not.toHaveBeenCalled();
  });

  it("should not remind a letter emailed today even when authorised four days ago", async () => {
    await seedLetter("qr-late-retry", {
      authorisedAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      sentAt: new Date().toISOString(),
      attempts: 1,
    });

    expect(await sendLetterReminders(db, { RESEND_API_KEY: "k" })).toEqual({ reminded: 0 });
    expect(
      mockSend.mock.calls.filter(
        ([p]) =>
          (p as { idempotencyKey?: string }).idempotencyKey === "loi-reminder/qr-late-retry",
      ),
    ).toHaveLength(0);
  });

  it("should keep reminding the healthy letters when one letter's query fails", async () => {
    const fourDaysAgo = new Date(Date.now() - 4 * DAY_MS).toISOString();
    await seedLetter("qr-poison", { authorisedAt: fourDaysAgo, sentAt: fourDaysAgo, attempts: 1 });
    await seedLetter("qr-ok", { authorisedAt: fourDaysAgo, sentAt: fourDaysAgo, attempts: 1 });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await sendLetterReminders(dbFailingFor(db, "qr-poison"), {
      RESEND_API_KEY: "k",
    });

    expect(result).toEqual({ reminded: 1 });
    const logged = errorSpy.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(logged).toContainEqual({
      event: "letter_reminder_failed",
      quoteId: "qr-poison",
      error: "D1 exploded",
    });
    expect(letterRow("qr-ok").vendor_reminder_sent_at).not.toBeNull();
  });

  it("should warn and continue when the vendor cannot be resolved", async () => {
    const fourDaysAgo = new Date(Date.now() - 4 * DAY_MS).toISOString();
    await seedLetter("qr-remind-unresolved", {
      authorisedAt: fourDaysAgo,
      sentAt: fourDaysAgo,
      attempts: 1,
    });
    await seedLetter("qr-remind-ok", {
      authorisedAt: fourDaysAgo,
      sentAt: fourDaysAgo,
      attempts: 1,
    });
    sqlite.exec(`DELETE FROM quote_responses WHERE quote_request_id = 'qr-remind-unresolved'`);
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    expect(await sendLetterReminders(db, { RESEND_API_KEY: "k" })).toEqual({ reminded: 1 });

    const warned = warnSpy.mock.calls.map(([entry]) => JSON.parse(String(entry)));
    expect(warned).toContainEqual({
      event: "letter_reminder_vendor_unresolved",
      quoteId: "qr-remind-unresolved",
    });
  });
});

describe("runLetterFollowups", () => {
  it("should do nothing at all when the switch is off", async () => {
    await seedLetter("qr-off", { attempts: 0 });

    expect(await runLetterFollowups(db, { RESEND_API_KEY: "k" }, false)).toEqual({
      retried: 0,
      reminded: 0,
    });
    expect(mockSend).not.toHaveBeenCalled();
    expect(Number(letterRow("qr-off").vendor_email_attempts)).toBe(0);
  });

  it("should retry and remind in one switched-on run, then do neither", async () => {
    await seedLetter("qr-both", {
      authorisedAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      attempts: 0,
    });
    await seedLetter("qr-remind-due", {
      authorisedAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      sentAt: new Date(Date.now() - 4 * DAY_MS).toISOString(),
      attempts: 1,
    });

    const first = await runLetterFollowups(db, { RESEND_API_KEY: "k" }, true);
    expect(first).toEqual({ retried: 1, reminded: 1 });
    const second = await runLetterFollowups(db, { RESEND_API_KEY: "k" }, true);
    expect(second).toEqual({ retried: 0, reminded: 0 });
  });

  it("should expose the cron expression the worker branch reads", () => {
    expect(LETTER_REMINDER_CRON).toBe("0 5 * * *");
  });

  it("should wire the 0 5 branch to the follow-ups with the handler's switch", () => {
    const source = readFileSync(join(process.cwd(), "src/worker-entry.ts"), "utf8");

    expect(source).toContain("event.cron === LETTER_REMINDER_CRON");
    expect(source).toContain("runLetterFollowups(");
    expect(source).toContain("env.LETTER_OF_INTENT_ENABLED === 'true'");
  });
});
