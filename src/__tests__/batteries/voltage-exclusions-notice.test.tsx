// @vitest-environment jsdom
/**
 * EBATT-509 Sprint 3 — the selection UI names the voltage (spec §4.6, §5
 * Sprint 3 tests 1-8; plan N1-N10).
 *
 * Reason strings are NEVER hand-written here. Voltage entries come from the real
 * `selectBatteries` with the D1 query modules mocked (the Sprint 2 harness of
 * `selection-voltage-exclusions.test.ts`, copied — test files are not shared
 * modules). The discharge entry is built by the real `evaluateDischargeAdequacy`
 * + `formatDischargeVerdict`, as `excluded-candidates-panel.test.tsx` does. So
 * the notice and the engine's formatter cannot drift apart with this suite green.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import VoltageExclusionsNotice, {
  voltageExclusionsHeadline,
} from "@/components/batteries/VoltageExclusionsNotice";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
import {
  evaluateDischargeAdequacy,
  formatDischargeVerdict,
} from "@/lib/batteries/discharge-adequacy";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import type { ExcludedCandidate, SelectionResult } from "@/lib/batteries/selection-schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();
const mockGetUserBatteries = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
}));

vi.mock("@/lib/batteries/user-battery-bridge", () => ({
  getUserBatteriesForSelection: (...args: unknown[]) => mockGetUserBatteries(...args),
}));

import { selectBatteries } from "@/lib/batteries/selection-engine";

afterEach(() => cleanup());

// --- Engine harness (copied from selection-voltage-exclusions.test.ts) ---

/** The mocked query modules never touch the handle. */
const mockDb = {} as unknown as D1Database;

function makeBattery(overrides: Partial<BatteryRow> = {}): BatteryRow {
  return {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "EV12-100",
    product_range: "EV Series",
    chemistry: "VRLA",
    nominal_voltage: 12.0,
    cell_count: 6,
    nominal_capacity_ah: 100,
    weight_kg: 30,
    dimensions: { length_mm: 330, width_mm: 170, height_mm: 220 },
    design_life_years: 12,
    ...overrides,
  };
}

/** Same shape as `selection-engine.test.ts` RATES_WITH_DATA: ranks a 2 V 220 Ah row. */
const RATES_WITH_DATA: DischargeRateMap = {
  "1.75": { "5": 450, "10": 310, "15": 250, "30": 160, "60": 95, "120": 55, "180": 40, "360": 22 },
};

const RANKED_2V_ID = 100;

function catalogue(rows: BatteryRow[]): void {
  mockGetBatteries.mockResolvedValue({
    batteries: rows,
    pagination: { page: 1, limit: 100, total: rows.length, total_pages: 1 },
  });
  mockGetBatteryById.mockImplementation(async (_db: unknown, _t: unknown, id: number) => ({
    battery: rows.find((r) => r.id === id),
    discharge_rates: id === RANKED_2V_ID ? RATES_WITH_DATA : {},
  }));
}

function twelveVoltRows(ranges: Array<string | null>): BatteryRow[] {
  return ranges.map((range, i) =>
    makeBattery({ id: i + 1, model_name: `EV12-${i + 1}`, product_range: range }),
  );
}

function ranked2V(): BatteryRow {
  return makeBattery({
    id: RANKED_2V_ID,
    model_name: "EV2-220",
    nominal_voltage: 2.0,
    cell_count: 1,
    nominal_capacity_ah: 220,
    weight_kg: 15,
  });
}

async function run(systemVoltage: number): Promise<SelectionResult> {
  return selectBatteries(mockDb, EBATT_VISIBILITY, {
    requiredCapacityAh: 200,
    systemVoltage,
    chemistry: "VRLA",
    dischargeTimeMinutes: 60,
    maxResults: 5,
  });
}

// --- A real discharge exclusion (copied from excluded-candidates-panel.test.tsx) ---

