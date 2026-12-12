/**
 * Unit tests for Cloudflare Turnstile server-side verify (EBATT-216 Sprint 4).
 *
 * Tests verifyTurnstileToken in isolation against mocked fetch — covers
 * 4 failure modes + 1 happy-path + optional remoteIp propagation per plan
 * §Verification Contract Sprint 3. Does NOT hit the real Cloudflare endpoint
 * and does NOT exercise the signup route (that's covered by
 * src/__tests__/auth/signup-guards.test.ts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { verifyTurnstileToken } from "@/lib/turnstile/verify";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("verifyTurnstileToken", () => {
  it("happy-path: returns { ok: true } when siteverify success=true", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        success: true,
        hostname: "ebatt.ai",
        challenge_ts: "2026-04-22T00:00:00Z",
      }),
    );
    const r = await verifyTurnstileToken("token", "secret");
    expect(r).toEqual({ ok: true });
  });

  it("non-2xx HTTP: returns http_<status> error code", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response("", { status: 500 }),
    );
    const r = await verifyTurnstileToken("token", "secret");
    expect(r).toEqual({ ok: false, errorCodes: ["http_500"] });
  });

  it("invalid response shape: returns invalid-response-shape", async () => {
    // Missing required `success` field fails Zod safeParse.
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ foo: "bar" }),
    );
    const r = await verifyTurnstileToken("token", "secret");
    expect(r).toEqual({ ok: false, errorCodes: ["invalid-response-shape"] });
  });

  it("success=false: propagates error-codes from siteverify payload", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({
        success: false,
        "error-codes": ["missing-input-secret"],
      }),
    );
    const r = await verifyTurnstileToken("token", "secret");
    expect(r).toEqual({
      ok: false,
      errorCodes: ["missing-input-secret"],
    });
  });

  it("network error: returns network-error when fetch throws", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
      new TypeError("Network failed"),
    );
    const r = await verifyTurnstileToken("token", "secret");
    expect(r).toEqual({ ok: false, errorCodes: ["network-error"] });
  });

  it("appends remoteip to FormData when remoteIp arg is passed", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ success: true }));
    await verifyTurnstileToken("token", "secret", "9.9.9.9");
    const call = fetchSpy.mock.calls[0];
    const body = call[1]?.body as FormData;
    expect(body.get("remoteip")).toBe("9.9.9.9");
    expect(body.get("secret")).toBe("secret");
    expect(body.get("response")).toBe("token");
  });

  it("omits remoteip from FormData when remoteIp arg is absent", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ success: true }));
    await verifyTurnstileToken("token", "secret");
    const call = fetchSpy.mock.calls[0];
    const body = call[1]?.body as FormData;
    expect(body.get("remoteip")).toBeNull();
    expect(body.get("secret")).toBe("secret");
    expect(body.get("response")).toBe("token");
  });
});
