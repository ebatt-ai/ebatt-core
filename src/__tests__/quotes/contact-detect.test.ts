import { describe, expect, it } from "vitest";
import { findContactDetail } from "@/lib/quotes/contact-detect";

describe("findContactDetail", () => {
  it.each([
    ["mail ada@example.com", "email"],
    ["Email ada@example.com for the spec", "email"],
    ["call +64 21 123 4567", "phone"],
    ["021 123 4567", "phone"],
    ["(04) 555 1234", "phone"],
    ["555-1234", "phone"],
    ["0211234567", "phone"],
  ] as const)("detects %s as %s", (text, kind) => {
    expect(findContactDetail(text)).toBe(kind);
  });

  it.each([
    "48V VRLA battery",
    "200 Ah capacity",
    "quantity 48-200",
    "quantity 48-200 units",
    "2026-12-03 delivery",
    "48V 200Ah",
    "",
  ])("returns null for clean text %s", (text) => {
    expect(findContactDetail(text)).toBeNull();
  });

  it("returns null for null and undefined", () => {
    expect(findContactDetail(null)).toBeNull();
    expect(findContactDetail(undefined)).toBeNull();
  });
});