/** "10 OPzV 1000" — 1000 Ah, 2 V. Amps at 1.75 V/cell. */
const RATES_1000: DischargeRateMap = {
  "1.75": {
    "15": 1554, "30": 1352, "60": 1118, "120": 782, "180": 608,
    "240": 497, "300": 415, "360": 360, "480": 285, "600": 240,
  },
};

/** `discharge_below_required` on an exact published point (1118 A < 2000 A @60 min). */
const DISCHARGE_ENTRY: ExcludedCandidate = {
  batteryId: 900,
  manufacturer: "EverExceed",
  modelName: "10 OPzV 1000",
  cause: "discharge_below_required",
  reason: formatDischargeVerdict(evaluateDischargeAdequacy(RATES_1000, 1.75, 60, 2000, 1), 60),
  source: "catalog",
};

// --- Fixtures, produced once by the real engine ---

let B30: SelectionResult;
let MAIN30: SelectionResult;
let A7: SelectionResult;

beforeAll(async () => {
  mockGetUserBatteries.mockResolvedValue([]);
  catalogue(twelveVoltRows(["ST Range", "ST Range", "EV Series"]));
  B30 = await run(30);
  catalogue([ranked2V(), ...twelveVoltRows(["ST Range", "ST Range"])]);
  MAIN30 = await run(30);
  A7 = await run(7);
});

const NOOP = (): void => {};

function renderResults(result: SelectionResult): void {
  render(
    <BatterySelectionResults
      result={result}
      loading={false}
      error={null}
      onSelectBattery={NOOP}
      onRetry={NOOP}
    />,
  );
}

describe("EBATT-509 Sprint 3 — engine fixture preconditions", () => {
  it("should produce the Sprint 2 shapes the UI tests depend on", () => {
    // Early return B: nothing survives, only the 12 V drop explains it.
    expect(B30.recommendation).toBeNull();
    expect(B30.excluded).toEqual([]);
    expect(B30.voltageExclusions).toHaveLength(1);
    expect(B30.voltageExclusions![0]).toMatchObject({ batteryVoltage: 12, droppedCount: 3 });
    // Main return: a recommendation AND a 12 V drop.
    expect(MAIN30.recommendation).not.toBeNull();
    expect(MAIN30.excluded).toEqual([]);
    expect(MAIN30.voltageExclusions).toHaveLength(1);
    expect(MAIN30.voltageExclusions![0]).toMatchObject({ batteryVoltage: 12, droppedCount: 2 });
    // Early return A: every known voltage out, catalogue never queried.
    expect(A7.recommendation).toBeNull();
    expect(A7.voltageExclusions).toHaveLength(4);
    expect(A7.voltageExclusions!.every((e) => e.droppedCount === 0)).toBe(true);
  });
});

describe("EBATT-509 Sprint 3 — VoltageExclusionsNotice", () => {
  it("N1 — should render nothing when there are no voltage exclusions", () => {
    const { container } = render(<VoltageExclusionsNotice exclusions={[]} systemVoltage={30} />);
    expect(container.firstChild).toBeNull();
    expect(screen.queryByTestId("voltage-exclusions-notice")).toBeNull();
  });

  it("N2 — should state the count and the system voltage in the headline", () => {
    render(<VoltageExclusionsNotice exclusions={B30.voltageExclusions!} systemVoltage={30} />);
    expect(screen.getByText("1 battery voltage ruled out for a 30 V system")).toBeInTheDocument();
    cleanup();

    render(<VoltageExclusionsNotice exclusions={A7.voltageExclusions!} systemVoltage={7} />);
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(
      within(notice).getByText(/^4 battery voltages ruled out for a 7 V system/),
    ).toBeInTheDocument();
  });

  it("N3 — should say no catalogue candidates were affected only when every droppedCount is zero", () => {
    expect(voltageExclusionsHeadline(A7.voltageExclusions!, 7)).toBe(
      "4 battery voltages ruled out for a 7 V system — no catalogue candidates were affected",
    );
    expect(voltageExclusionsHeadline(B30.voltageExclusions!, 30)).not.toContain(
      "no catalogue candidates",
    );
    expect(voltageExclusionsHeadline([{ droppedCount: 0 }, { droppedCount: 2 }], 30)).toBe(
      "2 battery voltages ruled out for a 30 V system",
    );
  });

  it("N4 — should render each engine reason verbatim", () => {
    for (const [result, volts] of [[B30, 30], [A7, 7]] as const) {
      render(<VoltageExclusionsNotice exclusions={result.voltageExclusions!} systemVoltage={volts} />);
      const notice = screen.getByTestId("voltage-exclusions-notice");
      for (const entry of result.voltageExclusions!) {
        // Exact string: a component that re-words the engine's prose fails here.
        expect(within(notice).getByText(entry.reason)).toBeInTheDocument();
      }
      cleanup();
    }
  });
});

