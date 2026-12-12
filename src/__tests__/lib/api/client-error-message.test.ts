import { describe, it, expect } from "vitest";
import { apiErrorMessage } from "@/lib/api/client-error-message";

const AUTH_MSG = "Authentication required. Please log in at https://kereru.example/auth/login";

describe("apiErrorMessage (EBATT-BUGFIX-1520)", () => {
  it("should return error.message from the shipped apiError envelope", () => {
    const body = { success: false, error: { type: "authentication_error", message: AUTH_MSG }, metadata: {} };
    expect(apiErrorMessage(body, 401)).toBe(AUTH_MSG);
  });

  it("should return error when it is a string (legacy routes)", () => {
    expect(apiErrorMessage({ error: "Legacy string" }, 400)).toBe("Legacy string");
  });

  it("should return detail when present", () => {
    expect(apiErrorMessage({ detail: "RFC detail" }, 400)).toBe("RFC detail");
  });

  it("should return a top-level message when present", () => {
    expect(apiErrorMessage({ message: "Top-level message" }, 400)).toBe("Top-level message");
  });

  it("should fall through an empty or whitespace candidate to the next one", () => {
    expect(apiErrorMessage({ error: { message: "   " }, detail: "D" }, 400)).toBe("D");
    expect(apiErrorMessage({ error: "", message: "M" }, 400)).toBe("M");
  });

  it("should trim the returned message", () => {
    expect(apiErrorMessage({ error: { message: "  x  " } }, 400)).toBe("x");
  });

  it("should return the HTTP fallback for an object error with no message", () => {
    expect(apiErrorMessage({ error: { type: "internal_error" } }, 500)).toBe("Request failed (HTTP 500)");
  });

  it.each<[string, unknown]>([
    ["null", null],
    ["undefined", undefined],
    ["a string body", "<html><body>Bad Gateway</body></html>"],
    ["an array body", [1, 2]],
    ["a number body", 42],
    ["a non-string message", { error: { message: 123 } }],
  ])("should return the HTTP fallback for %s without throwing", (_label, body) => {
    expect(apiErrorMessage(body, 502)).toBe("Request failed (HTTP 502)");
  });

  it.each<[string, unknown]>([
    ["envelope", { success: false, error: { type: "authentication_error", message: AUTH_MSG } }],
    ["string error", { error: "Legacy string" }],
    ["detail", { detail: "RFC detail" }],
    ["message", { message: "Top-level message" }],
    ["object error without message", { error: { type: "internal_error" } }],
    ["nested object message", { error: { message: { nested: true } } }],
    ["object detail", { detail: { a: 1 } }],
    ["object message", { message: { a: 1 } }],
    ["null", null],
    ["undefined", undefined],
    ["string body", "<html>"],
    ["array body", [1, 2]],
    ["number body", 42],
  ])("should never return a string containing [object for %s", (_label, body) => {
    const out = apiErrorMessage(body, 500);
    expect(typeof out).toBe("string");
    expect(out.length).toBeGreaterThan(0);
    expect(out).not.toContain("[object");
  });
});
