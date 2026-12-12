/**
 * EBATT-652 (#1656; PRD ebatt-bugfix-2026-11b D2, amendment A1): the project's stored design life
 * and the shortfall warning after a Design Studio save. Client-safe: type-only project-context
 * imports plus the pure design-life rule (EBATT-526).
 */
import { assessDesignLife } from "@/lib/batteries/design-life-constraint";
import type { DesignLifeProvenance } from "@/lib/batteries/design-life-schemas";
import type { ProjectContext, RequirementSource } from "./types";

/**
 * The provenance handed to assessDesignLife. A sizing_inputs_json value is written only by
 * POST /api/v1/projects/{id}/requirements after a user action, so it is user-confirmed and
 * nobody chose "hard" for it. Only `status` is read: a save warns, never excludes (D2).
 */
const STORED_PROVENANCE: DesignLifeProvenance = "user_confirmed_soft";

/** The project's stored design life and where it came from. */
export interface StoredDesignLife {
  years: number;
  source: RequirementSource | null;
}

/** A catalogue battery's published design life (null when it publishes none). */
export interface BatteryDesignLife {
  name: string;
  designLifeYears: number | null;
}

type DesignLifeProject = Pick<ProjectContext, "sizingInputs" | "requirementsProvenance">;

/** The project's stored design life, or null when the field is absent (then there is nothing to warn against). */
export function storedDesignLife(project: DesignLifeProject | null): StoredDesignLife | null {
  const years = project?.sizingInputs?.designLifeYears;
  if (years == null) return null;
  return { years, source: project?.requirementsProvenance?.designLifeYears?.source ?? null };
}

/** Short label for the source of a stored design life, quoted in brackets at the end of the save warning. */
export function designLifeSourceLabel(source: RequirementSource | null): string {
  if (source === null) return "project requirement";
  if (source === "user") return "set by you";
  return source.startsWith("spec:") ? "from the spec" : "from the calculator";
}

/** D2: a warning naming both values when the battery is below the stored design life; else null. */
export function designLifeSaveWarning(
  stored: StoredDesignLife | null,
  battery: BatteryDesignLife,
): string | null {
  if (!stored) return null;
  const v = assessDesignLife(battery.designLifeYears, {
    minimumYears: stored.years,
    provenance: STORED_PROVENANCE,
  });
  if (v.status !== "below") return null;
  return `${battery.name}: design life ${v.designLifeYears} years is below this project's ` +
    `${v.minimumYears}-year design-life requirement (${designLifeSourceLabel(stored.source)}).`;
}

/** GET /api/v1/batteries/{id} (a session is required; 401 → null). Null on any failure. */
export async function fetchBatteryDesignLife(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<BatteryDesignLife | null> {
  try {
    const res = await fetchImpl(`/api/v1/batteries/${encodeURIComponent(id)}`, {
      cache: "no-store", credentials: "same-origin",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { success?: boolean; result?: { battery?: Record<string, unknown> } };
    const b = data.result?.battery;
    if (data.success !== true || typeof b?.model_name !== "string") return null;
    const life = b.design_life_years;
    return {
      name: typeof b.manufacturer === "string" ? `${b.manufacturer} ${b.model_name}` : b.model_name,
      designLifeYears: typeof life === "number" && Number.isFinite(life) ? life : null,
    };
  } catch {
    return null; // network error or a non-JSON body: no warning; the save has already landed
  }
}
