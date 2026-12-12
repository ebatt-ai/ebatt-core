/**
 * EBATT-874 Sprint 4 (builders) + Sprint 6 (send, record and alert) — the Letter of Intent email
 * module.
 *
 * Each message is built from the quote id only. The vendor messages must carry the link and no
 * clause text, letter body or contact detail; a hostile id must not reach the markup raw. The
 * send/record tests run the real SQL against `:memory:` and mock only the provider call, so the
 * recorded columns are asserted, not the network.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { insertLetter } from "@/lib/quotes/letter-store";

const mockSend = vi.fn();
vi.mock("@/lib/comms/resend", () => ({
  sendResendEmail: (...args: unknown[]) => mockSend(...args),
}));

import { LETTER_CLAUSE_7 } from "@/lib/quotes/letter-of-intent";
import {
  LETTER_EMAIL_MAX_ATTEMPTS,
  alertVendorEmailFailed,
  alertVendorEmailMissing,
  buildBuyerConfirmationEmail,
  buildVendorEmailFailedAlert,
  buildVendorEmailMissingAlert,
  buildVendorReminderEmail,
  buildVendorWaitingEmail,
  recordVendorEmailAttempt,
  sendAuthorisedLetterNotices,
} from "@/lib/quotes/letter-email";

const QUOTE_ID = "11111111-1111-1111-1111-111111111111";
const VENDOR_PATH = `/quotes/${encodeURIComponent(QUOTE_ID)}/letter/vendor`;

const VENDOR_MESSAGES = [
  ["waiting", buildVendorWaitingEmail(QUOTE_ID)],
  ["reminder", buildVendorReminderEmail(QUOTE_ID)],
] as const;

let sqlite: SqliteDb;
let db: D1Database;

/** One stored letter with all P04 columns, so the notification columns can be updated. */
async function seedLetter(quoteId = QUOTE_ID): Promise<void> {
  await insertLetter(db, {
    quoteId,
    responseId: null,
    templateVersion: "loi@1",
    bodyText: "THE STORED LOI BODY",
    bodySha256: "a".repeat(64),
    signatoryName: "Ada Buyer",
    signatoryTitle: "Procurement Lead",
    authorityConfirmed: true,
    consentTextVersion: "loi-authority@1",
    authorisedAt: "2026-12-03T10:00:00Z",
    buyerName: "Ada Buyer",
    buyerCompany: "Buyer Co",
    buyerEmail: "buyer@example.test",
    endDate: "2027-01-02",
  });
}

/** SQL literal for the test's own constant values (never a request value). */
const lit = (value: string): string => `'${value.replace(/'/g, "''")}'`;

function letterRow(quoteId = QUOTE_ID): Record<string, unknown> {
  return sqlite
    .prepare(`SELECT * FROM quote_letters WHERE quote_id = ${lit(quoteId)}`)
    .all()[0] as Record<string, unknown>;
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("quote-letters"));
  sqlite.exec(migrationSql("lead-releases"));
  ({ db } = createSqliteD1(sqlite));
  mockSend.mockReset();
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

