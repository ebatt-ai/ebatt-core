/**
 * AI tools for project workflow orchestration (EBATT-049 Sprint 4).
 * Factory pattern: createWorkflowProjectTools(env, userId) returns tool set.
 *
 * runProjectWorkflow — Creates a workflow and returns an execution plan.
 * updateWorkflowProgress — Updates step status and returns current state.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AIEnv } from '../provider';
import { buildAuthRequiredResult } from './auth-required';
import {
  createProjectWorkflow,
  getProjectWorkflow,
  updateWorkflowStep,
} from '@/lib/project-workflow/queries';
import {
  STEP_LABELS,
  WORKFLOW_STEPS,
} from '@/lib/project-workflow/schemas';
import type { WorkflowStep, WorkflowStepEntry } from '@/lib/project-workflow/schemas';
import {
  executeSizingStep,
  executeSpatialStep,
  executeFloorPlanStep,
  executeSldStep,
  execute3dStep,
  executeRfqStep,
  type StepExecutionResult,
} from '@/lib/project-workflow/step-executors';

/** Build a human-readable plan message from workflow steps. */
export function buildPlanMessage(steps: WorkflowStepEntry[]): string {
  const stepList = steps
    .map((s, i) => `${i + 1}. ${STEP_LABELS[s.step]}`)
    .join('\n');
  return `Starting battery system design workflow with ${steps.length} steps:\n${stepList}\n\nExecute each step in order using the corresponding tools. After each step completes, call updateWorkflowProgress to record the result.`;
}

/** Calculate completion percentage from step statuses. */
export function calculateCompletion(steps: WorkflowStepEntry[]): number {
  if (steps.length === 0) return 0;
  const terminal = steps.filter(
    (s) => s.status === 'complete' || s.status === 'failed' || s.status === 'skipped',
  ).length;
  return Math.round((terminal / steps.length) * 100);
}

/** Shared executor wrapper: run step, fetch workflow state, return progress output. */
export async function wrapStepExecutor(
  env: AIEnv,
  userId: string,
  executor: (db: D1Database, wfId: string, uid: string) => Promise<StepExecutionResult>,
  workflowId: string,
  message: (summary: string, result?: StepExecutionResult) => string,
): Promise<Record<string, unknown>> {
  const stepResult = await executor(env.DB, workflowId, userId);
  if (!stepResult.success) return { error: stepResult.error };

  const workflow = await getProjectWorkflow(env.DB, workflowId, userId);
  const steps = workflow?.steps ?? [];
  return {
    workflowId,
    workflowState: workflow?.workflowState ?? 'executing',
    steps,
    completionPercent: calculateCompletion(steps),
    quoteRequestId: workflow?.quoteRequestId ?? null,
    ...(stepResult.result ?? {}),
    navigateTo: stepResult.navigateTo ?? null,
    navigationLabel: stepResult.navigationLabel ?? null,
    message: message(stepResult.summary ?? '', stepResult),
  };
}

// Import D1Database type for wrapStepExecutor signature
import type { D1Database } from '@/lib/cloudflare-types';

/**
 * Create workflow project tools with injected env bindings and userId.
 * Requires userId for user isolation — NOT wired through createAllTools.
 */
