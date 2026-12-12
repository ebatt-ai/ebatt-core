// @vitest-environment jsdom
/**
 * EBATT-953 Sprint 2 — the corrected picker subtitle (SPEC §4.5 / §5 S1 case 9).
 *
 * The SPEC sentence is only true on the IEEE 485 calculators, which pass
 * `preFilterCalculatorType`; the picker is also used by /room-layout-3d, which
 * does not and must get neutral copy. The two child tabs are stubbed: they
 * fetch on mount, and this file asserts copy only.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("@/components/batteries/CatalogBatteryTab", () => ({ default: () => null }));
vi.mock("@/components/batteries/UserBatteryTab", () => ({ default: () => null }));

import BatteryPickerModal from "@/components/batteries/BatteryPickerModal";

describe("BatteryPickerModal subtitle (EBATT-953)", () => {
  afterEach(cleanup);

  it("shows the SPEC 4.5 subtitle when opened from the IEEE 485 calculator", () => {
    render(
      <BatteryPickerModal
        isOpen
        onClose={vi.fn()}
        onSelect={vi.fn()}
        preFilterCalculatorType="lithium"
      />,
    );

    expect(
      screen.getByText(
        "Choose a battery — picking a lithium module with stored ratings fills the lithium fields",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Select Battery Model")).toBeInTheDocument();
    expect(screen.queryByText(/does not change the calculation/)).toBeNull();
  });

  it("shows neutral copy elsewhere and makes no lithium-fill claim", () => {
    render(<BatteryPickerModal isOpen onClose={vi.fn()} onSelect={vi.fn()} />);

    expect(screen.getByText("Choose a battery")).toBeInTheDocument();
    expect(screen.queryByText(/fills the lithium fields/)).toBeNull();
    expect(screen.queryByText(/does not change the calculation/)).toBeNull();
  });
});
