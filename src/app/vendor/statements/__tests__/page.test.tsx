// @vitest-environment jsdom
/** EBATT-884 Sprint 4: /vendor/statements is dark while the switch is off. Spec case 8. */
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ enabled: false }));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/lib/statements/switch", () => ({
  isVendorStatementsEnabled: () => state.enabled,
}));

vi.mock("@/components/statements/VendorStatementsClient", () => ({
  default: function StubClient() {
    return null;
  },
}));

import VendorStatementsPage from "@/app/vendor/statements/page";

afterEach(() => {
  state.enabled = false;
});

describe("VendorStatementsPage", () => {
  it("throws notFound while the switch is off", () => {
    state.enabled = false;
    expect(() => VendorStatementsPage()).toThrow("NEXT_NOT_FOUND");
  });

  it("renders the client when the switch is on", () => {
    state.enabled = true;
    const element = VendorStatementsPage();
    expect(element).toBeTruthy();
  });
});
