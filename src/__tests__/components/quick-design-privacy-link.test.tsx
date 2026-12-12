// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { LeadCaptureModal } from "@/components/hybrid/quick-design/LeadCaptureModal";
import { generateQuickDesignScenarios } from "@/lib/hybrid-calculator/auto-sizer/auto-sizer";
import type { QuickDesignBatterySizing } from "@/lib/hybrid-calculator/auto-sizer/types";

// EBATT-944 Sprint 3: the auto-sizer takes the three CYC-1 batteries.
const BATTERIES: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [
  {
    methodVersion: "CYC-1",
    standard: "AS/NZS 4509.2:2010",
    governingCheck: "energy-storage",
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 12800,
    batteryKWh: (12800 * 48) / 1000,
    nBatt: 128,
    socMin: 0.2,
    batteryShare: 0.4,
    designMarginNote:
      "No design margin applied (ADR-078: none by default; enter designMargin to add one).",
    provisional: null,
    warnings: [],
    notChecked: [],
  },
  {
    methodVersion: "CYC-1",
    standard: "AS/NZS 4509.2:2010",
    governingCheck: "energy-storage",
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 16000,
    batteryKWh: (16000 * 48) / 1000,
    nBatt: 160,
    socMin: 0.2,
    batteryShare: 0.5,
    designMarginNote:
      "No design margin applied (ADR-078: none by default; enter designMargin to add one).",
    provisional: null,
    warnings: [],
    notChecked: [],
  },
  {
    methodVersion: "CYC-1",
    standard: "AS/NZS 4509.2:2010",
    governingCheck: "energy-storage",
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 19200,
    batteryKWh: (19200 * 48) / 1000,
    nBatt: 192,
    socMin: 0.2,
    batteryShare: 0.6,
    designMarginNote:
      "No design margin applied (ADR-078: none by default; enter designMargin to add one).",
    provisional: null,
    warnings: [],
    notChecked: [],
  },
];

const output = generateQuickDesignScenarios(
  {
    applicationId: "telecom",
    size: "medium",
    location: { latitude: -1.29, longitude: 36.82, country: "KE" },
    autonomyHours: 12,
    budgetPreference: "balanced",
  },
  BATTERIES,
);

afterEach(cleanup);

/**
 * EBATT-865: the quick-design report modal renders a Privacy Policy link beside
 * its consent label, so a person handing over personal data can read the policy.
 */
describe("LeadCaptureModal privacy link (EBATT-865)", () => {
  it("should render a Privacy Policy link in the report modal", () => {
    render(<LeadCaptureModal scenario={output.scenarios[1]} onClose={vi.fn()} />);

    expect(screen.getByRole("link", { name: "Privacy Policy" })).toHaveAttribute(
      "href",
      "/privacy",
    );
  });
});
