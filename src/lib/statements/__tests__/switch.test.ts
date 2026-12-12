import { describe, it, expect } from "vitest";
import { isVendorStatementsEnabled, VENDOR_STATEMENTS_ENABLED_ENV } from "@/lib/statements/switch";

describe("isVendorStatementsEnabled", () => {
  it("is true only for the exact string \"true\"", () => {
    expect(isVendorStatementsEnabled({ [VENDOR_STATEMENTS_ENABLED_ENV]: "true" })).toBe(true);
  });

  it("is false for every other value and for unset", () => {
    for (const value of ["TRUE", "1", " true", "true ", ""]) {
      expect(isVendorStatementsEnabled({ [VENDOR_STATEMENTS_ENABLED_ENV]: value })).toBe(false);
    }
    expect(isVendorStatementsEnabled({})).toBe(false);
  });
});
