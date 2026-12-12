// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

import ManufacturerRegisterClient from "@/components/manufacturer/ManufacturerRegisterClient";

describe("ManufacturerRegisterClient — API error envelope rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the Zod field error, NOT the generic phrase, when the API returns a 422 with error.details.errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          success: false,
          error: {
            type: "validation_error",
            message: "Invalid registration data",
            details: {
              errors: {
                regionsServed: [
                  "Invalid enum value. Expected 'north_america' | 'eu' | 'apac'",
                ],
              },
            },
          },
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      ),
    );

    render(<ManufacturerRegisterClient />);

    fireEvent.change(screen.getByLabelText(/Company Name/i), {
      target: { value: "Acme Batteries" },
    });
    fireEvent.change(screen.getByLabelText(/First Name/i), {
      target: { value: "Ada" },
    });
    fireEvent.change(screen.getByLabelText(/Last Name/i), {
      target: { value: "Lovelace" },
    });
    fireEvent.change(screen.getByLabelText(/Contact Email/i), {
      target: { value: "ada@example.com" },
    });
    fireEvent.change(screen.getByLabelText(/Country/i), {
      target: { value: "United States" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Register/i }));

    // FIELD_LABELS maps regionsServed -> "Regions Served" (ManufacturerRegisterClient.tsx:31);
    // asserting the raw key would pass only if that humanisation — the #120
    // feature under test — were broken.
    await waitFor(() => {
      expect(screen.getByText(/Regions Served:/)).toBeInTheDocument();
    });
    expect(screen.getByText(/Invalid enum value/)).toBeInTheDocument();
    expect(
      screen.queryByText(/An unexpected error occurred/i),
    ).not.toBeInTheDocument();
  });
});
