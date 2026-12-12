// @vitest-environment jsdom
/**
 * EBATT-887 — the signed-out catalogue prompt carries no fixed model count.
 *
 * The catalogue total is a live `SELECT COUNT(*)` over `batteries`, so the old
 * "with 95 models" was a claim with no matching effect. Case 1 renders the 401 branch
 * and asserts the exact sentence; case 2 pins the component source against a
 * hard-coded `N models` literal returning unnoticed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import CatalogBatteryTab from "@/components/batteries/CatalogBatteryTab";

const PROMPT = "Sign in to browse the battery database and detailed discharge rate data.";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("EBATT-887 — signed-out catalogue prompt", () => {
  it("should render the sentence with no model count when the batteries API answers 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({ success: false, error: { message: "Authentication required" } }),
          { status: 401 },
        ),
      ),
    );

    render(<CatalogBatteryTab isOpen onSelect={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(PROMPT)).toBeInTheDocument();
    });
    expect(screen.getByText(PROMPT)).not.toHaveTextContent("95 models");
  });

  it("should not hard-code a model count in the component source", () => {
    const source = readFileSync(
      join(process.cwd(), "src/components/batteries/CatalogBatteryTab.tsx"),
      "utf-8",
    );
    expect(source).not.toMatch(/\b\d+\s+models\b/);
  });
});
