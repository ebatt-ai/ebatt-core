/**
 * AI tools for generating installation & maintenance documentation and
 * container loading plans (EBATT-054 Sprint 1).
 * Factory pattern: createDeliverableTools(env, userId) returns tool set.
 *
 * Uses data-readiness pattern (like executeRiskStep) — validates prerequisites,
 * then generates chemistry-specific content. Both tools build from the
 * `project_contexts` record (EBATT-552, PRD D1). The container maths is imported
 * lazily inside execute because containerizer.ts is `import 'server-only'`.
 * Content is stored for client-side PDF rendering via the design package compiler.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { getProjectContext } from '@/lib/project-context/queries';
import {
  getInstallationContent,
  getMaintenanceContent,
} from '@/lib/deliverables/installation-content';
import { installationContextFor } from '@/lib/packages/source-state-resolver';
import { buildContainerLayout } from '@/lib/deliverables/container-layout';
import { CONTAINER_TYPES, LOGISTICS_CHEMISTRIES, PALLET_TYPES } from '@/lib/logistics/schemas';
import type { LogisticsChemistry } from '@/lib/logistics/types';
import type { BatterySnapshot, ProjectContext } from '@/lib/project-context/types';
import { catalogueBatteryId } from '@/lib/batteries/review-caveat';
import { normalizeChemistry } from '@/lib/project-workflow/logistics-bridge';
import { buildAuthRequiredResult, buildProjectNotFoundResult } from './auth-required';

const projectIdInput = z
  .string()
  .describe("The active project's id (the id in ACTIVE PROJECT CONTEXT).");

function isLogisticsChemistry(value: string | null): value is LogisticsChemistry {
  return value !== null && (LOGISTICS_CHEMISTRIES as readonly string[]).includes(value);
}

/**
 * The snapshot schema puts no positivity bound on dimensions or weight; a zero or
 * negative value would make the container maths yield NaN/Infinity figures.
 */
function hasPositiveDimensionsAndWeight(
  snap: BatterySnapshot,
): snap is BatterySnapshot & { weightKg: number } {
  const { lengthMm, widthMm, heightMm } = snap.dimensionsMm;
  return snap.weightKg != null && snap.weightKg > 0 && lengthMm > 0 && widthMm > 0 && heightMm > 0;
}

/**
 * EBATT-719 Sprint 3 (spec §4.7): the catalogue id the chat card re-reads at Save time.
 * null for a user battery or no battery — the card then prints no caveat.
 */
function catalogueId(project: ProjectContext): string | null {
  const id = catalogueBatteryId(project.selectedBattery?.batteryId);
  return id === null ? null : String(id);
}

/**
 * Create deliverable document tools with injected env bindings and userId.
 * Requires userId for project ownership.
 */
