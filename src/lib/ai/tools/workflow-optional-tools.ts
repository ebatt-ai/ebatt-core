/**
 * Optional post-execution workflow tools: risk assessment + logistics.
 * EBATT-051-Sprint5 Phase 2.
 */
import { z } from 'zod';
import { tool } from 'ai';
import type { AIEnv } from '@/lib/ai/provider';
import { wrapStepExecutor } from './workflow-project-tools';
import { executeRiskStep, executeLogisticsStep } from '@/lib/project-workflow/step-executors';

export function createWorkflowOptionalTools(env: AIEnv, userId: string) {
  return {
    executeWorkflowRisk: tool({
      description:
        'Run the optional risk assessment step for an active project workflow. Prepares risk parameters from workflow data and marks the step as ready for AI assessment. After this tool returns, call assessDesignRisk with the stored parameters.',
      inputSchema: z.object({
        workflowId: z.string().describe('ID of the active workflow'),
      }),
      execute: async (params) => {
        return wrapStepExecutor(
          env,
          userId,
          (db, wfId, uid) => executeRiskStep(db, wfId, uid),
          params.workflowId,
          (summary) => `Risk assessment step: ${summary}`,
        );
      },
    }),

    executeWorkflowLogistics: tool({
      description:
        'Calculate shipping logistics for the batteries in an active project workflow. Requires origin and destination countries. Returns shipping classification, weight analysis, and regulatory requirements.',
      inputSchema: z.object({
        workflowId: z.string().describe('ID of the active workflow'),
        originCountry: z.string().describe('Country of origin for shipping (name or ISO code, e.g., "China", "USA")'),
        destinationCountry: z.string().describe('Destination country for shipping (name or ISO code, e.g., "New Zealand", "Australia")'),
      }),
      execute: async (params) => {
        return wrapStepExecutor(
          env,
          userId,
          (db, wfId, uid) => executeLogisticsStep(db, wfId, uid, params.originCountry, params.destinationCountry),
          params.workflowId,
          (summary) => `Logistics calculation: ${summary}`,
        );
      },
    }),
  };
}
