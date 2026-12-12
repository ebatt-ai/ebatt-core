// @vitest-environment jsdom
/**
 * EBATT-509 Sprint 4 — the AI surface names the voltage (spec §3.3, §5 Sprint 4;
 * plan V1-V10).
 *
 * Reason strings are NEVER hand-written here. The tool factories run the REAL
 * `selectBatteries` with only the D1 query modules mocked (the Sprint 3 harness
 * of `voltage-exclusions-notice.test.tsx`, copied — test files are not shared
 * modules). With no `AI_CACHE` binding the cache is a passthrough, so every tool
 * call reaches the engine. Expected reasons are read from a direct engine call on
 * the same input, so the tool payload, the card and the engine's formatter cannot
 * drift apart with this suite green.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeAll, afterEach } from "vitest";
import { render, screen, cleanup, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  AdvancedBatterySearchCard,
  RecommendBatteriesCard,
  type AdvancedBatterySearchOutput,
  type RecommendBatteriesOutput,
} from "@/components/ai/cards/battery-cards";
import {
  createBatteryTools,
  toExcludedSummary,
  toVoltageExclusionSummary,
} from "@/lib/ai/tools/battery-tools";
import {
  evaluateDischargeAdequacy,
  formatDischargeVerdict,
} from "@/lib/batteries/discharge-adequacy";
import type { AIEnv } from "@/lib/ai/provider";
import type { D1Database } from "@/lib/cloudflare-types";
import type { BatteryRow, DischargeRateMap } from "@/lib/batteries/schemas";
import type { ExcludedCandidate, SelectionResult } from "@/lib/batteries/selection-schemas";

const mockGetBatteries = vi.fn();
const mockGetBatteryById = vi.fn();

// EBATT-936: battery-tools now reaches the readiness chain (server-only).
vi.mock("server-only", () => ({}));

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("@/lib/batteries/queries", () => ({
  getBatteries: (...args: unknown[]) => mockGetBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
  searchBatteries: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/batteries/user-battery-bridge", () => ({
  getUserBatteriesForSelection: vi.fn().mockResolvedValue([]),
}));

import { selectBatteries } from "@/lib/batteries/selection-engine";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

afterEach(() => cleanup());

// --- Engine harness (copied from voltage-exclusions-notice.test.tsx) ---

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

/** A real discharge exclusion, built by the engine's own formatter. */
const RATES_1000: DischargeRateMap = {
  "1.75": { "15": 1554, "30": 1352, "60": 1118, "120": 782, "180": 608, "240": 497, "300": 415, "360": 360, "480": 285, "600": 240 },
};
const DISCHARGE_ENTRY: ExcludedCandidate = {
  batteryId: 900,
  manufacturer: "EverExceed",
  modelName: "10 OPzV 1000",
  cause: "discharge_below_required",
  reason: formatDischargeVerdict(evaluateDischargeAdequacy(RATES_1000, 1.75, 60, 2000, 1), 60),
  source: "catalog",
};

// --- Tool harness: real factories, no AI_CACHE → cache passthrough ---

const env: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: {} as AIEnv["DB"] };
const tools = createBatteryTools(env, testActor());
const opts = { toolCallId: "test", messages: [], abortSignal: undefined as unknown as AbortSignal };

async function recommend(systemVoltage: number, requiredCapacityAh = 100, dischargeTimeMinutes = 480): Promise<RecommendBatteriesOutput> {
  const out = await tools.recommendBatteries.execute!(
    { requiredCapacityAh, systemVoltage, chemistry: "VRLA", dischargeTimeMinutes, maxResults: 5 },
    opts,
  );
  return out as unknown as RecommendBatteriesOutput;
}

async function advanced(systemVoltage: number): Promise<AdvancedBatterySearchOutput> {
  const out = await tools.advancedBatterySearch.execute!(
    { systemVoltage, chemistry: "VRLA", minCapacityAh: 100, backupTimeMinutes: 480, maxResults: 5 },
    opts,
  );
  return out as unknown as AdvancedBatterySearchOutput;
}

// --- Fixtures, produced once by the real engine and the real tools ---

let ENGINE30: SelectionResult;
let REC30: RecommendBatteriesOutput;
let ADV30: AdvancedBatterySearchOutput;
let REC48: RecommendBatteriesOutput;
let ADV48: AdvancedBatterySearchOutput;
let REC7: RecommendBatteriesOutput;
let POPULATED30: RecommendBatteriesOutput;

beforeAll(async () => {
  catalogue(twelveVoltRows(["ST Range", "ST Range", "EV Series"]));
  ENGINE30 = await selectBatteries(mockDb, EBATT_VISIBILITY, {
    requiredCapacityAh: 100, systemVoltage: 30, chemistry: "VRLA", dischargeTimeMinutes: 480, maxResults: 5,
  });
  REC30 = await recommend(30);
  ADV30 = await advanced(30);
  REC48 = await recommend(48);
  ADV48 = await advanced(48);
  REC7 = await recommend(7);
  catalogue([ranked2V(), ...twelveVoltRows(["ST Range", "ST Range"])]);
  POPULATED30 = await recommend(30, 200, 60);
});