export function createWorkflowProjectTools(env: AIEnv, userId: string) {
  return {
    runProjectWorkflow: tool({
      description:
        'Start a battery system design workflow after the user selects a battery from recommendations. Creates a workflow with design steps (sizing, spatial layout, floor plan, SLD, 3D, RFQ) and returns an execution plan. The AI should then execute each step in sequence using the corresponding tools.',
      inputSchema: z.object({
        batteryId: z.string().describe('ID of the selected battery'),
        batterySource: z.enum(['catalog', 'user']).describe('Source of the selected battery'),
        requirements: z.record(z.string(), z.unknown()).describe('Project requirements from analyzeProjectSpec'),
        projectType: z.string().optional().describe('Project type (substation, telecom, ups, etc.)'),
        steps: z.array(z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'risk_assessment', 'logistics', 'rfq']))
          .optional()
          .describe('Specific steps to include (defaults to all 6 steps)'),
      }),
      execute: async (params) => {
        if (!userId) {
          return buildAuthRequiredResult('start a project workflow');
        }
        try {
          const workflow = await createProjectWorkflow(env.DB, userId, {
            batteryId: params.batteryId,
            batterySource: params.batterySource,
            requirements: params.requirements,
            projectType: params.projectType,
            steps: params.steps as WorkflowStep[] | undefined,
          });

          return {
            workflowId: workflow.id,
            workflowState: workflow.workflowState,
            steps: workflow.steps,
            completionPercent: 0,
            quoteRequestId: null,
            message: buildPlanMessage(workflow.steps),
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : 'Failed to create workflow',
          };
        }
      },
    }),

    executeWorkflowSizing: tool({
      description:
        'Execute the IEEE 485 battery sizing step for a project workflow. Reads requirements from the workflow, builds sizing parameters deterministically, runs the calculation engine, and stores results. Call this after runProjectWorkflow creates the workflow.',
      inputSchema: z.object({
        workflowId: z.string().describe('ID of the workflow to execute sizing for'),
      }),
      execute: async (params) => {
        try {
          const stepResult = await executeSizingStep(env.DB, params.workflowId, userId);

          if (!stepResult.success) {
            return { error: stepResult.error };
          }

          const workflow = await getProjectWorkflow(env.DB, params.workflowId, userId);
          const steps = workflow?.steps ?? [];
          const completionPercent = calculateCompletion(steps);

          return {
            workflowId: params.workflowId,
            workflowState: workflow?.workflowState ?? 'executing',
            steps,
            completionPercent,
            quoteRequestId: null,
            sizingSummary: stepResult.summary,
            navigateTo: stepResult.navigateTo ?? null,
            navigationLabel: stepResult.navigationLabel ?? null,
            message: `IEEE 485 sizing complete: ${stepResult.summary}. ${completionPercent}% workflow complete.`,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to execute sizing step' };
        }
      },
    }),

    executeWorkflowSpatial: tool({
      description:
        'Execute the spatial layout optimization step for a project workflow. Requires the sizing step to be complete. Reads sizing results and battery dimensions, runs the layout optimizer, and stores results.',
      inputSchema: z.object({
        workflowId: z.string().describe('ID of the workflow to execute spatial optimization for'),
      }),
      execute: async (params) => {
        try {
          const stepResult = await executeSpatialStep(env.DB, params.workflowId, userId);

          if (!stepResult.success) {
            return { error: stepResult.error };
          }

          const workflow = await getProjectWorkflow(env.DB, params.workflowId, userId);
          const steps = workflow?.steps ?? [];
          const completionPercent = calculateCompletion(steps);

          return {
            workflowId: params.workflowId,
            workflowState: workflow?.workflowState ?? 'executing',
            steps,
            completionPercent,
            quoteRequestId: null,
            spatialSummary: stepResult.summary,
            navigateTo: stepResult.navigateTo ?? null,
            navigationLabel: stepResult.navigationLabel ?? null,
            message: `Spatial layout complete: ${stepResult.summary}. ${completionPercent}% workflow complete.`,
          };
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to execute spatial step' };
        }
      },
    }),

    executeWorkflowFloorPlan: tool({
      description:
        'Execute the floor plan step for a project workflow. Confirms spatial layout data is ready for client-side PDF rendering. Requires spatial step to be complete first. Tell the user they can download the floor plan PDF from the Room Layout page.',
      inputSchema: z.object({ workflowId: z.string().describe('ID of the workflow') }),
      execute: async (params) => {
        try {
          return await wrapStepExecutor(env, userId, executeFloorPlanStep, params.workflowId,
            (s) => `${s}. Download the floor plan PDF from the Room Layout page (/room-layout).`);
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to execute floor plan step' };
        }
      },
    }),

    executeWorkflowSld: tool({
      description:
        'Execute the single-line diagram step for a project workflow. Confirms sizing data is ready for client-side SLD PDF rendering. Requires sizing step to be complete first. Tell the user they can download the SLD PDF from the IEEE 485 calculator page.',
      inputSchema: z.object({ workflowId: z.string().describe('ID of the workflow') }),
      execute: async (params) => {
        try {
          return await wrapStepExecutor(env, userId, executeSldStep, params.workflowId,
            (s) => `${s}. Download the SLD PDF from the IEEE 485 calculator page (/tools/ieee-485-battery-sizing).`);
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to execute SLD step' };
        }
      },
    }),

    executeWorkflow3d: tool({
      description:
        'Execute the 3D visualization step for a project workflow. Confirms spatial layout data is ready for client-side 3D rendering. Requires spatial step to be complete first. Tell the user they can view the 3D visualization at the Room Layout 3D page.',
      inputSchema: z.object({ workflowId: z.string().describe('ID of the workflow') }),
      execute: async (params) => {
        try {
          return await wrapStepExecutor(env, userId, execute3dStep, params.workflowId,
            (s) => `${s}. View the 3D visualization at /room-layout-3d.`);
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to execute 3D step' };
        }
      },
    }),

    executeWorkflowRfq: tool({
      description:
        'Execute the RFQ step for a project workflow. Creates a draft quote request from the workflow requirements and sizing results. Returns the quote ID for linking to /quotes/{id}. This is typically the final step in the workflow.',
      inputSchema: z.object({ workflowId: z.string().describe('ID of the workflow') }),
      execute: async (params) => {
        try {
          return await wrapStepExecutor(env, userId, executeRfqStep, params.workflowId,
            (s, r) => `${s}. View and submit the RFQ at /quotes/${(r?.result?.quoteRequestId as string) ?? ''}`);
        } catch (err) {
          return { error: err instanceof Error ? err.message : 'Failed to execute RFQ step' };
        }
      },
    }),

    updateWorkflowProgress: tool({
      description:
        'Update the status of a workflow step after executing it. Call this after each design step completes (or fails). When all steps are terminal, the workflow automatically transitions to complete.',
      inputSchema: z.object({
        workflowId: z.string().describe('ID of the workflow to update'),
        step: z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'risk_assessment', 'logistics', 'rfq'])
          .describe('Which step to update'),
        status: z.enum(['pending', 'running', 'ready', 'complete', 'failed', 'skipped'])
          .describe('New status for the step. Use "ready" when input_params are stored and user needs to visit the tool page.'),
        resultSummary: z.string().optional()
          .describe('Brief summary of the step result (e.g., "125V, 400Ah, 60 cells")'),
      }),
      execute: async (params) => {
        try {
          const steps = await updateWorkflowStep(
            env.DB,
            params.workflowId,
            userId,
            params.step as WorkflowStep,
            params.status,
            params.resultSummary,
          );

          // Re-fetch to get current state
          const workflow = await getProjectWorkflow(env.DB, params.workflowId, userId);
          const completionPercent = calculateCompletion(steps);

          return {
            workflowId: params.workflowId,
            workflowState: workflow?.workflowState ?? 'executing',
            steps,
            completionPercent,
            message: completionPercent === 100
              ? 'All workflow steps complete!'
              : `Step "${STEP_LABELS[params.step as WorkflowStep]}" ${params.status}. ${completionPercent}% complete.`,
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : 'Failed to update workflow progress',
          };
        }
      },
    }),
  };
}