export function createDeliverableTools(env: AIEnv, userId: string) {
  return {
    generateInstallationDocs: tool({
      description:
        "Generate the chemistry-specific installation checklist and maintenance schedule for the active project, from its saved IEEE 485 result, selected battery and room dimensions. Needs a saved IEEE 485 result; the installation checklist also needs the project's room dimensions. Returns metadata; the client renders the PDF. Remind the user they can save it with the Save to Project button (saveDeliverableToRegister, docType INSTALL).",
      inputSchema: z.object({ projectId: projectIdInput }),
      execute: async ({ projectId }) => {
        if (!userId) return buildAuthRequiredResult('generate installation documentation');
        try {
          const project = await getProjectContext(env.DB, projectId, userId);
          if (!project) return buildProjectNotFoundResult(projectId);
          if (!project.ieee485Result) {
            return {
              projectId,
              error:
                'This project has no saved IEEE 485 result. Size the battery in the IEEE 485 calculator and save it to the project first.',
            };
          }
          const context = installationContextFor(project);
          const installationContent = getInstallationContent(context.chemistry, context);
          const maintenanceContent = getMaintenanceContent(context.chemistry);
          const hasRoom = context.roomDimensions !== undefined;
          const documentsReady = hasRoom
            ? ['installation_checklist', 'maintenance_schedule']
            : ['maintenance_schedule'];
          return {
            projectId,
            batteryId: catalogueId(project),
            chemistry: context.chemistry,
            chemistryName: context.chemistryName,
            batteryModel: context.batteryModel,
            documentsReady,
            installationSections: Object.values(installationContent).filter((v) => v !== null).length,
            maintenanceTasks: maintenanceContent.calendar.length,
            shouldSuggestSave: true,
            targetDocType: 'INSTALL' as const,
            summary: hasRoom
              ? `Installation checklist and maintenance schedule ready for ${context.chemistryName} system (${context.batteryModel}, ${context.quantity} units at ${context.systemVoltage} VDC). Save them to the project to include them when the project package is assembled.`
              : `Maintenance schedule ready for ${context.chemistryName} system (${context.batteryModel}). Add the room dimensions to the project to also generate the installation checklist.`,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to generate installation documentation' };
        }
      },
    }),

    generateContainerLoadingPlan: tool({
      description:
        "Generate a container loading plan (pallet positions, battery grid, stacking, volume/weight utilization) for the active project's selected battery, from its dimensions, weight and quantity. Returns metadata; the client renders the PDF. Remind the user they can save it with the Save to Project button (saveDeliverableToRegister, docType CONTAINER).",
      inputSchema: z.object({
        projectId: projectIdInput,
        palletType: z.enum(PALLET_TYPES).default('EUR').describe('Pallet type: EUR (1200x800mm) or US (1219x1016mm)'),
        containerType: z.enum(CONTAINER_TYPES).optional().describe('Preferred container type (auto-selected if omitted)'),
      }),
      execute: async ({ projectId, palletType, containerType }) => {
        if (!userId) return buildAuthRequiredResult('generate a container loading plan');
        try {
          const project = await getProjectContext(env.DB, projectId, userId);
          if (!project) return buildProjectNotFoundResult(projectId);
          const battery = project.selectedBattery;
          const snap = battery?.snapshot ?? null;
          if (!snap || battery.quantity == null || !hasPositiveDimensionsAndWeight(snap)) {
            return {
              projectId,
              error:
                'This project has no selected battery with a quantity, dimensions and weight. Choose a battery in battery search and use it in this project first.',
            };
          }
          const chemistry = normalizeChemistry(snap.chemistry);
          if (!isLogisticsChemistry(chemistry)) {
            return { projectId, error: `No shipping classification for chemistry "${snap.chemistry}".` };
          }
          // Lazy: containerizer.ts is `import 'server-only'`. A static import would make
          // every importer of this module (the RA-530 tsx probe, Sprint 1's vitest file)
          // throw at load. The auth, not-found and readiness paths return before this line.
          const { calculateContainerLoad } = await import('@/lib/logistics/containerizer');
          const load = calculateContainerLoad(
            { batteryDimensions: snap.dimensionsMm, batteryWeightKg: snap.weightKg, quantity: battery.quantity, palletType, containerType },
            chemistry,
          );
          const layout = buildContainerLayout(load, snap.dimensionsMm, palletType);
          return {
            projectId,
            batteryId: catalogueId(project),
            containerType: layout.containerType,
            containersRequired: layout.containersRequired,
            palletsPerContainer: load.palletsPerContainer,
            totalPallets: load.palletsRequired,
            batteriesPerPallet: load.batteriesPerPallet,
            totalBatteriesLoaded: load.totalBatteriesLoaded,
            stackingLevels: load.stackingLevels,
            batteryGrid: `${layout.batteryGrid.columns}x${layout.batteryGrid.rows} per layer`,
            volumeUtilization: load.volumeUtilizationPercent,
            weightUtilization: load.weightUtilizationPercent,
            documentsReady: ['container_loading_plan'],
            shouldSuggestSave: true,
            targetDocType: 'CONTAINER' as const,
            summary: `Container loading plan for ${battery.quantity} x ${snap.manufacturer} ${snap.model}: ${layout.containersRequired} x ${layout.containerType}, ${load.palletsRequired} pallets. Volume utilization ${load.volumeUtilizationPercent.toFixed(1)}%, weight utilization ${load.weightUtilizationPercent.toFixed(1)}%. Save it to the project to include it when the project package is assembled.`,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to generate container loading plan' };
        }
      },
    }),
  };
}
