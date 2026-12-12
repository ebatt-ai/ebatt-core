/**
 * Chat package tools (EBATT-050 Sprint 6; EBATT-029C). Factory pattern: createPackageTools(env,
 * ctx: AuthedToolActor, activeProjectId) returns the tool set.
 *
 * EBATT-551 (PRD D4, #1134): `compileDesignPackage` is withdrawn. It read `project_workflows`
 * rows that no production path creates, so it could not succeed; the project page's "Assemble
 * project package" (EBATT-547, D6) replaces it. `getAvailableItems` stays for the legacy
 * `GET /api/v1/design-package/data` route, which serves packages created before the withdrawal.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import type { ProjectWorkflow } from '@/lib/project-workflow/schemas';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';
import { CALCULATION_RECORD_LABEL } from '@/lib/reports/calculation-record-naming';
import type { AuthedToolActor } from './tool-actor';

/** Deliverable item types available in a design package. */
export type PackageItemType = 'sizing_report' | 'floor_plan' | 'sld' | 'compliance_cert' | 'risk_report' | 'logistics_report' | 'installation_checklist' | 'maintenance_schedule' | 'container_loading_plan';

/** A single item in the design package with availability info. */
export interface PackageItem {
  type: PackageItemType;
  available: boolean;
  label: string;
  reason?: string;
}

/**
 * Determine which deliverable items are available from workflow data.
 *
 * @deprecated EBATT-332 Sprint 3 — legacy `project_workflows`-keyed client-ZIP
 * package path. Superseded by the canonical doc_register package model
 * (`generateProjectPackage` tool + `src/lib/packages/*`). Still live — called only by
 * the legacy `GET /api/v1/design-package/data` route (EBATT-551 withdrew
 * `compileDesignPackage`) — so this marker is advisory only. Do not add new callers.
 */
export function getAvailableItems(workflow: ProjectWorkflow): PackageItem[] {
  const hasSizing = workflow.sizingResult !== null;
  const hasSpatial = workflow.spatialResult !== null;

  return [
    {
      type: 'sizing_report',
      available: hasSizing,
      label: 'IEEE 485 Sizing Report',
      reason: hasSizing ? undefined : 'Sizing step not completed',
    },
    {
      type: 'floor_plan',
      available: hasSpatial,
      label: 'Floor Plan Drawing',
      reason: hasSpatial ? undefined : 'Spatial layout step not completed',
    },
    {
      type: 'sld',
      available: hasSizing,
      label: 'Single-Line Diagram',
      reason: hasSizing ? undefined : 'Sizing step not completed',
    },
    {
      type: 'compliance_cert',
      available: hasSizing,
      // EBATT-424 §2.2: label only — the `compliance_cert` type is persisted.
      label: CALCULATION_RECORD_LABEL,
      reason: hasSizing ? undefined : 'Sizing step not completed',
    },
    {
      type: 'risk_report',
      available: workflow.steps.some((s) => s.step === 'risk_assessment' && s.status === 'complete'),
      label: 'Design Risk Assessment',
      reason: workflow.steps.some((s) => s.step === 'risk_assessment' && s.status === 'complete')
        ? undefined
        : 'Risk assessment step not completed',
    },
    {
      type: 'logistics_report',
      available: workflow.steps.some((s) => s.step === 'logistics' && s.status === 'complete'),
      label: 'Shipping Logistics Report',
      reason: workflow.steps.some((s) => s.step === 'logistics' && s.status === 'complete')
        ? undefined
        : 'Logistics step not completed',
    },
    {
      type: 'installation_checklist',
      available: hasSizing && hasSpatial,
      label: 'Installation Checklist',
      reason: hasSizing && hasSpatial ? undefined : 'Sizing and spatial steps must be completed',
    },
    {
      type: 'maintenance_schedule',
      available: hasSizing,
      label: 'Preventive Maintenance Schedule',
      reason: hasSizing ? undefined : 'Sizing step not completed',
    },
    {
      type: 'container_loading_plan',
      available: workflow.steps.some((s) => s.step === 'logistics' && s.status === 'complete'),
      label: 'Container Loading Plan',
      reason: workflow.steps.some((s) => s.step === 'logistics' && s.status === 'complete')
        ? undefined
        : 'Logistics step not completed',
    },
  ];
}

