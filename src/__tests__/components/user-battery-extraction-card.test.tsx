// @vitest-environment jsdom
/**
 * Component tests for UserBatteryExtractionCard (BUG-FIX-104).
 * Covers:
 *   - formatZodIssues / validateExtractionClientSide unit behavior
 *   - Zod-shaped 400 error surfaces per-field issues in the banner
 *   - Pre-validation gates the Confirm & Save button + shows a warning
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import {
  formatZodIssues,
  UserBatteryExtractionCard,
  validateExtractionClientSide,
} from "@/components/ai/cards/user-battery-cards";
import type {
  ExtractedBattery,
  UserBatteryExtractionOutput,
} from "@/components/ai/cards/user-battery-cards";

function makeBattery(overrides: Partial<ExtractedBattery> = {}): ExtractedBattery {
  return {
    model_name: "FT-12-100",
    chemistry: "VRLA",
    nominal_voltage: 12,
    nominal_capacity_ah: 100,
    ...overrides,
  };
}

function makeExtraction(
  overrides: Partial<UserBatteryExtractionOutput> = {},
): UserBatteryExtractionOutput {
  return {
    extractionId: "ext-1",
    manufacturer: "Acme Power",
    batteries: [makeBattery()],
    dischargeRates: [],
    confidence: 0.9,
    warnings: [],
    message: "Extracted 1 battery",
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("formatZodIssues", () => {
  it("formats a battery-targeted Zod issue using the model_name", () => {
    const batteries: ExtractedBattery[] = [makeBattery({ model_name: "FT-12-100" })];
    const out = formatZodIssues(
      [{ path: ["batteries", 0, "nominal_voltage"], message: "Required", code: "invalid_type" }],
      batteries,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("FT-12-100");
    expect(out[0]).toContain("nominal_voltage");
    expect(out[0]).toContain("Required");
  });

  it("returns [] for non-array input", () => {
    expect(formatZodIssues(undefined, [])).toEqual([]);
    expect(formatZodIssues(null, [])).toEqual([]);
    expect(formatZodIssues("not an array", [])).toEqual([]);
    expect(formatZodIssues({ issues: [] }, [])).toEqual([]);
  });

  it("falls back to 'battery #N' when model_name is missing/blank", () => {
    const batteries: ExtractedBattery[] = [makeBattery({ model_name: "" })];
    const out = formatZodIssues(
      [{ path: ["batteries", 0, "chemistry"], message: "Required" }],
      batteries,
    );
    expect(out[0]).toContain("battery #1");
    expect(out[0]).toContain("chemistry");
  });

  it("renders non-battery paths joined with '.'", () => {
    const out = formatZodIssues(
      [{ path: ["extractionId"], message: "Required" }],
      [],
    );
    expect(out[0]).toBe("extractionId: Required");
  });
});

describe("validateExtractionClientSide", () => {
  it("returns [] for a fully-valid extraction", () => {
    expect(validateExtractionClientSide(makeExtraction())).toEqual([]);
  });

  it("flags a battery with nominal_voltage = 0", () => {
    const data = makeExtraction({
      batteries: [makeBattery({ nominal_voltage: 0 })],
    });
    const out = validateExtractionClientSide(data);
    expect(out).toEqual([expect.stringContaining("nominal_voltage")]);
  });

  it("flags a battery with nominal_voltage = null", () => {
    const data = makeExtraction({
      batteries: [makeBattery({ nominal_voltage: null as unknown as number })],
    });
    const out = validateExtractionClientSide(data);
    expect(out).toEqual([expect.stringContaining("nominal_voltage")]);
  });

  it("flags a battery with nominal_capacity_ah = NaN", () => {
    const data = makeExtraction({
      batteries: [makeBattery({ nominal_capacity_ah: NaN })],
    });
    const out = validateExtractionClientSide(data);
    expect(out).toEqual([expect.stringContaining("nominal_capacity_ah")]);
  });

  it("returns 'at least one battery required' when batteries is empty", () => {
    const data = makeExtraction({ batteries: [] });
    const out = validateExtractionClientSide(data);
    expect(out).toHaveLength(1);
    expect(out[0]).toContain("at least one battery required");
  });
});

describe("UserBatteryExtractionCard — error banner", () => {
  it("renders the per-field Zod issues list when the API returns a validation error", async () => {
    const data = makeExtraction();
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        success: false,
        error: {
          type: "validation_error",
          message: "Invalid request body",
          details: {
            issues: [
              { path: ["batteries", 0, "nominal_voltage"], message: "Required", code: "invalid_type" },
            ],
          },
        },
      }),
    } as unknown as Response);

    render(<UserBatteryExtractionCard data={data} />);
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Save/i }));

    await waitFor(() => {
      expect(screen.getByText("Confirmation failed")).toBeInTheDocument();
    });
    expect(screen.getByText("Invalid request body")).toBeInTheDocument();
    const issueLi = screen.getByText(/FT-12-100.*nominal_voltage/);
    expect(issueLi.tagName).toBe("LI");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/user-batteries/confirm",
      expect.objectContaining({ method: "POST" }),
    );
  });
});

describe("UserBatteryExtractionCard — pre-validation gate", () => {
  it("disables Confirm & Save and shows a warning when a required field is missing", () => {
    const data = makeExtraction({
      batteries: [makeBattery({ nominal_voltage: null as unknown as number })],
    });
    render(<UserBatteryExtractionCard data={data} />);
    expect(screen.getByText("Missing required fields")).toBeInTheDocument();
    const confirmBtn = screen.getByRole("button", { name: /Confirm & Save/i });
    expect(confirmBtn).toBeDisabled();
    expect(confirmBtn).toHaveAttribute(
      "title",
      "Re-run the extraction — some required fields are missing.",
    );
  });

  it("renders normally with no warning and an enabled button for valid data", () => {
    render(<UserBatteryExtractionCard data={makeExtraction()} />);
    expect(screen.queryByText("Missing required fields")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Confirm & Save/i })).toBeEnabled();
  });
});

describe("UserBatteryExtractionCard — saved-battery warnings (EBATT-994)", () => {
  it("renders each save warning under the saved line", async () => {
    const warning =
      "Battery 'FT-12-100': Published discharge data implies up to 190.0 Ah from a 100 Ah battery (1.90× rated) at 600 min. The likely cause is the datasheet's watts per cell stored in the amps column; the battery was saved anyway.";
    const fetchMock = vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        result: { savedCount: 1, batteryIds: ["b1"], extractionId: "ext-1", warnings: [warning] },
      }),
    } as unknown as Response);

    render(<UserBatteryExtractionCard data={makeExtraction()} />);
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Save/i }));

    await waitFor(() => {
      expect(screen.getByText("1 battery model(s) saved to your collection")).toBeInTheDocument();
    });
    const warningLi = screen.getByText(/watts per cell/);
    expect(warningLi.tagName).toBe("LI");
    expect(warningLi).toHaveTextContent("battery was saved anyway");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/user-batteries/confirm",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("renders exactly the current saved message when the response has no warnings", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        result: { savedCount: 1, batteryIds: ["b1"], extractionId: "ext-1" },
      }),
    } as unknown as Response);

    render(<UserBatteryExtractionCard data={makeExtraction()} />);
    fireEvent.click(screen.getByRole("button", { name: /Confirm & Save/i }));

    await waitFor(() => {
      expect(screen.getByText("1 battery model(s) saved to your collection")).toBeInTheDocument();
    });
    expect(screen.queryByText(/watts per cell/)).not.toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
  });
});
