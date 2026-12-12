/**
 * EBATT-915: the absent-layer accept stub refuses every call with `commercial_layer_required`,
 * touches no storage and names no `ee/` import. It imports only the `.stub` path (spec amendment A2).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  acceptGenericQuote,
  type AcceptQuoteError,
} from "@/lib/ee-bridge/quotes.stub";
import AcceptedQuotePDF, {
  ACCEPTED_QUOTE_COPY_NOTE,
  type AcceptedQuotePDFProps,
} from "@/lib/ee-bridge/accepted-quote-pdf.stub";
import type { D1Database } from "@/lib/cloudflare-types";
import type { QuoteView } from "@/lib/quotes/quote-types";

const CALLER = { userId: "u1", tenantId: "ebatt" };

/** A db whose every use throws: proves the stub never touches storage. */
function explodingDb(): D1Database {
  return {
    prepare: () => {
      throw new Error("the stub must not touch storage");
    },
  } as unknown as D1Database;
}

describe("src/lib/ee-bridge/quotes.stub", () => {
  it("should refuse a generic q_ id with commercial_layer_required", async () => {
    const result = await acceptGenericQuote(explodingDb(), "q_1111", undefined, CALLER);
    expect(result).toEqual({ ok: false, error: "commercial_layer_required" });
  });

  it("should refuse a legacy id too — the refusal is unconditional", async () => {
    const result = await acceptGenericQuote(
      explodingDb(),
      "11111111-1111-1111-1111-111111111111",
      undefined,
      CALLER,
    );
    expect(result.ok).toBe(false);
  });

  it("should accept the commercial_layer_required literal in its error union", () => {
    const error: AcceptQuoteError = "commercial_layer_required";
    expect(error).toBe("commercial_layer_required");
  });

  it("should name no ee/ import in its own source", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/ee-bridge/quotes.stub.ts"),
      "utf-8",
    );
    expect(source).not.toContain("ee/");
  });
});

describe("src/lib/ee-bridge/accepted-quote-pdf.stub", () => {
  it("should render nothing for a buyer quote view", () => {
    const props: AcceptedQuotePDFProps = {
      quote: {} as QuoteView,
      acceptedAt: null,
    };
    expect(AcceptedQuotePDF(props)).toBeNull();
  });

  it("should export a non-empty commercial-layer copy note", () => {
    expect(typeof ACCEPTED_QUOTE_COPY_NOTE).toBe("string");
    expect(ACCEPTED_QUOTE_COPY_NOTE.length).toBeGreaterThan(0);
  });
});
