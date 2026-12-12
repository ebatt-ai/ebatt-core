/**
 * EBATT-487 (#923) — `executeIEEE485Calc` against the REAL IEEE 485 engine.
 *
 * This file deliberately mocks ONLY `@/lib/workflow/queries`. It must NEVER
 * `vi.mock("@/lib/calculations/server/engine-ieee485", …)`: every one of the
 * four pre-existing tests on this path mocks the engine and asserts arity only
 * (`phase-executors.test.ts:160`), which is exactly why two unit defects shipped
 * green — watts passed into a kW parameter, and a 0–0.5 FRACTION passed into a
 * 1.0–2.0 FACTOR parameter.
 *
 * The expected values are not predictions. `ieee485-characterization.test.ts`
 * already pins `requiredCellCapacity === 120` (its `:109`) for the very
 * arguments the fixed executor now builds — 0.5 kW, 480 min, 48 V, "vrla",
 * 25 °C, margin factor 1.15. Case 2 follows from the same pinned constants:
 * 83.33333333333333 × 1.0 × 1.25 × 1.10 = 114.58333… → Math.ceil → 115.
 *
 * Cases 3 and 4 pin each defect INDEPENDENTLY, so a future regression in one
 * cannot hide behind the other: the two defects partially masked each other,
 * and fixing only the watts one takes this job to 11 Ah — a plausible ~91%
 * undersize, which is worse than the absurd 87× oversize it replaces.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { LoadProfile } from "@/lib/workflow/types";
import type { IEEE485Result } from "@/lib/calculations/shared/types";

// The engine carries `import "server-only"` (engine-ieee485.ts:13), whose default
// export condition throws outside a react-server condition. Stubbing the MARKER
// PACKAGE is not mocking the engine — the real engine still runs, exactly as in
// `ieee485-characterization.test.ts:25`, which pins 17 real engine results behind
// this same line. Repo-wide idiom (20+ suites). MUST precede the engine's load,
// which here happens via the executor's dynamic import (phase-executors.ts:85-87).
vi.mock("server-only", () => ({}));

// Mock ONLY the D1 query layer. The engine runs for real.
vi.mock("@/lib/workflow/queries", () => ({
  getLatestDesignResult: vi.fn(),
  recordDesignResult: vi.fn(),
  getAllDesignResults: vi.fn(),
}));

import {
  getLatestDesignResult,
  recordDesignResult,
} from "@/lib/workflow/queries";
import { executeIEEE485Calc } from "@/lib/workflow/phase-executors";

const mockDb = {} as D1Database;
const WORKFLOW_ID = "wf_ebatt487";
const TENANT_ID = "ebatt";
const SYSTEM_VOLTAGE = 48;

/** The pinned production job: one 500 W load held for 480 min at 25 °C. */
function productionProfile(designMargin: number): LoadProfile {
  return {
    loads: [
      { name: "RA load", powerWatts: 500, durationMinutes: 480, priority: 1 },
    ],
    ambientTemperatureC: 25,
    designAutonomyMinutes: 480,
    agingFactor: 1.25,
    designMargin,
  };
}

/** Run the executor over a stored profile and return the engine's result. */
async function sizeStoredProfile(designMargin: number): Promise<IEEE485Result> {
  vi.mocked(getLatestDesignResult).mockResolvedValue({
    result_json: JSON.stringify(productionProfile(designMargin)),
  } as Awaited<ReturnType<typeof getLatestDesignResult>>);

  const res = await executeIEEE485Calc(mockDb, WORKFLOW_ID, TENANT_ID, {
    systemVoltage: SYSTEM_VOLTAGE,
  });

  expect(res.error, "executor returned an error instead of a result").toBeUndefined();
  expect(res.success).toBe(true);
  return res.data as IEEE485Result;
}

describe("executeIEEE485Calc — real engine, unit conventions honoured (EBATT-487)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(recordDesignResult).mockResolvedValue(
      {} as Awaited<ReturnType<typeof recordDesignResult>>,
    );
  });

  // Case 1 — both conversions together. 120, not 10417 (no watts fix) and not
  // 11 (watts fix only). This single number is what distinguishes "fixed" from
  // "traded one defect for the other".
  it("sizes the 500 W / 480 min / 48 V job at 120 Ah for designMargin 0.15", async () => {
    const r = await sizeStoredProfile(0.15);
    expect(r.requiredCellCapacity).toBe(120);
  });

  // Case 2 — the schema default path. `loadProfileSchema` applies
  // `.default(0.10)` before storage (schemas.ts:50), so a profile persisted
  // without an explicit margin reads back as the fraction 0.10 → factor 1.10.
  it("sizes the same job at 115 Ah for the schema-default designMargin 0.10", async () => {
    const r = await sizeStoredProfile(0.1);
    expect(r.requiredCellCapacity).toBe(115);
  });

  // Case 3 — pins the WATTS→kW conversion independently of the margin fix.
  // toBeCloseTo, not toBe: 10.4166… is a repeating decimal.
  it("reports peakCurrent 10.4166… A, not 10416.66… A", async () => {
    const r = await sizeStoredProfile(0.15);
    expect(r.peakCurrent).toBeCloseTo(10.416666666666666, 10);
  });

  // Case 4 — pins the FRACTION→FACTOR conversion independently of the capacity
  // arithmetic. The engine echoes the margin it actually applied
  // (engine-ieee485.ts:897), so a fraction leaking through would read 0.15.
  it("echoes designMargin 1.15 for the stored fraction 0.15", async () => {
    const r = await sizeStoredProfile(0.15);
    expect(r.designMargin).toBe(1.15);
  });
});
