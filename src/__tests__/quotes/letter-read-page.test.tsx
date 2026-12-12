/**
 * EBATT-878 Sprint 1 — `/quotes/[id]/letter/read` is the buyer's read-only view of a stored
 * Letter of Intent (operator amendment 1).
 *
 * The stored letter, not the owner switch, is the discriminator: the page never calls
 * `isLetterOfIntentEnabled`, authenticates first, then checks ownership and the letter. It
 * answers 404 for a quote outside the caller's organisation, a `q_` seller, and a quote with no
 * letter; an unauthenticated caller is redirected to sign-in. `redirect`/`notFound` are recording
 * stubs that throw, as in `src/app/admin-catalogue-review/__tests__/page-gate.test.tsx`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
const SESSION_COOKIE = "878-cookie";
const LEGACY_ID = "11111111-1111-1111-1111-111111111111";
const Q_ID = "q_11111111-1111-1111-1111-111111111111";
const LOGIN = `/auth/login?returnTo=%2Fquotes%2F${LEGACY_ID}%2Fletter%2Fread`;

const mocks = vi.hoisted(() => ({
  redirectCalls: [] as string[],
  cookieValue: undefined as string | undefined,
  getSession: vi.fn(),
  loadActorContext: vi.fn(),
  getQuoteViewForActor: vi.fn(),
  getLetterByQuote: vi.fn(),
  first: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    throw new Error(`NEXT_REDIRECT: ${url}`);
  },
  notFound: (): never => {
    const err = new Error(NOT_FOUND_DIGEST) as Error & { digest?: string };
    err.digest = NOT_FOUND_DIGEST;
    throw err;
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (_name: string) =>
      mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
  }),
}));

vi.mock("next/link", () => ({
  default: (props: React.ComponentProps<"a">) => <a {...props} />,
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: (...args: unknown[]) => mocks.getSession(...args),
}));

vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mocks.loadActorContext(...args),
}));

vi.mock("@/lib/quotes/quote-view", () => ({
  getQuoteViewForActor: (...args: unknown[]) => mocks.getQuoteViewForActor(...args),
}));

vi.mock("@/lib/quotes/letter-store", () => ({
  getLetterByQuote: (...args: unknown[]) => mocks.getLetterByQuote(...args),
}));

import LetterReadPage, { dynamic, metadata } from "@/app/quotes/[id]/letter/read/page";

/** The D1 stub: only the legacy ownership read reaches it. */
const DB = {
  prepare: (_sql: string) => ({ bind: () => ({ first: mocks.first }) }),
};
const ACTOR = { org: { id: "org_buyer" }, membershipRole: "member", canSeeCost: false };
const LETTER = {
  authorisedAt: "2026-12-03T10:00:00.000Z",
  templateVersion: "loi@1",
  bodyText: "LETTER OF INTENT\n\nThis is the stored letter body.",
};

function setCloudflareContext(): void {
  (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = { env: { DB } };
}

function callPage(id: string = LEGACY_ID): Promise<React.ReactElement> {
  return LetterReadPage({ params: Promise.resolve({ id }) });
}

beforeEach(() => {
  mocks.redirectCalls.length = 0;
  mocks.cookieValue = undefined;
  mocks.getSession.mockReset();
  mocks.loadActorContext.mockReset();
  mocks.getQuoteViewForActor.mockReset();
  mocks.getLetterByQuote.mockReset();
  mocks.first.mockReset();

  mocks.getSession.mockResolvedValue({
    user: { id: "u_buyer" },
    tenantId: "t1",
    session: { id: "s1" },
  });
  mocks.loadActorContext.mockResolvedValue(ACTOR);
  mocks.getQuoteViewForActor.mockResolvedValue({ viewer: "buyer", status: "accepted" });
  mocks.getLetterByQuote.mockResolvedValue(LETTER);
  mocks.first.mockResolvedValue({ owned: 1 });

  setCloudflareContext();
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT];
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe("EBATT-878 Sprint 1 — buyer letter read page", () => {
  it("8a: no session cookie redirects to sign-in without reading D1", async () => {
    await expect(callPage()).rejects.toThrow(`NEXT_REDIRECT: ${LOGIN}`);
    expect(mocks.redirectCalls).toEqual([LOGIN]);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("8b: an unresolvable session redirects to sign-in", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue(null);

    await expect(callPage()).rejects.toThrow(`NEXT_REDIRECT: ${LOGIN}`);
    expect(mocks.getSession).toHaveBeenCalledWith(SESSION_COOKIE, { DB });
    expect(mocks.getLetterByQuote).not.toHaveBeenCalled();
  });

  it("8c: a legacy caller outside the owning organisation gets 404 before the letter read", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.first.mockResolvedValue(null);

    await expect(callPage()).rejects.toThrow(NOT_FOUND_DIGEST);
    expect(mocks.redirectCalls).toEqual([]);
    expect(mocks.getLetterByQuote).not.toHaveBeenCalled();
  });

  it("8d: a q_ quote whose view is null or a seller gets 404", async () => {
    mocks.cookieValue = SESSION_COOKIE;

    mocks.getQuoteViewForActor.mockResolvedValue(null);
    await expect(callPage(Q_ID)).rejects.toThrow(NOT_FOUND_DIGEST);

    mocks.getQuoteViewForActor.mockResolvedValue({ viewer: "seller", status: "accepted" });
    await expect(callPage(Q_ID)).rejects.toThrow(NOT_FOUND_DIGEST);

    expect(mocks.getLetterByQuote).not.toHaveBeenCalled();
  });

  it("8e: the owning buyer with no stored letter gets 404", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getLetterByQuote.mockResolvedValue(null);

    await expect(callPage()).rejects.toThrow(NOT_FOUND_DIGEST);
  });

  it("8f: the owning buyer with a stored letter sees the body even with the switch off", async () => {
    const original = process.env.LETTER_OF_INTENT_ENABLED;
    delete process.env.LETTER_OF_INTENT_ENABLED;
    try {
      mocks.cookieValue = SESSION_COOKIE;
      const element = await callPage();
      const html = renderToStaticMarkup(element);

      expect(html).toContain("LETTER OF INTENT");
      expect(html).toContain("This is the stored letter body.");
      expect(html).toContain("loi@1");
      expect(html).toContain(`href="/quotes/${LEGACY_ID}"`);
    } finally {
      if (original === undefined) delete process.env.LETTER_OF_INTENT_ENABLED;
      else process.env.LETTER_OF_INTENT_ENABLED = original;
    }
  });

  it("8g: an owning legacy buyer sees the body; the page is dynamic and noindex", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    const element = await callPage();
    const html = renderToStaticMarkup(element);

    expect(html).toContain("LETTER OF INTENT");
    expect(mocks.getLetterByQuote).toHaveBeenCalledWith(DB, LEGACY_ID);
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
