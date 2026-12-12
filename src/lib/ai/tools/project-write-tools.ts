/**
 * EBATT-542 (#1137, PRD D2): the chat tools that write what the Assistant learns.
 * saveProjectRequirements calls writeProjectRequirements, the function behind
 * POST /api/v1/projects/{id}/requirements (requirements.ts:3-4), with source `user`.
 * selectProjectBattery writes only `selectedBattery`, which is not a requirement field
 * (RequirementValuesSchema, schemas.ts:305-314). Neither writes stage or stageStatuses (D5).
 *
 * NOT a route factory: createDesignTools spreads these on its hasProject gate and gated
 * projectId closure, so the EBATT-530 census builds and classifies them through
 * ROUTE_FACTORIES.createDesignTools (SPEC EBATT-542 D-9).
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { ProjectContextPatchSchema, RequirementValuesSchema } from "@/lib/project-context/schemas";
import { writeProjectRequirements } from "@/lib/project-context/requirements";
import { patchProjectContext } from "@/lib/project-context/queries";
import { getBatteryById } from "@/lib/batteries/queries";
import { lazyBatteryVisibility } from "@/lib/batteries/visibility";
import type { BatteryRow } from "@/lib/batteries/schemas";
import type { SelectedBattery } from "@/lib/project-context/types";
import { buildProjectRecord, heldDisplay, renderProjectRecord } from "../project-record";
import { buildProjectNotFoundResult } from "./auth-required";

/** Load profiles stay out: they come from documents or the calculator, never model-typed (#502), and presetId is id-like (census). */
const ChatRequirementValuesSchema = RequirementValuesSchema.omit({ loadProfile: true });
const SelectedBatteryPatchSchema = ProjectContextPatchSchema.pick({ selectedBattery: true });

/** Same selectedBattery shape as buildSelectedBatteryPatch (calculator-hydrate.ts:663-695), without its stage writes (D5). */
function toSelectedBattery(b: BatteryRow, seriesGroups: number, parallelGroups: number, now: string): SelectedBattery {
  return {
    batteryId: String(b.id),
    userBatteryId: null,
    quantity: seriesGroups * parallelGroups,
    seriesGroups,
    parallelGroups,
    snapshot: {
      batteryId: String(b.id),
      model: b.model_name,
      manufacturer: b.manufacturer,
      chemistry: b.chemistry,
      blockVoltageV: b.nominal_voltage,
      cellCount: b.cell_count,
      capacityAh: b.nominal_capacity_ah,
      dimensionsMm: { lengthMm: b.dimensions.length_mm, widthMm: b.dimensions.width_mm, heightMm: b.dimensions.height_mm },
      weightKg: b.weight_kg,
      capturedAt: now,
    },
  };
}

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/**
 * Build the two project write tools. `userId` is the authenticated caller and
 * `activeProjectId` the ownership-gated project from createDesignTools; both
 * writers are owner-scoped in SQL and return null for a project that is not the caller's.
 */
export function buildProjectWriteTools(
  env: AIEnv,
  userId: string,
  activeProjectId: string | null,
  tenantId: string,
) {
  // EBATT-BUGFIX-1531: the battery lookup honours the tenant's catalog_scope; the project write stays owner-scoped.
  const visibility = lazyBatteryVisibility(tenantId, env);
  return {
    saveProjectRequirements: tool({
      description:
        "Save project requirement values the user states in this chat (application, system voltage, backup time, " +
        "site temperature range, chemistry, standards, redundancy, aging factor, end-of-discharge voltage, design " +
        "margin, design life, sizing temperature basis). Writes them to the open project with source `user`. Load " +
        "profiles are not accepted here. Say a value is saved only when this returns `saved`.",
      inputSchema: z.object({ values: ChatRequirementValuesSchema }),
      execute: async ({ values }) => {
        if (!activeProjectId) return { error: "No project is open in this chat." };
        if (Object.keys(values).length === 0) return { error: "No value to save." };
        try {
          const result = await writeProjectRequirements(
            env.DB, activeProjectId, userId, { values, source: "user" }, new Date().toISOString(),
          );
          if (!result) return buildProjectNotFoundResult(activeProjectId);
          return { saved: result.saved, projectRecord: renderProjectRecord(buildProjectRecord(result.project)) };
        } catch (err) {
          return { error: `The values were not saved: ${errorText(err)}` };
        }
      },
    }),

    selectProjectBattery: tool({
      description:
        "Record the catalogue battery the user chose for the open project, with the configuration from the " +
        "recommendation (units in series = configuration.cellsInSeries, parallel strings = " +
        "configuration.stringsInParallel). Call only when the user asks to use or select a battery. Say it is " +
        "saved only when this returns saved: true.",
      inputSchema: z.object({
        batteryId: z.number().int().positive().describe("Catalogue battery id from a recommendation result"),
        seriesGroups: z.number().int().positive().describe("Units in series"),
        parallelGroups: z.number().int().positive().describe("Parallel strings"),
      }),
      execute: async ({ batteryId, seriesGroups, parallelGroups }) => {
        if (!activeProjectId) return { error: "No project is open in this chat." };
        try {
          const found = await getBatteryById(env.DB, await visibility(), batteryId);
          if (!found) return { error: `Battery ${batteryId} is not in the catalogue.` };
          const parsed = SelectedBatteryPatchSchema.safeParse({
            selectedBattery: toSelectedBattery(found.battery, seriesGroups, parallelGroups, new Date().toISOString()),
          });
          if (!parsed.success) return { error: "The catalogue row cannot be recorded as the project's battery." };
          const project = await patchProjectContext(env.DB, activeProjectId, userId, parsed.data);
          if (!project) return buildProjectNotFoundResult(activeProjectId);
          return { saved: true, batteryId: String(batteryId), selectedBattery: heldDisplay(buildProjectRecord(project), "selectedBattery") };
        } catch (err) {
          return { error: `The battery was not saved: ${errorText(err)}` };
        }
      },
    }),
  };
}
