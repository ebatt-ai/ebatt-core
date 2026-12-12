/**
 * EBATT-878 Sprint 3 — the losing-bidder outcome notice.
 *
 * Real SQLite via `openSqlite` + `createSqliteD1`, with the real `resolveVendorEmail`; only the
 * Resend sender is mocked. The tests prove the outcome-only content, the rejected-manufacturer
 * query (including the accepted-manufacturer exclusion), the per-recipient failure handling and
 * the never-throwing contract, and that no log line carries an email address.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1 } from "../interviews/helpers/sqlite-d1";
import {
  buildLosingBidderEmail,
  sendLosingBidderNotices,
} from "@/lib/quotes/letter-bidder-notice";

const mockSend = vi.fn();
vi.mock("@/lib/comms/resend", () => ({
  sendResendEmail: (...args: unknown[]) => mockSend(...args),
}));

const Q = "q_878-notice";
const MFR_ACCEPTED = 1;
const MFR_LOSER = 2;
const MFR_NOCONTACT = 3;
const LOSER_EMAIL = "loser@example.invalid";

interface SeedResponse {
  manufacturerId: number;
  status: string;
  reviewedAt?: string;
}

function makeDb(responses: SeedResponse[], contacts: { manufacturerId: number; email: string }[]): {
  db: D1Database;
  handle: SqliteDb;
} {
  const handle = openSqlite(":memory:");
  handle.exec(`
    CREATE TABLE quote_responses (
      quote_request_id TEXT NOT NULL,
      manufacturer_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      reviewed_at TEXT
    );
    CREATE TABLE manufacturer_users (
      email TEXT NOT NULL,
      manufacturer_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      account_status TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  for (const row of responses) {
    handle.exec(
      `INSERT INTO quote_responses (quote_request_id, manufacturer_id, status, reviewed_at)
       VALUES ('${Q}', ${row.manufacturerId}, '${row.status}', ${row.reviewedAt === undefined ? "NULL" : `'${row.reviewedAt}'`})`,
    );
  }
  for (const contact of contacts) {
    handle.exec(
      `INSERT INTO manufacturer_users (email, manufacturer_id, role, account_status)
       VALUES ('${contact.email}', ${contact.manufacturerId}, 'admin', 'active')`,
    );
  }
  const { db } = createSqliteD1(handle);
  return { db, handle };
}

/** A D1 wrapper whose bind() throws when the poison manufacturer id is bound. */
function dbFailingFor(source: D1Database, poisonManufacturerId: number): D1Database {
  return {
    prepare(sql: string): D1PreparedStatement {
      const statement = source.prepare(sql);
      return {
        bind(...args: unknown[]): D1PreparedStatement {
          if (args.includes(poisonManufacturerId)) throw new Error("D1 exploded");
          return statement.bind(...args);
        },
        first: () => statement.first(),
        all: () => statement.all(),
        run: () => statement.run(),
        raw: () => statement.raw(),
      } as unknown as D1PreparedStatement;
    },
  } as unknown as D1Database;
}

function stubRejectingQuery(): D1Database {
  return {
    prepare: () => ({
      bind: () => ({ all: () => Promise.reject(new Error("D1 down")) }),
    }),
  } as unknown as D1Database;
}

function logPayload(spy: { mock: { calls: unknown[][] } }): Record<string, unknown> {
  return JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
}

let warn: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  mockSend.mockResolvedValue(true);
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("buildLosingBidderEmail", () => {
  it("should carry only the outcome, the quote id and the portal link", () => {
    const message = buildLosingBidderEmail(Q);

    expect(message.subject).toBe("Your bid was not selected");
    expect(message.text).toContain("Your bid for this request was not selected.");
    expect(message.text).toContain(Q);
    expect(message.text).toContain(`https://ebatt.ai/manufacturer/portal/rfq/${Q}`);
    for (const body of [message.text, message.html]) {
      for (const forbidden of [
        "Ada Buyer",
        "Buyer Co",
        "buyer@example.test",
        "+61 8 1111 1111",
        "1 Buyer Street",
        "Order",
        "PO",
        "AUD",
        "$",
      ]) {
        expect(body).not.toContain(forbidden);
      }
    }
  });
});