describe("Letter of Intent email builders", () => {
  it("should build the messages with the expected subjects", () => {
    const waiting = buildVendorWaitingEmail(QUOTE_ID);
    const reminder = buildVendorReminderEmail(QUOTE_ID);
    const buyer = buildBuyerConfirmationEmail(QUOTE_ID, true);
    const missing = buildVendorEmailMissingAlert(QUOTE_ID);
    const failed = buildVendorEmailFailedAlert(QUOTE_ID);

    expect(waiting.subject).toBe("A Letter of Intent is waiting for your agreement");
    expect(reminder.subject).toBe("Reminder: agree to clause 7 to open the Letter of Intent");
    expect(buyer.subject).toBe("Your Letter of Intent has been authorised");
    expect(missing.subject).toBe("Letter of Intent blocked: supplier has no email contact");
    expect(failed.subject).toBe("Letter of Intent: supplier email could not be sent");

    for (const message of [waiting, reminder, buyer]) {
      expect(message.text.length).toBeGreaterThan(0);
      expect(message.html.length).toBeGreaterThan(0);
    }
    expect(missing.text.length).toBeGreaterThan(0);
    expect(failed.text).toContain(QUOTE_ID);
    expect(failed.text).toContain("support");
  });

  it("should carry the encoded quote id and the vendor link in both vendor bodies", () => {
    for (const [, message] of VENDOR_MESSAGES) {
      expect(message.text).toContain(VENDOR_PATH);
      expect(message.html).toContain(VENDOR_PATH);
      expect(message.text).toContain("https://ebatt.ai");
      expect(message.html).toContain("https://ebatt.ai");
    }
  });

  it("should carry the quote id in the buyer confirmation and the operator alert", () => {
    expect(buildBuyerConfirmationEmail(QUOTE_ID, true).text).toContain(QUOTE_ID);
    expect(buildBuyerConfirmationEmail(QUOTE_ID, false).html).toContain(QUOTE_ID);
    expect(buildVendorEmailMissingAlert(QUOTE_ID).text).toContain(QUOTE_ID);
  });

  it("should keep clause 7, the letter body and every address out of the vendor messages", () => {
    for (const [name, message] of VENDOR_MESSAGES) {
      expect(message.text, name).not.toContain(LETTER_CLAUSE_7);
      expect(message.html, name).not.toContain(LETTER_CLAUSE_7);
      expect(message.text, name).not.toContain("@");
      expect(message.html, name).not.toContain("@");
      expect(message.text, name).not.toContain("THE STORED LOI BODY");
      expect(message.html, name).not.toContain("THE STORED LOI BODY");
    }
  });

  it("should tell the buyer the truth for each vendor outcome", () => {
    expect(buildBuyerConfirmationEmail(QUOTE_ID, true).text).toContain(
      "The supplier has been notified",
    );
    const failed = buildBuyerConfirmationEmail(QUOTE_ID, false).text;
    expect(failed).toContain("We could not email the supplier yet; we will retry.");
    expect(failed).not.toContain("The supplier has been notified");
  });

  it("should not emit a raw script tag or double quote for a hostile id", () => {
    const hostile = 'x"<script>alert(1)</script>';

    for (const message of [buildVendorWaitingEmail(hostile), buildVendorReminderEmail(hostile)]) {
      expect(message.html).not.toContain("<script>");
      expect(message.html).not.toContain('"');
      expect(message.html).toContain(encodeURIComponent(hostile));
    }
    expect(buildBuyerConfirmationEmail(hostile, true).html).not.toContain("<script>");
    expect(buildBuyerConfirmationEmail(hostile, false).html).not.toContain('"');
  });
});

