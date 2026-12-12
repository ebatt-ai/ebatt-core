/**
 * EBATT-870 Sprint 2 — src/lib/quotes/letter-store.ts over real SQLite (SPEC §4.4-§4.6, plan §12.6).
 * Applies the committed migration to `:memory:` through the D1 adapter from the interview query
 * tests, so the unique quote index, the partial response index and the table default run on a real
 * engine, never a mock. The migration is found by suffix, so a renumber is a rename only.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import { getLetterByQuote, insertLetter, type NewQuoteLetter } from "@/lib/quotes/letter-store";
import type { D1Database } from "@/lib/cloudflare-types";

type Row = Record<string, unknown>;

let sqlite: SqliteDb;
let db: D1Database;

const newLetter = (overrides: Partial<NewQuoteLetter> = {}): NewQuoteLetter => ({
  quoteId: "quote-1",
  responseId: "resp-1",
  templateVersion: "loi@1",
  bodyText: "loi-body",
  bodySha256: "sha-body",
  signatoryName: "Ada Buyer",
  signatoryTitle: "Procurement Lead",
  authorityConfirmed: true,
  consentTextVersion: "loi-authority@1",
  authorisedAt: "2026-12-03T10:00:00Z",
  ...overrides,
});

const countLetters = (): number => {
  const rows = sqlite.prepare("SELECT COUNT(*) AS n FROM quote_letters").all() as Row[];
  return Number(rows[0].n);
};

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("quote-letters"));
  // EBATT-874: the read shape selects the 0118 columns, so the same in-memory db must have them.
  sqlite.exec(migrationSql("lead-releases"));
  ({ db } = createSqliteD1(sqlite));
});

afterEach(() => {
  sqlite.close();
});

describe("insertLetter / getLetterByQuote", () => {
  it("round-trips every field of an explicit-id letter, including the buyer columns", async () => {
    const input: NewQuoteLetter = {
      ...newLetter(),
      id: "letter-explicit",
      buyerName: "Ada Buyer",
      buyerCompany: "Buyer Co",
      buyerEmail: "buyer@example.test",
      buyerAddress: "1 St",
      buyerPhone: "123",
      endDate: "2027-01-02",
    };

    const stored = await insertLetter(db, input);

    expect(stored).toMatchObject(input);
    expect(stored.authorityConfirmed).toBe(true);
    expect(stored.responseId).toBe("resp-1");
    expect(stored.vendorEmailAttempts).toBe(0);
    expect(stored.vendorAgreedAt).toBeNull();
    expect(await getLetterByQuote(db, input.quoteId)).toEqual(stored);
  });

  it("stores null buyer fields and the defaulted notification state when omitted", async () => {
    const stored = await insertLetter(db, newLetter({ quoteId: "quote-no-buyer" }));

    expect(stored.buyerName).toBeNull();
    expect(stored.buyerCompany).toBeNull();
    expect(stored.buyerEmail).toBeNull();
    expect(stored.buyerAddress).toBeNull();
    expect(stored.buyerPhone).toBeNull();
    expect(stored.endDate).toBeNull();
    expect(stored.vendorEmailAttempts).toBe(0);
    expect(stored.vendorEmailSentAt).toBeNull();
    expect(stored.docRegisterId).toBeNull();
  });

  it("generates a UUID when no id is supplied and reads it back", async () => {
    const input = newLetter({ quoteId: "quote-uuid" });

    const stored = await insertLetter(db, input);

    expect(stored.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(stored.id).toHaveLength(36);
    expect((await getLetterByQuote(db, "quote-uuid"))?.id).toBe(stored.id);
  });

  it("keeps the first letter when two different bodies are inserted for one quote", async () => {
    const first = await insertLetter(db, newLetter({ id: "letter-first", bodyText: "loi-body-1" }));

    const second = await insertLetter(
      db,
      newLetter({ id: "letter-second", bodyText: "loi-body-2", signatoryName: "Other Buyer" }),
    );

    expect(second).toEqual(first);
    expect(second.id).toBe("letter-first");
    expect(second.bodyText).toBe("loi-body-1");
    expect(countLetters()).toBe(1);
  });

  it("stores a null responseId as NULL, not the string \"null\"", async () => {
    const stored = await insertLetter(db, newLetter({ quoteId: "q_quote-1", responseId: null }));

    expect(stored.responseId).toBeNull();
    expect((await getLetterByQuote(db, "q_quote-1"))?.responseId).toBeNull();
  });

  it("returns null for a quote with no letter", async () => {
    expect(await getLetterByQuote(db, "quote-absent")).toBeNull();
  });
});

describe("migration shape", () => {
  it("creates the 12 columns and both indexes from a fresh database", () => {
    const fresh = openSqlite(":memory:");
    try {
      fresh.exec(migrationSql("quote-letters"));

      const columns = (fresh.prepare("PRAGMA table_info(quote_letters)").all() as Row[]).map(
        (row) => row.name,
      );
      expect(columns).toEqual([
        "id",
        "quote_id",
        "response_id",
        "template_version",
        "body_text",
        "body_sha256",
        "signatory_name",
        "signatory_title",
        "authority_confirmed",
        "consent_text_version",
        "authorised_at",
        "created_at",
      ]);

      const indexes = fresh.prepare("PRAGMA index_list(quote_letters)").all() as Row[];
      const quoteIndex = indexes.find((row) => row.name === "idx_quote_letters_quote");
      const responseIndex = indexes.find((row) => row.name === "idx_quote_letters_response");
      expect(quoteIndex?.unique).toBe(1);
      expect(responseIndex?.partial).toBe(1);

      const responseColumns = (
        fresh.prepare("PRAGMA index_info(idx_quote_letters_response)").all() as Row[]
      ).map((row) => row.name);
      expect(responseColumns).toEqual(["response_id"]);
    } finally {
      fresh.close();
    }
  });

  it("defaults authority_confirmed to 0", async () => {
    sqlite.exec(
      `INSERT INTO quote_letters
         (id, quote_id, template_version, body_text, body_sha256,
          signatory_name, signatory_title, consent_text_version, authorised_at)
       VALUES ('letter-default', 'quote-default', 'loi@1', 'loi-body', 'sha-body',
               'Ada Buyer', 'Procurement Lead', 'loi-authority@1', '2026-12-03T10:00:00Z')`,
    );

    const stored = await getLetterByQuote(db, "quote-default");
    expect(stored?.authorityConfirmed).toBe(false);
  });
});
