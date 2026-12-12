/**
 * EBATT-686 Sprint 4 — fetchStandardSystemMatches (spec §5 Sprint 4 cases 1–2). `fetch` is
 * stubbed with a recorder and restored after each case.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchStandardSystemMatches } from "../matches-client";
import type { StandardSystemMatchesResult } from "../match-types";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

const RESULT: StandardSystemMatchesResult = {
  projectId: "a b/1",
  reason: "no_requirement",
  requirement: null,
  market: null,
  totalMatches: 0,
  matches: [],
  totalNoCommonBasis: 0,
  noCommonBasis: [],
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function stubFetch(respond: () => Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return respond();
  }));
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-686 fetchStandardSystemMatches", () => {
  it("1: should GET the encoded matches URL with credentials, no-store and the signal, and return the result", async () => {
    const calls = stubFetch(async () => json(200, { success: true, result: RESULT }));
    const signal = new AbortController().signal;
    const out = await fetchStandardSystemMatches("a b/1", signal);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/v1/standard-systems/matches?projectId=a%20b%2F1");
    expect(calls[0].init).toEqual({ credentials: "include", cache: "no-store", signal });
    expect(out).toEqual({ ok: true, result: RESULT });
  });

  it("2a: should return the server's error message on a 404 envelope", async () => {
    stubFetch(async () => json(404, { success: false, error: { type: "NOT_FOUND", message: "Project not found" } }));
    expect(await fetchStandardSystemMatches("p1")).toEqual({ ok: false, message: "Project not found" });
  });

  it("2b: should fall back to HTTP <status> when the body has no message", async () => {
    stubFetch(async () => new Response("not json", { status: 404 }));
    expect(await fetchStandardSystemMatches("p1")).toEqual({ ok: false, message: "HTTP 404" });
  });

  it("2c: should treat a 200 without success: true as a failure", async () => {
    stubFetch(async () => json(200, { success: false }));
    expect(await fetchStandardSystemMatches("p1")).toEqual({ ok: false, message: "HTTP 200" });
  });

  it("2d: should resolve, not throw, when fetch rejects", async () => {
    stubFetch(async () => {
      throw new Error("boom");
    });
    expect(await fetchStandardSystemMatches("p1")).toEqual({ ok: false, message: "boom" });
  });

  it("2e: should resolve ok: false with a string message when fetch rejects with a non-Error", async () => {
    stubFetch(() => Promise.reject(undefined));
    const out = await fetchStandardSystemMatches("p1");
    expect(out.ok).toBe(false);
    expect(typeof (out as { message: unknown }).message).toBe("string");
  });
});
