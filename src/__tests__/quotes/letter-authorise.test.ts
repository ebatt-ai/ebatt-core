/**
 * EBATT-870 Sprint 4 — the pure authorise core.
 *
 * The store is mocked so every case proves the result union and the order of the steps: a refusal
 * returns before the accept callback, the accept runs exactly once, and success stores exactly one
 * row with the same body and hash the preview produced. The renderer and SHA-256 are real; the
 * expected digest is computed with node:crypto, never hard-coded.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import {
  authoriseLetter,
  type AuthoriseLetterInput,
  type LegacyAcceptPayload,
} from "@/lib/quotes/letter-authorise";
import {
  defaultOrder,
  renderLetterOfIntent,
  type LetterChoices,
  type LetterContext,
} from "@/lib/quotes/letter-of-intent";
import type {
  AcceptToken,
  NewQuoteLetter,
  QuoteLetter,
} from "@/lib/quotes/letter-store";

const mockGetLetter = vi.fn();
const mockInsertStatement = vi.fn();
let capturedRow: NewQuoteLetter | null = null;
vi.mock("@/lib/quotes/letter-store", () => ({
  getLetterByQuote: (...args: unknown[]) => mockGetLetter(...args),
  letterInsertStatement: (...args: unknown[]) => mockInsertStatement(...args),
}));

const mockDb = { prepare: vi.fn() };
const NOW = new Date("2026-12-03T12:00:00Z");
const LETTER_DATE = "2026-12-03";

const CONTEXT: LetterContext = {
  quoteId: "11111111-1111-1111-1111-111111111111",
  responseId: "resp-legacy-1",
  buyerNameDefault: "Ada Buyer",
  buyerCompany: "Buyer Co",
  buyerEmail: "buyer@example.test",
  supplierCompany: "EverExceed",
  projectTitle: "Battery purchase",
  deliveryTo: "Perth, Australia",
  quoteReference: "resp-legacy-1",
  quoteDate: "2026-11-15",
  letterDate: LETTER_DATE,
  currency: "AUD",
  goods: [
    { description: "VRLA 12V 100Ah", quantity: 10, unitPrice: 150, lineTotal: 1500 },
  ],
  total: 1500,
  leadTimeDays: 14,
  incoterm: "DAP",
};

function choicesFor(overrides: Partial<LetterChoices> = {}): LetterChoices {
  return {
    endDate: "2027-01-02",
    order: defaultOrder(),
    signatoryName: "Ada Buyer",
    signatoryTitle: "Procurement Lead",
    buyerAddress: "",
    buyerPhone: "",
    ...overrides,
  };
}

function bodyFor(choices: LetterChoices): string {
  return renderLetterOfIntent(CONTEXT, choices);
}

function hashFor(choices: LetterChoices): string {
  return createHash("sha256").update(bodyFor(choices), "utf8").digest("hex");
}

function inputFor(
  choices: LetterChoices,
  overrides: Partial<AuthoriseLetterInput> = {},
): AuthoriseLetterInput {
  return {
    bodySha256: hashFor(choices),
    signatoryName: choices.signatoryName,
    signatoryTitle: choices.signatoryTitle,
    authorityConfirmed: true,
    endDate: choices.endDate,
    order: choices.order,
    buyerAddress: choices.buyerAddress,
    buyerPhone: choices.buyerPhone,
    ...overrides,
  };
}

function storedRow(choices: LetterChoices, bodySha256 = hashFor(choices)) {
  return {
    id: "letter-1",
    quoteId: CONTEXT.quoteId,
    responseId: CONTEXT.responseId,
    templateVersion: "loi@1",
    bodyText: bodyFor(choices),
    bodySha256,
    signatoryName: choices.signatoryName,
    signatoryTitle: choices.signatoryTitle,
    authorityConfirmed: true,
    consentTextVersion: "loi-authority@1",
    authorisedAt: NOW.toISOString(),
  };
}

/** The row the store would read back after the guarded insert (defaults 0118 supplies). */
function storedFrom(row: NewQuoteLetter): QuoteLetter {
  return {
    id: row.id ?? "generated-id",
    quoteId: row.quoteId,
    responseId: row.responseId,
    templateVersion: row.templateVersion,
    bodyText: row.bodyText,
    bodySha256: row.bodySha256,
    signatoryName: row.signatoryName,
    signatoryTitle: row.signatoryTitle,
    authorityConfirmed: row.authorityConfirmed,
    consentTextVersion: row.consentTextVersion,
    authorisedAt: row.authorisedAt,
    buyerName: row.buyerName ?? null,
    buyerCompany: row.buyerCompany ?? null,
    buyerEmail: row.buyerEmail ?? null,
    buyerAddress: row.buyerAddress ?? null,
    buyerPhone: row.buyerPhone ?? null,
    endDate: row.endDate ?? null,
    vendorAgreedAt: null,
    vendorEmailSentAt: null,
    vendorEmailAttempts: 0,
    vendorEmailLastAttemptAt: null,
    vendorEmailLastError: null,
    vendorReminderClaimedAt: null,
    vendorReminderSentAt: null,
    docRegisterId: null,
  };
}