/**
 * Create the chat package tools. Only the actor's userId is read. `_activeProjectId` is unused
 * since EBATT-551 withdrew `compileDesignPackage`, its only reader; it stays third so the chat
 * route (route.ts:469) and the EBATT-530 census mirrors keep their call shape.
 */
export function createPackageTools(
  env: AIEnv,
  ctx: AuthedToolActor,
  _activeProjectId: string | null = null,
) {
  const { userId } = ctx;
  return {
    generateProjectPackage: tool({
      description:
        'Generate a downloadable document package from the project document register. ' +
        'Supports single document, category bundle, custom selection, or full project closeout package. ' +
        'Returns a URL the user can use to download the assembled package.',
      inputSchema: z.object({
        projectId: z.string().describe('Project context ID'),
        packageType: z.enum([
          'SINGLE_DOC',
          'CATEGORY_BUNDLE',
          'CUSTOM_SELECTION',
          'FULL_PROJECT',
        ]).describe(
          'SINGLE_DOC: one document, CATEGORY_BUNDLE: all docs of a type, ' +
          'CUSTOM_SELECTION: specific doc IDs, FULL_PROJECT: closeout package with all docs + register CSVs + event chain verification',
        ),
        docId: z.string().optional().describe('Document ID (required for SINGLE_DOC)'),
        // EBATT-332 Sprint 2 — converged on DOC_TYPES_V2 (28 values). Same proven
        // z.enum-over-const-tuple cast as save-deliverable-tool.ts:17.
        category: z.enum(DOC_TYPES_V2 as unknown as [string, ...string[]])
          .optional().describe('Document type (required for CATEGORY_BUNDLE)'),
        docIds: z.array(z.string()).optional().describe('Document IDs (required for CUSTOM_SELECTION)'),
      }),
      execute: async (params) => {
        if (!userId) {
          return { error: 'Authentication required to generate packages' };
        }

        const { projectId, packageType } = params;

        switch (packageType) {
          case 'SINGLE_DOC': {
            if (!params.docId) {
              return { error: 'docId is required for SINGLE_DOC package type' };
            }
            return {
              downloadUrl: `/api/v1/packages/download?docId=${params.docId}&projectId=${projectId}`,
              packageType,
              description: 'Single document download link ready.',
            };
          }

          case 'CATEGORY_BUNDLE': {
            if (!params.category) {
              return { error: 'category is required for CATEGORY_BUNDLE package type' };
            }
            return {
              downloadUrl: `/api/v1/packages/download?category=${params.category}&projectId=${projectId}`,
              packageType,
              description: `${params.category} category bundle download link ready.`,
            };
          }

          case 'CUSTOM_SELECTION': {
            if (!params.docIds || params.docIds.length === 0) {
              return { error: 'docIds is required for CUSTOM_SELECTION package type' };
            }
            const docIdsParam = params.docIds.join(',');
            return {
              downloadUrl: `/api/v1/packages/download?docIds=${docIdsParam}&projectId=${projectId}`,
              packageType,
              description: `Custom selection of ${params.docIds.length} documents download link ready.`,
            };
          }

          case 'FULL_PROJECT': {
            return {
              closeoutUrl: `/api/v1/packages/closeout`,
              method: 'POST',
              body: { projectId },
              packageType,
              description:
                'Full project closeout package. This includes all documents organized by category, ' +
                'communication register CSVs (transmittals, RFIs), and event chain verification. ' +
                'POST the body to the closeout URL to generate and download the package.',
            };
          }

          default:
            return { error: `Unknown package type: ${packageType}` };
        }
      },
    }),
  };
}
