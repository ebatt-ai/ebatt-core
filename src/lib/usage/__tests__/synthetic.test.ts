/**
 * EBATT-883 Sprint 1: the synthetic-request marker. Every branch of isSyntheticRequest:
 * the x-ebatt-synthetic header (exact, absent, non-"1" and whitespace-padded) and the
 * ebatt-ra- user-agent prefix (exact, uppercase and another agent).
 */
import { describe, it, expect } from "vitest";

import {
  SYNTHETIC_HEADER,
  SYNTHETIC_USER_AGENT_PREFIX,
  isSyntheticRequest,
} from "@/lib/usage/synthetic";

/** A header reader returning the given values, so trims and casing are exact. */
function headers(values: Record<string, string>): Pick<Headers, "get"> {
  return {
    get(name: string): string | null {
      return values[name.toLowerCase()] ?? null;
    },
  };
}

describe("isSyntheticRequest", () => {
  it("is true for the synthetic header set to 1", () => {
    expect(isSyntheticRequest(headers({ [SYNTHETIC_HEADER]: "1" }))).toBe(true);
  });

  it("is false for the synthetic header set to 0", () => {
    expect(isSyntheticRequest(headers({ [SYNTHETIC_HEADER]: "0" }))).toBe(false);
  });

  it("is false when the synthetic header is absent", () => {
    expect(isSyntheticRequest(headers({}))).toBe(false);
  });

  it("trims a whitespace-padded header value before comparing", () => {
    expect(isSyntheticRequest(headers({ [SYNTHETIC_HEADER]: " 1 " }))).toBe(true);
    expect(isSyntheticRequest(headers({ [SYNTHETIC_HEADER]: " 0 " }))).toBe(false);
  });

  it("is true for a user agent starting with the probe prefix", () => {
    expect(isSyntheticRequest(headers({ "user-agent": `${SYNTHETIC_USER_AGENT_PREFIX}1-probe` }))).toBe(
      true,
    );
  });

  it("matches the user-agent prefix case-insensitively", () => {
    expect(isSyntheticRequest(headers({ "user-agent": "EBATT-RA-9-PROBE" }))).toBe(true);
  });

  it("is false for an ordinary browser user agent", () => {
    expect(isSyntheticRequest(headers({ "user-agent": "Mozilla/5.0" }))).toBe(false);
  });

  it("is false when no user agent is sent", () => {
    expect(isSyntheticRequest(headers({}))).toBe(false);
  });

  it("accepts a real Headers instance for both markers", () => {
    expect(isSyntheticRequest(new Headers({ [SYNTHETIC_HEADER]: "1" }))).toBe(true);
    expect(isSyntheticRequest(new Headers({ "user-agent": "ebatt-ra-3-probe" }))).toBe(true);
  });
});
