/**
 * Phase executor functions for EBATT-023 Sprint 3+4.
 * Each reads prior results from D1, runs the appropriate engine, stores results back.
 * Thin wrappers — do NOT duplicate engine logic.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { LoadStep } from "@/lib/calculations/shared/types";
import type { LoadProfile } from "./types";
import {
  getLatestDesignResult,
  recordDesignResult,
  getAllDesignResults,
} from "./queries";

/**
 * EBATT-487 (#923). The IEEE 485 engine's `LoadStep.power` is KILOWATTS — it
 * multiplies by 1000 to derive amps (engine-ieee485.ts:274) — while
 * `LoadProfileEntry.powerWatts` is WATTS (./types.ts:124). This boundary
 * converts; do not inline a bare 1000.
 */
const WATTS_PER_KW = 1000;

/** Project-level settings threaded into phase executors (Sprint 4 fix) */
export interface ProjectContext {
  systemVoltage: number;
  applicationType?: string;
}

/** Result returned by every phase executor */
export interface PhaseExecutionResult {
  success: boolean;
  data?: unknown;
  error?: string;
  warnings?: string[];
}

// --- Phase 1: Load Profile ---

/** Validate and store the load profile input (no engine call). */
export async function executeLoadProfile(
  db: D1Database,
  workflowId: string,
  tenantId: string,
  input: LoadProfile,
): Promise<PhaseExecutionResult> {
  try {
    if (!input.loads || input.loads.length === 0) {
      return { success: false, error: "Load profile must have at least one load entry" };
    }
    await recordDesignResult(db, {
      workflowId,
      tenantId,
      phase: "load-profile",
      resultJson: input,
    });
    return { success: true, data: input };
  } catch (err) {
    return { success: false, error: `Load profile storage failed: ${(err as Error).message}` };
  }
}

// --- Phase 2: IEEE 485 Calculation ---

/** Read load-profile result, run IEEE 485 engine, store result. */
export async function executeIEEE485Calc(
  db: D1Database,
  workflowId: string,
  tenantId: string,
  projectContext?: ProjectContext,
): Promise<PhaseExecutionResult> {
  try {
    const priorRow = await getLatestDesignResult(db, workflowId, "load-profile");
    if (!priorRow) {
      return { success: false, error: "No load-profile result found — run load-profile phase first" };
    }
    const loadProfile = JSON.parse(priorRow.result_json) as LoadProfile;

    // Transform LoadProfileEntry[] to LoadStep[] for the engine
    const loads: LoadStep[] = loadProfile.loads.map((entry, idx) => ({
      id: idx + 1,
      type: "dc" as const,
      power: entry.powerWatts / WATTS_PER_KW, // LoadStep.power is kW (engine-ieee485.ts:274)
      current: 0, // engine calculates from power + voltage
      startTime: 0,
      endTime: entry.durationMinutes,
      duration: entry.durationMinutes,
      powerFactor: 1.0,
      inverterEfficiency: 1.0,
      description: entry.name,
    }));

    // Dynamic import to avoid bundling server-only in test context
    const { calculateIEEE485BatterySize } = await import(
      "@/lib/calculations/server/engine-ieee485"
    );

    const systemVoltage = projectContext?.systemVoltage ?? 48;
    const result = calculateIEEE485BatterySize(
      loads,
      "vrla",
      loadProfile.ambientTemperatureC,
      // LoadProfile.designMargin is a FRACTION (0–0.5, ./schemas.ts:50); the engine
      // wants a FACTOR (1.0–2.0, shared/schemas.ts:38) that multiplies capacity at
      // engine-ieee485.ts:782. Sibling convention: project-workflow/step-executors.ts:24.
      1 + loadProfile.designMargin,
      systemVoltage,
    );

    if (!result) {
      return { success: false, error: "IEEE 485 calculation returned null — check load inputs" };
    }

    await recordDesignResult(db, {
      workflowId,
      tenantId,
      phase: "ieee485-calc",
      resultJson: result,
    });
    return {
      success: true,
      data: result,
      warnings: result.warnings.length > 0 ? result.warnings : undefined,
    };
  } catch (err) {
    return { success: false, error: `IEEE 485 calculation failed: ${(err as Error).message}` };
  }
}

