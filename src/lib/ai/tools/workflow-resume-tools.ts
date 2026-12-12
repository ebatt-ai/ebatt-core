/**
 * AI tool for checking and resuming active project workflows (EBATT-049 Sprint 8).
 * Factory pattern: createWorkflowResumeTools(env, userId) returns tool set.
 *
 * Separate file because workflow-project-tools.ts is at 285 lines (15 under gate).
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { getActiveWorkflow } from '@/lib/project-workflow/queries';
import { STEP_LABELS } from '@/lib/project-workflow/schemas';
import type { WorkflowStep } from '@/lib/project-workflow/schemas';
import { calculateCompletion } from './workflow-project-tools';
import { buildAuthRequiredResult } from './auth-required';

/**
 * Create workflow resume tools with injected env bindings and userId.
 * Requires userId for user isolation via getActiveWorkflow query.
 */
export function createWorkflowResumeTools(env: AIEnv, userId: string) {
  return {
    checkActiveWorkflow: tool({
      description:
        'Check if the user has an active (in-progress) project workflow. Call this proactively when a user returns to the chat or asks about their project status.',
      inputSchema: z.object({}),
      execute: async () => {
        if (!userId) {
          return buildAuthRequiredResult('resume your project');
        }
        try {
          const workflow = await getActiveWorkflow(env.DB, userId);

          if (!workflow) {
            return { hasActiveWorkflow: false };
          }

          const steps = workflow.steps.map((s) => ({
            step: s.step,
            label: STEP_LABELS[s.step as WorkflowStep] ?? s.step,
            status: s.status,
            resultSummary: s.resultSummary ?? null,
          }));

          const requirements = workflow.requirements ?? {};

          return {
            hasActiveWorkflow: true,
            workflowId: workflow.id,
            workflowState: workflow.workflowState,
            steps,
            completionPercent: calculateCompletion(workflow.steps),
            quoteRequestId: workflow.quoteRequestId ?? null,
            selectedBatteryId: workflow.selectedBatteryId ?? null,
            selectedBatterySource: workflow.selectedBatterySource ?? null,
            requirementsSummary: {
              projectType: requirements.projectType ?? null,
              systemVoltage: requirements.systemVoltage ?? null,
              chemistry: requirements.chemistry ?? null,
              capacityAh: requirements.capacityAh ?? null,
              backupDurationHours: requirements.backupDurationHours ?? null,
            },
            updatedAt: workflow.updatedAt,
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : 'Failed to check active workflow',
          };
        }
      },
    }),
  };
}
