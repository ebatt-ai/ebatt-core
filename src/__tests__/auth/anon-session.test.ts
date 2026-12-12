import { describe, it, expect } from "vitest";
import {
  ANON_COOKIE_NAME,
  ANON_COOKIE_MAX_AGE_SECONDS,
  readAnonCookie,
  generateAnonId,
  buildAnonCookieHeader,
} from "@/lib/auth/anon-session";

describe("readAnonCookie", () => {
  it("returns null when no cookie header is present", () => {
    const req = new Request("https://ebatt.ai/api/v1/ai/chat");
    expect(readAnonCookie(req)).toBeNull();
  });

  it("returns the uuid when a valid anon cookie is present", () => {
    const validUuid = "550e8400-e29b-41d4-a716-446655440000";
    const req = new Request("https://ebatt.ai/api/v1/ai/chat", {
      headers: { Cookie: `${ANON_COOKIE_NAME}=${validUuid}` },
    });
    expect(readAnonCookie(req)).toBe(validUuid);
  });

  it("returns null when the cookie value is malformed (not a uuid)", () => {
    const req = new Request("https://ebatt.ai/api/v1/ai/chat", {
      headers: { Cookie: `${ANON_COOKIE_NAME}=not-a-uuid` },
    });
    expect(readAnonCookie(req)).toBeNull();
  });

  it("returns the uuid when the cookie sits among other cookies", () => {
    const validUuid = "11111111-2222-4333-8444-555555555555";
    const req = new Request("https://ebatt.ai/api/v1/ai/chat", {
      headers: {
        Cookie: `other=foo; ${ANON_COOKIE_NAME}=${validUuid}; trailing=bar`,
      },
    });
    expect(readAnonCookie(req)).toBe(validUuid);
  });
});

describe("generateAnonId", () => {
  it("returns a 36-character UUID v4 string", () => {
    const id = generateAnonId();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("returns a unique value on each call", () => {
    const a = generateAnonId();
    const b = generateAnonId();
    expect(a).not.toBe(b);
  });
});

describe("buildAnonCookieHeader", () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";

  it("includes the cookie name and value", () => {
    const header = buildAnonCookieHeader(id);
    expect(header).toContain(`${ANON_COOKIE_NAME}=${id}`);
  });

  it("includes HttpOnly, Secure, SameSite=Lax, Path=/, and 30-day Max-Age flags", () => {
    const header = buildAnonCookieHeader(id);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("Secure");
    expect(header).toContain("SameSite=Lax");
    expect(header).toContain("Path=/");
    expect(header).toContain(`Max-Age=${ANON_COOKIE_MAX_AGE_SECONDS}`);
    expect(ANON_COOKIE_MAX_AGE_SECONDS).toBe(2592000);
  });
});