const ENGINE_REASON = (): string => ENGINE30.voltageExclusions![0].reason;

describe("EBATT-509 Sprint 4 — toVoltageExclusionSummary", () => {
  it("V1 — should project each engine entry to batteryVoltage, droppedCount and reason only", () => {
    expect(ENGINE30.voltageExclusions).toHaveLength(1);
    const summary = toVoltageExclusionSummary(ENGINE30.voltageExclusions, 30);
    expect(summary).toEqual({
      systemVoltage: 30,
      entries: [{ batteryVoltage: 12, droppedCount: 3, reason: ENGINE_REASON() }],
    });
    expect(Object.keys(summary.entries[0]).sort()).toEqual(["batteryVoltage", "droppedCount", "reason"]);
  });

  it("V2 — should map an absent voltageExclusions to no entries", () => {
    expect(toVoltageExclusionSummary(undefined, 30)).toEqual({ systemVoltage: 30, entries: [] });
  });
});

describe("EBATT-509 Sprint 4 — both tool results carry the voltage exclusions", () => {
  it("V3 — recommendBatteries should carry the voltage exclusions into its tool result", () => {
    expect(REC30.recommendation).toBeNull();
    expect(REC30.voltageExclusions).toEqual({
      systemVoltage: 30,
      entries: [{ batteryVoltage: 12, droppedCount: 3, reason: ENGINE_REASON() }],
    });
  });

  it("V4 — advancedBatterySearch should carry the voltage exclusions into its tool result", () => {
    expect(ADV30.recommendation).toBeNull();
    expect(ADV30.voltageExclusions).toEqual({
      systemVoltage: 30,
      entries: [{ batteryVoltage: 12, droppedCount: 3, reason: ENGINE_REASON() }],
    });
  });

  it("V5 — should report no voltage exclusions at a voltage where every battery voltage fits", () => {
    expect(REC48.voltageExclusions).toEqual({ systemVoltage: 48, entries: [] });
    expect(ADV48.voltageExclusions).toEqual({ systemVoltage: 48, entries: [] });
  });
});

describe("EBATT-509 Sprint 4 — the AI card", () => {
  it("V6 — should explain an empty AI result whose only cause is voltage", () => {
    render(<RecommendBatteriesCard data={REC30} />);
    expect(screen.getByText("No matching batteries found")).toBeInTheDocument();
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(within(notice).getByText("1 battery voltage ruled out for a 30 V system")).toBeInTheDocument();
    expect(within(notice).getByText(ENGINE_REASON())).toBeInTheDocument();
  });

  it("V7 — should render the notice below the exclusion panel on a populated result", () => {
    expect(POPULATED30.recommendation).not.toBeNull();
    expect(POPULATED30.voltageExclusions!.entries).toHaveLength(1);
    render(<RecommendBatteriesCard data={{ ...POPULATED30, excluded: toExcludedSummary([DISCHARGE_ENTRY]) }} />);
    const panel = screen.getByTestId("excluded-candidates-panel");
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(within(notice).getByText(POPULATED30.voltageExclusions!.entries[0].reason)).toBeInTheDocument();
    expect(panel.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("V8 — should render normally when voltageExclusions is absent or empty", () => {
    const { voltageExclusions: _omitted, ...stale } = REC30;
    const first = render(<RecommendBatteriesCard data={stale} />);
    expect(screen.getByText("No matching batteries found")).toBeInTheDocument();
    expect(screen.queryByTestId("voltage-exclusions-notice")).toBeNull();
    expect(first.container).not.toBeEmptyDOMElement();
    cleanup();

    const { container } = render(
      <RecommendBatteriesCard data={{ ...REC30, voltageExclusions: { systemVoltage: 30, entries: [] } }} />,
    );
    expect(screen.queryByTestId("voltage-exclusions-notice")).toBeNull();
    // toVoltageExclusionSummary always returns an object; gating on it would
    // leave an empty spacer div behind.
    expect(
      Array.from(container.querySelectorAll("div")).filter((d) => d.children.length === 0 && d.textContent === ""),
    ).toHaveLength(0);
  });

  it("V9 — AdvancedBatterySearchCard should forward voltageExclusions to the delegated card", () => {
    expect(ADV30.applicationContext).toBeDefined();
    render(<AdvancedBatterySearchCard data={ADV30} />);
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(within(notice).getByText(ENGINE_REASON())).toBeInTheDocument();
  });

  it("V10 — should say no catalogue candidates were affected on the pre-query early return", () => {
    expect(REC7.voltageExclusions!.systemVoltage).toBe(7);
    expect(REC7.voltageExclusions!.entries).toHaveLength(4);
    expect(REC7.voltageExclusions!.entries.every((e) => e.droppedCount === 0)).toBe(true);
    render(<RecommendBatteriesCard data={REC7} />);
    const notice = screen.getByTestId("voltage-exclusions-notice");
    expect(
      within(notice).getByText(/— no catalogue candidates were affected$/),
    ).toBeInTheDocument();
  });
});