// --- Phase 3: Battery Selection ---

/** Read IEEE 485 result, run battery selection engine, store result. */
export async function executeBatterySelect(
  db: D1Database,
  workflowId: string,
  tenantId: string,
  options?: { applicationType?: string; criticality?: string },
  projectContext?: ProjectContext,
): Promise<PhaseExecutionResult> {
  try {
    const ieeeRow = await getLatestDesignResult(db, workflowId, "ieee485-calc");
    if (!ieeeRow) {
      return { success: false, error: "No ieee485-calc result found — run IEEE 485 phase first" };
    }
    const ieee485 = JSON.parse(ieeeRow.result_json) as {
      requiredCellCapacity: number;
      peakCurrent: number;
      totalDurationHours: number;
    };

    const { selectBatteries } = await import("@/lib/batteries/selection-engine");
    const { batteryVisibilityForTenantId } = await import("@/lib/batteries/visibility");
    // EBATT-BUGFIX-1531: the tenant's catalog_scope decides the candidate set (no KV here).
    const visibility = await batteryVisibilityForTenantId(tenantId, { DB: db });

    const systemVoltage = projectContext?.systemVoltage ?? 48;
    const result = await selectBatteries(db, visibility, {
      requiredCapacityAh: ieee485.requiredCellCapacity,
      systemVoltage,
      chemistry: "VRLA",
      dischargeTimeMinutes: ieee485.totalDurationHours * 60,
      maxResults: 5,
      peakCurrentA: ieee485.peakCurrent,
      applicationType: (options?.applicationType ?? projectContext?.applicationType) as
        | "substation" | "telecom" | "ups" | "industrial" | "renewable"
        | undefined,
      criticality: options?.criticality as
        | "critical" | "essential" | "standard"
        | undefined,
    });

    await recordDesignResult(db, {
      workflowId,
      tenantId,
      phase: "battery-select",
      resultJson: result,
    });
    return { success: true, data: result };
  } catch (err) {
    return { success: false, error: `Battery selection failed: ${(err as Error).message}` };
  }
}

// --- Phase 4: Spatial Layout ---

/** Read battery-select result, run layout optimizer, store result. */
export async function executeSpatialLayout(
  db: D1Database,
  workflowId: string,
  tenantId: string,
  roomDimensions: { length: number; width: number; height: number },
  projectContext?: ProjectContext,
): Promise<PhaseExecutionResult> {
  try {
    const batteryRow = await getLatestDesignResult(db, workflowId, "battery-select");
    if (!batteryRow) {
      return { success: false, error: "No battery-select result found — run battery selection phase first" };
    }
    const selection = JSON.parse(batteryRow.result_json) as {
      recommendation: {
        battery: { width_mm: number; depth_mm: number; height_mm: number };
        configuration: { totalUnits: number };
      };
    };

    const battery = selection.recommendation.battery;
    const config = selection.recommendation.configuration;

    const { optimizeLayout } = await import("@/lib/spatial/layout-optimizer");

    const result = optimizeLayout({
      room: roomDimensions,
      batteryWidth: battery.width_mm / 1000,
      batteryDepth: battery.depth_mm / 1000,
      batteryHeight: battery.height_mm / 1000,
      batteryCount: config.totalUnits,
      systemVoltage: projectContext?.systemVoltage ?? 48,
    });

    await recordDesignResult(db, {
      workflowId,
      tenantId,
      phase: "spatial-layout",
      resultJson: result,
    });
    return { success: true, data: result };
  } catch (err) {
    return { success: false, error: `Spatial layout failed: ${(err as Error).message}` };
  }
}

// --- Phase 5: Ventilation ---

