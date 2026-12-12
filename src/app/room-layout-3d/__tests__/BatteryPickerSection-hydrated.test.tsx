// @vitest-environment jsdom
/**
 * EBATT-270 Sprint 3 — BatteryPickerSection hydrated identity card.
 *
 * Sprint 1 plumbed the battery snapshot's 5 display fields onto the hydration
 * return; Sprint 3 surfaces them as a read-only identity card in
 * BatteryPickerSection when a project with a snapshot is hydrated and no manual
 * pick is set. These tests render the section with the `hydratedBattery` prop and
 * assert:
 *
 *   1. hydratedBattery present, no manual pick -> card shows model, manufacturer,
 *      chemistry, capacity (Ah), weight (kg).
 *   2. no hydratedBattery, no manual pick -> only the "Select Battery from
 *      Database" button; no identity card.
 *   3. hydratedBattery.weightKg === null -> weight row omitted (mirrors the
 *      manual card's `weight_kg !== null` guard).
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";

import BatteryPickerSection from "../BatteryPickerSection";
import type { HydratedBatteryIdentity } from "../use3DHydration";

afterEach(cleanup);

function makeIdentity(overrides: Partial<HydratedBatteryIdentity> = {}): HydratedBatteryIdentity {
  return {
    model: "PowerBlock 12-100",
    manufacturer: "Acme",
    chemistry: "VRLA",
    capacityAh: 100,
    weightKg: 32,
    widthMm: 170,
    depthMm: 400,
    heightMm: 220,
    nominalVoltageV: 12,
    ...overrides,
  };
}

describe("BatteryPickerSection — EBATT-270 Sprint 3 hydrated identity card", () => {
  it("renders the hydrated identity card (model/manufacturer/chemistry/capacity/weight) with no manual pick", () => {
    render(
      <BatteryPickerSection
        onDimensionsSelected={vi.fn()}
        hydratedBattery={makeIdentity()}
      />,
    );

    expect(screen.getByText("PowerBlock 12-100")).toBeTruthy();
    expect(screen.getByText("Acme")).toBeTruthy();
    expect(screen.getByText("VRLA")).toBeTruthy();
    expect(screen.getByText("100 Ah")).toBeTruthy();
    expect(screen.getByText("32 kg")).toBeTruthy();
    // Voltage + dimensions from the same shared card markup.
    expect(screen.getByText("12V")).toBeTruthy();
    expect(screen.getByText("170 × 400 × 220 mm")).toBeTruthy();
    // No "(estimated)" warning for a hydrated (project-loaded) battery.
    expect(screen.queryByText(/estimated/i)).toBeNull();
  });

  it("renders only the Select button (no identity card) when no hydratedBattery and no manual pick", () => {
    render(<BatteryPickerSection onDimensionsSelected={vi.fn()} hydratedBattery={null} />);

    expect(screen.getByText("Select Battery from Database")).toBeTruthy();
    // No identity-card content.
    expect(screen.queryByText("Chemistry")).toBeNull();
    expect(screen.queryByText("Capacity")).toBeNull();
  });

  it("omits the weight row when hydratedBattery.weightKg is null", () => {
    render(
      <BatteryPickerSection
        onDimensionsSelected={vi.fn()}
        hydratedBattery={makeIdentity({ weightKg: null })}
      />,
    );

    // Card still rendered (model present) but no Weight row.
    expect(screen.getByText("PowerBlock 12-100")).toBeTruthy();
    expect(screen.queryByText("Weight")).toBeNull();
    expect(screen.queryByText(/kg$/)).toBeNull();
  });
});