describe("sendLosingBidderNotices", () => {
  it("should send one notice per rejected manufacturer with a contact, excluding the accepted one", async () => {
    const { db } = makeDb(
      [
        { manufacturerId: MFR_ACCEPTED, status: "accepted" },
        { manufacturerId: MFR_ACCEPTED, status: "rejected" },
        { manufacturerId: MFR_LOSER, status: "rejected" },
        { manufacturerId: MFR_NOCONTACT, status: "rejected" },
      ],
      [{ manufacturerId: MFR_LOSER, email: LOSER_EMAIL }],
    );

    const result = await sendLosingBidderNotices(db, Q, { RESEND_API_KEY: "key" });

    expect(result).toEqual({ sent: 1, skipped: 1 });
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({
        to: LOSER_EMAIL,
        subject: "Your bid was not selected",
        idempotencyKey: `loi-loser/${Q}/${MFR_LOSER}`,
      }),
    );
    const payload = logPayload(warn);
    expect(payload).toEqual({ event: "letter_losing_bidder_no_contact", quoteId: Q, manufacturerId: MFR_NOCONTACT });
    for (const spy of [warn, error]) {
      for (const call of spy.mock.calls) {
        expect(String(call[0])).not.toContain("@");
      }
    }
  });

  it("should skip a failed send and a thrown contact lookup, and keep going", async () => {
    mockSend.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { db } = makeDb(
      [
        { manufacturerId: MFR_LOSER, status: "rejected" },
        { manufacturerId: MFR_NOCONTACT, status: "rejected" },
        { manufacturerId: 4, status: "rejected" },
      ],
      [
        { manufacturerId: MFR_LOSER, email: LOSER_EMAIL },
        { manufacturerId: MFR_NOCONTACT, email: "other@example.invalid" },
        { manufacturerId: 4, email: "last@example.invalid" },
      ],
    );
    // The no-contact manufacturer's lookup throws; the next one must still be attempted.
    const poisoned = dbFailingFor(db, MFR_NOCONTACT);

    const result = await sendLosingBidderNotices(poisoned, Q, { RESEND_API_KEY: "key" });

    expect(result).toEqual({ sent: 1, skipped: 2 });
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockSend.mock.calls[1][0]).toMatchObject({
      to: "last@example.invalid",
      idempotencyKey: `loi-loser/${Q}/4`,
    });
    const events = error.mock.calls.map((call: unknown[]) => String(call[0]));
    expect(events.some((line: string) => line.includes("letter_losing_bidder_send_failed"))).toBe(true);
    expect(events.some((line: string) => line.includes("letter_losing_bidder_failed"))).toBe(true);
  });

  it("should return zero counts and not throw when the query fails", async () => {
    const result = await sendLosingBidderNotices(stubRejectingQuery(), Q, { RESEND_API_KEY: "key" });

    expect(result).toEqual({ sent: 0, skipped: 0 });
    const payload = logPayload(error);
    expect(payload.event).toBe("letter_losing_bidder_query_failed");
    expect(payload.quoteId).toBe(Q);
  });

  it("should still notify a manufacturer the buyer pre-rejected before the acceptance", async () => {
    const { db } = makeDb(
      [
        { manufacturerId: MFR_ACCEPTED, status: "accepted" },
        { manufacturerId: MFR_LOSER, status: "rejected", reviewedAt: "2026-01-01 00:00:00" },
      ],
      [{ manufacturerId: MFR_LOSER, email: LOSER_EMAIL }],
    );

    const result = await sendLosingBidderNotices(db, Q, { RESEND_API_KEY: "key" });

    expect(result).toEqual({ sent: 1, skipped: 0 });
    expect(mockSend).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: `loi-loser/${Q}/${MFR_LOSER}` }),
    );
  });

  it("should send nothing for a q_ quote with no rejected responses", async () => {
    const { db } = makeDb([], []);

    const result = await sendLosingBidderNotices(db, Q, { RESEND_API_KEY: "key" });

    expect(result).toEqual({ sent: 0, skipped: 0 });
    expect(mockSend).not.toHaveBeenCalled();
  });
});