describe("send and record", () => {
  it("should record a successful first send and the buyer confirmation", async () => {
    await seedLetter();
    mockSend.mockResolvedValue(true);

    const result = await sendAuthorisedLetterNotices(
      db,
      QUOTE_ID,
      "vendor@example.test",
      "buyer@example.test",
      { RESEND_API_KEY: "test-key" },
    );

    expect(result).toEqual({ vendorSent: true, buyerSent: true });
    const row = letterRow();
    expect(Number(row.vendor_email_attempts)).toBe(1);
    expect(row.vendor_email_sent_at).not.toBeNull();
    expect(row.vendor_email_last_error).toBeNull();
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockSend.mock.calls[0][0]).toMatchObject({
      to: "vendor@example.test",
      idempotencyKey: `loi-waiting/${QUOTE_ID}`,
    });
    expect(mockSend.mock.calls[1][0]).toMatchObject({
      to: "buyer@example.test",
      idempotencyKey: `loi-buyer-confirmation/${QUOTE_ID}`,
    });
  });

  it("should record a failed vendor send and tell the buyer it will retry", async () => {
    await seedLetter();
    mockSend.mockImplementation(async (params: { to: string }) =>
      params.to === "vendor@example.test" ? false : true,
    );

    const result = await sendAuthorisedLetterNotices(
      db,
      QUOTE_ID,
      "vendor@example.test",
      "buyer@example.test",
      { RESEND_API_KEY: "test-key" },
    );

    expect(result).toEqual({ vendorSent: false, buyerSent: true });
    const row = letterRow();
    expect(Number(row.vendor_email_attempts)).toBe(1);
    expect(row.vendor_email_sent_at).toBeNull();
    expect(row.vendor_email_last_error).toBe("send_failed");
    const buyerCall = mockSend.mock.calls[1][0] as { text: string };
    expect(buyerCall.text).toContain("We could not email the supplier yet; we will retry.");
    expect(buyerCall.text).not.toContain("The supplier has been notified");
  });

  it("should never overwrite a sent_at with a later failure", async () => {
    await seedLetter();
    await recordVendorEmailAttempt(
      db,
      QUOTE_ID,
      true,
      null,
      new Date("2026-12-03T12:00:00Z"),
    );
    const first = letterRow();
    await recordVendorEmailAttempt(
      db,
      QUOTE_ID,
      false,
      "send_failed",
      new Date("2026-12-04T12:00:00Z"),
    );

    const row = letterRow();
    expect(row.vendor_email_sent_at).toBe(first.vendor_email_sent_at);
    expect(Number(row.vendor_email_attempts)).toBe(2);
    expect(row.vendor_email_last_error).toBe("send_failed");
  });

  it("should return buyerSent false when the buyer send throws, without throwing", async () => {
    await seedLetter();
    mockSend.mockImplementation(async (params: { to: string }) => {
      if (params.to === "buyer@example.test") throw new Error("provider exploded");
      return true;
    });

    const result = await sendAuthorisedLetterNotices(
      db,
      QUOTE_ID,
      "vendor@example.test",
      "buyer@example.test",
      { RESEND_API_KEY: "test-key" },
    );

    expect(result).toEqual({ vendorSent: true, buyerSent: false });
  });

  it("should log a structured error and still send the buyer confirmation when the attempt write fails", async () => {
    mockSend.mockResolvedValue(true);
    const failingDb = {
      prepare: () => {
        throw new Error("D1 exploded");
      },
    } as unknown as D1Database;
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await sendAuthorisedLetterNotices(
      failingDb,
      QUOTE_ID,
      "vendor@example.test",
      "buyer@example.test",
      { RESEND_API_KEY: "test-key" },
    );

    expect(result).toEqual({ vendorSent: true, buyerSent: true });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toEqual({
      event: "letter_vendor_email_record_failed",
      quoteId: QUOTE_ID,
      vendorSent: true,
      error: "D1 exploded",
    });
    expect(mockSend).toHaveBeenCalledTimes(2);
    expect(mockSend.mock.calls[1][0]).toMatchObject({
      to: "buyer@example.test",
      idempotencyKey: `loi-buyer-confirmation/${QUOTE_ID}`,
    });
  });

  it("should send the operator alerts to the default and the configured recipient", async () => {
    mockSend.mockResolvedValue(true);

    expect(await alertVendorEmailMissing(QUOTE_ID, { RESEND_API_KEY: "test-key" })).toBe(true);
    expect(mockSend.mock.calls[0][0]).toMatchObject({
      to: "hello@ebatt.ai",
      subject: "Letter of Intent blocked: supplier has no email contact",
    });
    expect(await alertVendorEmailFailed(QUOTE_ID, {
      RESEND_API_KEY: "test-key",
      adminRecipient: "ops@example.test",
    })).toBe(true);
    expect(mockSend.mock.calls[1][0]).toMatchObject({
      to: "ops@example.test",
      subject: "Letter of Intent: supplier email could not be sent",
    });
    expect(LETTER_EMAIL_MAX_ATTEMPTS).toBe(3);
  });
});