describe("EBATT-509 Sprint 3 — the selection panel wiring", () => {
  it("N5 — should explain an empty result whose only cause is voltage (spec §3.1)", () => {
    renderResults(B30);
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(within(notice).getByText(B30.voltageExclusions![0].reason)).toBeInTheDocument();
    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
    expect(
      screen.getByText(/Try adjusting the battery type or system voltage/),
    ).toBeInTheDocument();
    // The notice sits ABOVE the advice.
    const advice = screen.getByText(/Try adjusting the battery type or system voltage/);
    expect(notice.compareDocumentPosition(advice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("N6 — should render both the exclusion panel and the voltage notice when both are non-empty", () => {
    renderResults({ ...B30, excluded: [DISCHARGE_ENTRY] });
    const panel = screen.getByTestId("excluded-candidates-panel");
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(panel.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const advice = screen.getByText(/You can also try adjusting the battery type or system voltage/);
    expect(notice.compareDocumentPosition(advice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("N7 — should keep the original advice block when there are neither exclusions nor voltage drops", () => {
    renderResults({ ...B30, voltageExclusions: [] });
    expect(screen.queryByTestId("voltage-exclusions-notice")).toBeNull();
    expect(screen.queryByTestId("excluded-candidates-panel")).toBeNull();
    expect(screen.getByText("No matching batteries found")).toBeInTheDocument();
    expect(
      screen.getByText(/^Try adjusting the battery type or system voltage/),
    ).toBeInTheDocument();
    const { candidatesFiltered, candidatesEvaluated } = B30.metadata;
    expect(
      screen.getByText(`${candidatesFiltered} of ${candidatesEvaluated} candidates matched filters`),
    ).toBeInTheDocument();
  });

  it("N8 — should leave the exclusion panel headline unchanged when voltage exclusions are present", () => {
    renderResults({ ...MAIN30, excluded: [DISCHARGE_ENTRY] });
    const panel = screen.getByTestId("excluded-candidates-panel");
    expect(
      within(panel).getByText(
        "1 battery excluded — it cannot be shown to deliver the required current",
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("voltage-exclusions-notice")).toBeInTheDocument();
  });

  it("N9 — should show the voltage notice on a populated result (spec §3.2)", () => {
    renderResults(MAIN30);
    expect(screen.getByText("Recommended Battery")).toBeInTheDocument();
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(within(notice).getByText("1 battery voltage ruled out for a 30 V system")).toBeInTheDocument();
    expect(within(notice).getByText(MAIN30.voltageExclusions![0].reason)).toBeInTheDocument();
  });

  it("N10 — should render normally when the stored result predates voltageExclusions", () => {
    renderResults({ ...B30, voltageExclusions: undefined });
    expect(screen.getByText("No matching batteries found")).toBeInTheDocument();
    expect(screen.queryByTestId("voltage-exclusions-notice")).toBeNull();
    cleanup();

    renderResults({ ...MAIN30, voltageExclusions: undefined });
    expect(screen.getByText("Recommended Battery")).toBeInTheDocument();
    expect(screen.queryByTestId("voltage-exclusions-notice")).toBeNull();
  });
});