/** An accept that does what the route's callback does: runs the builder with its token then wins. */
function acceptSuccess(token: AcceptToken = 1_700_000_000) {
  return vi.fn(async (build: (value: AcceptToken) => unknown[]) => {
    build(token);
    return { ok: true } as const;
  });
}

beforeEach(() => {
  capturedRow = null;
  mockGetLetter.mockReset().mockImplementation(async () =>
    capturedRow === null ? null : storedFrom(capturedRow),
  );
  mockInsertStatement.mockReset().mockImplementation((_db: unknown, letter: NewQuoteLetter) => {
    capturedRow = letter;
    return { sentinel: true };
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("authoriseLetter", () => {
  it("should refuse an unticked authority box before calling accept", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true });
    const choices = choicesFor();

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices, { authorityConfirmed: false }),
      accept,
      NOW,
    );

    expect(result).toEqual({
      ok: false,
      stage: "refused",
      error: "authority_not_confirmed",
    });
    expect(accept).not.toHaveBeenCalled();
    expect(mockInsertStatement).not.toHaveBeenCalled();
  });

  it("should refuse a blank or whitespace-only name and a blank title", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true });
    const choices = choicesFor();

    for (const overrides of [
      { signatoryName: "" },
      { signatoryName: "   " },
      { signatoryTitle: "" },
      { signatoryTitle: "   " },
    ]) {
      const result = await authoriseLetter(
        mockDb as never,
        CONTEXT,
        inputFor(choices, overrides),
        accept,
        NOW,
      );
      expect(result, JSON.stringify(overrides)).toEqual({
        ok: false,
        stage: "refused",
        error: "missing_signatory",
      });
    }
    expect(accept).not.toHaveBeenCalled();
  });

  it("should refuse a duplicate, out-of-range or short order before calling accept", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true });
    const choices = choicesFor();

    for (const order of [
      [1, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      [0, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
    ]) {
      const result = await authoriseLetter(
        mockDb as never,
        CONTEXT,
        inputFor(choices, { order }),
        accept,
        NOW,
      );
      expect(result, JSON.stringify(order)).toEqual({
        ok: false,
        stage: "refused",
        error: "invalid_order",
      });
    }
    expect(accept).not.toHaveBeenCalled();
  });

  it("should refuse an end date on, before or impossibly after the letter date", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true });
    const choices = choicesFor({ endDate: LETTER_DATE });

    for (const endDate of [LETTER_DATE, "2026-12-02", "2027-02-30"]) {
      const result = await authoriseLetter(
        mockDb as never,
        CONTEXT,
        inputFor(choices, { endDate }),
        accept,
        NOW,
      );
      expect(result, endDate).toEqual({
        ok: false,
        stage: "refused",
        error: "invalid_end_date",
      });
    }
    expect(accept).not.toHaveBeenCalled();
  });

  it("should refuse a stale hash before reading the store or calling accept", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true });
    const choices = choicesFor();

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices, { bodySha256: "0".repeat(64) }),
      accept,
      NOW,
    );

    expect(result).toEqual({ ok: false, stage: "refused", error: "stale_letter" });
    expect(mockGetLetter).not.toHaveBeenCalled();
    expect(accept).not.toHaveBeenCalled();
  });

  it("should compare the posted hash case-insensitively", async () => {
    const accept = acceptSuccess();
    const choices = choicesFor();

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices, { bodySha256: hashFor(choices).toUpperCase() }),
      accept,
      NOW,
    );

    expect(result.ok).toBe(true);
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it("should refuse when a letter already exists for the quote", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: true });
    const choices = choicesFor();
    mockGetLetter.mockResolvedValue(storedRow(choices));

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices),
      accept,
      NOW,
    );

    expect(result).toEqual({
      ok: false,
      stage: "refused",
      error: "already_authorised",
    });
    expect(accept).not.toHaveBeenCalled();
  });

  it("should surface an accept error without storing a letter", async () => {
    const accept = vi.fn().mockResolvedValue({ ok: false, error: "already_accepted" });
    const choices = choicesFor();

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices),
      accept,
      NOW,
    );

    expect(result).toEqual({
      ok: false,
      stage: "accept",
      error: "already_accepted",
    });
    expect(accept).toHaveBeenCalledTimes(1);
    expect(mockInsertStatement).not.toHaveBeenCalled();
  });

  it("should accept once and hand the guarded insert to the batch with the previewed body", async () => {
    const accept = acceptSuccess();
    const choices = choicesFor({ buyerAddress: "1 St", buyerPhone: "123" });
    const hash = hashFor(choices);

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices),
      accept,
      NOW,
    );

    expect(result).toEqual({ ok: true, letter: storedFrom(capturedRow!) });
    expect(result).not.toHaveProperty("legacyAccept");
    expect(accept).toHaveBeenCalledTimes(1);
    expect(mockInsertStatement).toHaveBeenCalledTimes(1);
    expect(mockInsertStatement).toHaveBeenCalledWith(
      mockDb,
      expect.objectContaining({
        id: capturedRow!.id,
        quoteId: CONTEXT.quoteId,
        responseId: CONTEXT.responseId,
        templateVersion: "loi@1",
        bodyText: bodyFor(choices),
        bodySha256: hash,
        signatoryName: "Ada Buyer",
        signatoryTitle: "Procurement Lead",
        authorityConfirmed: true,
        consentTextVersion: "loi-authority@1",
        authorisedAt: NOW.toISOString(),
        buyerName: "Ada Buyer",
        buyerCompany: "Buyer Co",
        buyerEmail: "buyer@example.test",
        buyerAddress: "1 St",
        buyerPhone: "123",
        endDate: choices.endDate,
      }),
      1_700_000_000,
    );
  });

  it("should pass the legacy accept payload through unchanged on success", async () => {
    const choices = choicesFor();
    const payload = {
      acceptedResponse: { id: CONTEXT.responseId, status: "accepted" },
      projectId: "project-legacy-1",
      acceptedAt: 1_700_000_000,
    } as unknown as LegacyAcceptPayload;
    const accept = vi.fn(async (build: (value: AcceptToken) => unknown[]) => {
      build(1_700_000_000);
      return { ok: true as const, legacyAccept: payload };
    });

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices),
      accept,
      NOW,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("expected success");
    expect(result.letter).toEqual(storedFrom(capturedRow!));
    expect(result.legacyAccept).toBe(payload);
  });

  it("should report letter_not_stored when the read-back row is another writer's id", async () => {
    const choices = choicesFor();
    // The guarded insert claims success, but the read-back row has a different id (another
    // writer won the unique quote slot): the accept must surface as letter_not_stored.
    const accept = vi.fn(async (build: (value: AcceptToken) => unknown[]) => {
      build(1_700_000_000);
      return { ok: true } as const;
    });
    mockGetLetter.mockResolvedValueOnce(null).mockResolvedValueOnce(storedRow(choices));

    const result = await authoriseLetter(
      mockDb as never,
      CONTEXT,
      inputFor(choices),
      accept,
      NOW,
    );

    expect(result).toEqual({
      ok: false,
      stage: "accept",
      error: "letter_not_stored",
    });
    expect(accept).toHaveBeenCalledTimes(1);
  });
});