/** Read battery + spatial results, run H2 venting engine, store result. */
export async function executeVentilation(
  db: D1Database,
  workflowId: string,
  tenantId: string,
): Promise<PhaseExecutionResult> {
  try {
    const batteryRow = await getLatestDesignResult(db, workflowId, "battery-select");
    if (!batteryRow) {
      return { success: false, error: "No battery-select result found — run battery selection phase first" };
    }
    const spatialRow = await getLatestDesignResult(db, workflowId, "spatial-layout");
    if (!spatialRow) {
      return { success: false, error: "No spatial-layout result found — run spatial layout phase first" };
    }

    const selection = JSON.parse(batteryRow.result_json) as {
      recommendation: {
        battery: { capacity_ah: number; chemistry: string };
        configuration: { cellsInSeries: number; stringsInParallel: number };
      };
    };
    // spatialRow existence validated above — H2 engine doesn't need room data directly

    const battery = selection.recommendation.battery;
    const config = selection.recommendation.configuration;

    // LiFePO4 does not produce hydrogen — skip H2 venting calculation
    if (battery.chemistry === "LiFePO4") {
      const lithiumResult = {
        hydrogenProduction: 0,
        ventilationFlow: 0,
        note: "LiFePO4 does not produce hydrogen — no ventilation calculation required",
      };
      await recordDesignResult(db, {
        workflowId,
        tenantId,
        phase: "ventilation",
        resultJson: lithiumResult,
      });
      return { success: true, data: lithiumResult };
    }

    const totalCells = config.cellsInSeries * config.stringsInParallel;

    // Map chemistry to engine battery type (only lead-acid types reach here)
    const chemistryMap: Record<string, string> = {
      VRLA: "VRLA",
      VLA: "VLA",
      NiCd: "VLA",
    };
    const batteryType = chemistryMap[battery.chemistry] ?? "VRLA";

    const { calculateHydrogenVenting } = await import(
      "@/lib/calculations/server/engine-h2-venting"
    );

    const result = calculateHydrogenVenting({
      batteryType,
      chargingMethod: "Float",
      numCells: totalCells,
      capacityC10: battery.capacity_ah,
    });

    await recordDesignResult(db, {
      workflowId,
      tenantId,
      phase: "ventilation",
      resultJson: result,
    });
    return {
      success: true,
      data: result,
      warnings: result.recommendations?.length > 0 ? result.recommendations : undefined,
    };
  } catch (err) {
    return { success: false, error: `Ventilation calculation failed: ${(err as Error).message}` };
  }
}

// --- Phase 6: Documentation (Stub Aggregator) ---

/** Read all prior phase results, aggregate into a summary object. */
export async function executeDocumentation(
  db: D1Database,
  workflowId: string,
  tenantId: string,
): Promise<PhaseExecutionResult> {
  try {
    const allResults = await getAllDesignResults(db, workflowId);
    if (allResults.length === 0) {
      return { success: false, error: "No design results found — run prior phases first" };
    }

    // Build phase result map (latest version per phase)
    const phaseResults: Record<string, unknown> = {};
    const allWarnings: string[] = [];
    const allComplianceNotes: string[] = [];

    for (const row of allResults) {
      if (!phaseResults[row.phase]) {
        const parsed = JSON.parse(row.result_json);
        phaseResults[row.phase] = parsed;

        // Collect warnings and compliance notes from each phase
        if (Array.isArray(parsed.warnings)) {
          allWarnings.push(...parsed.warnings);
        }
        if (Array.isArray(parsed.complianceNotes)) {
          allComplianceNotes.push(...parsed.complianceNotes);
        }
        if (Array.isArray(parsed.recommendations)) {
          allComplianceNotes.push(...parsed.recommendations);
        }
      }
    }

    const summary = {
      workflowId,
      generatedAt: new Date().toISOString(),
      phases: phaseResults,
      warnings: allWarnings,
      complianceNotes: allComplianceNotes,
    };

    await recordDesignResult(db, {
      workflowId,
      tenantId,
      phase: "documentation",
      resultJson: summary,
    });
    return { success: true, data: summary };
  } catch (err) {
    return { success: false, error: `Documentation aggregation failed: ${(err as Error).message}` };
  }
}
