/**
 * Step executor functions for project workflow (EBATT-049 Sprints 5-6).
 * Deterministic parameter mapping from project requirements to engine inputs.
 * Calls IEEE 485 sizing and spatial layout engines directly.
 * Sprint 6: floor plan, SLD, 3D data-readiness executors + RFQ draft creation.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { LoadStep, IEEE485Result, IEEE485BatteryType } from '@/lib/calculations/shared/types';
import type { LayoutOptimizationInput, LayoutOptimizationResult } from '@/lib/spatial/types';
import { calculateIEEE485BatterySize } from '@/lib/calculations/server/engine-ieee485';
import { optimizeLayout } from '@/lib/spatial/layout-optimizer';
import { toCalculatorType } from '@/lib/batteries/chemistry-map';
import { resolveDesignMargin } from '@/lib/calculations/shared/lithium-defaults';
import type { LithiumFactorSource } from '@/lib/calculations/shared/lithium-sizing-types';
import { getProjectWorkflow, updateWorkflowResult, updateWorkflowStep, updateWorkflowStepWithParams } from './queries';
import { createQuoteRequest } from '@/lib/quotes/queries';
import type { CreateQuoteRequest } from '@/lib/quotes/schemas';
import type { QuoteChemistry } from '@/lib/quotes/schemas';
import { mapWorkflowToRiskInput } from './risk-bridge';
import type { StepExecutionResult } from './schemas';

export type { StepExecutionResult };
export { executeLogisticsStep } from './logistics-step';

/**
 * Default values for missing project requirement fields.
 * The design margin is deliberately absent: it is chemistry-specific and owned
 * by `resolveDesignMargin` (ADR-077 / OD-52 b), the same owner the calculate
 * route uses.
 */
const DEFAULTS = {
  TEMPERATURE: 25,
  SYSTEM_VOLTAGE: 125,
  CONTINUOUS_LOAD_AMPS: 100,
  BACKUP_DURATION_HOURS: 4,
  BATTERY_TYPE: 'vrla' as const,
  ROOM_LENGTH: 6,
  ROOM_WIDTH: 4,
  ROOM_HEIGHT: 3,
  RACK_WIDTH_MM: 600,
  RACK_DEPTH_MM: 400,
  RACK_HEIGHT_MM: 1800,
} as const;

/** Parse a duration string like "200ms", "0.5s", "1min" to minutes. */
export function parseDurationToMinutes(duration: string | number | undefined): number {
  if (duration === undefined || duration === null) return 0;
  if (typeof duration === 'number') return duration;

  const str = String(duration).trim().toLowerCase();
  const numMatch = str.match(/^([\d.]+)\s*(ms|s|sec|seconds?|min|minutes?|h|hours?)?$/);
  if (!numMatch) return 0;

  const value = parseFloat(numMatch[1]);
  if (isNaN(value)) return 0;

  const unit = numMatch[2] ?? 'min';
  if (unit === 'ms') return value / 60000;
  if (unit === 's' || unit === 'sec' || unit.startsWith('second')) return value / 60;
  if (unit.startsWith('min')) return value;
  if (unit === 'h' || unit.startsWith('hour')) return value * 60;
  return value;
}

/** Map chemistry string from project requirements to calculator batteryType. */
export function mapChemistry(chemistry: string | null | undefined): IEEE485BatteryType {
  if (!chemistry) return DEFAULTS.BATTERY_TYPE;
  const mapped = toCalculatorType(chemistry);
  if (mapped) return mapped;

  const lower = chemistry.toLowerCase();
  if (lower.includes('vrla') || lower.includes('agm') || lower.includes('gel')) return 'vrla';
  if (lower.includes('vla') || lower.includes('flooded') || lower.includes('wet')) return 'vla';
  if (lower.includes('lifepo4') || lower.includes('lithium') || lower.includes('lfp')) return 'lithium';
  if (lower.includes('nicd') || lower.includes('nickel')) return 'nicad';
  return DEFAULTS.BATTERY_TYPE;
}

/**
 * Build IEEE 485 engine parameters from project requirements.
 * Creates load steps from continuous and momentary load data.
 */
export function buildSizingParams(requirements: Record<string, unknown>): {
  loads: LoadStep[];
  batteryType: IEEE485BatteryType;
  temperature: number;
  designMargin: number;
  designMarginSource: LithiumFactorSource;
  systemVoltage: number;
} {
  const systemVoltage = Number(requirements.systemVoltage ?? requirements.dcVoltage ?? DEFAULTS.SYSTEM_VOLTAGE);
  const temperature = Number(requirements.temperature ?? requirements.ambientTemperature ?? DEFAULTS.TEMPERATURE);
  const batteryType = mapChemistry(requirements.chemistry as string | null);
  // ADR-077 / OD-52 b: the per-chemistry resolver owns the default (10 % for
  // lithium, 15 % for lead-acid and NiCd). A margin the project requirements
  // actually carry wins and is reported "entered"; an absent or null one is the
  // chemistry default and is reported "default".
  const requestedDesignMargin =
    requirements.designMargin === undefined || requirements.designMargin === null
      ? undefined
      : Number(requirements.designMargin);
  const designMargin = resolveDesignMargin(batteryType, requestedDesignMargin);
  const designMarginSource: LithiumFactorSource =
    requestedDesignMargin === undefined ? 'default' : 'entered';

  const backupHours = Number(requirements.backupDurationHours ?? requirements.backupDuration ?? DEFAULTS.BACKUP_DURATION_HOURS);
  const backupMinutes = backupHours * 60;

  const loads: LoadStep[] = [];
  let loadId = 1;

  const continuousLoad = Number(requirements.continuousLoad ?? requirements.continuousLoadAmps ?? DEFAULTS.CONTINUOUS_LOAD_AMPS);
  loads.push({
    id: loadId++,
    type: 'dc',
    power: (continuousLoad * systemVoltage) / 1000,
    current: continuousLoad,
    startTime: 0,
    endTime: backupMinutes,
    duration: backupMinutes,
    powerFactor: 1,
    inverterEfficiency: 1,
    description: 'Continuous DC load',
  });

  const momentaryLoads = requirements.momentaryLoads as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(momentaryLoads)) {
    for (const ml of momentaryLoads) {
      const current = Number(ml.current ?? ml.amps ?? 0);
      if (current <= 0) continue;

      const durationMin = parseDurationToMinutes(ml.duration as string | number | undefined);
      const effectiveDuration = durationMin > 0 ? durationMin : 1 / 60;

      loads.push({
        id: loadId++,
        type: 'dc',
        power: (current * systemVoltage) / 1000,
        current,
        startTime: 0,
        endTime: effectiveDuration,
        duration: effectiveDuration,
        powerFactor: 1,
        inverterEfficiency: 1,
        description: String(ml.description ?? `Momentary load ${current}A`),
      });
    }
  }

  return { loads, batteryType, temperature, designMargin, designMarginSource, systemVoltage };
}

/**
 * Build spatial layout optimizer parameters from project requirements + sizing result.
 */
export function buildSpatialParams(
  requirements: Record<string, unknown>,
  sizingResult: IEEE485Result,
  batteryDimensions: { width_mm: number | null; depth_mm: number | null; height_mm: number | null } | null,
): LayoutOptimizationInput {
  const room = requirements.roomDimensions as Record<string, unknown> | undefined;
  const roomLength = Number(room?.length ?? DEFAULTS.ROOM_LENGTH);
  const roomWidth = Number(room?.width ?? DEFAULTS.ROOM_WIDTH);
  const roomHeight = Number(room?.height ?? DEFAULTS.ROOM_HEIGHT);

  const widthMm = batteryDimensions?.width_mm ?? DEFAULTS.RACK_WIDTH_MM;
  const depthMm = batteryDimensions?.depth_mm ?? DEFAULTS.RACK_DEPTH_MM;
  const heightMm = batteryDimensions?.height_mm ?? DEFAULTS.RACK_HEIGHT_MM;

  const batteryCount = sizingResult.cellsInSeries;
  const systemVoltage = Number(requirements.systemVoltage ?? requirements.dcVoltage ?? DEFAULTS.SYSTEM_VOLTAGE);

  return {
    room: {
      length: roomLength,
      width: roomWidth,
      height: roomHeight,
    },
    batteryWidth: widthMm / 1000,
    batteryDepth: depthMm / 1000,
    batteryHeight: heightMm / 1000,
    batteryCount,
    systemVoltage,
  };
}

/**
 * Execute the IEEE 485 sizing step for a workflow.
 * Reads requirements from D1, builds params, runs engine, stores result.
 */
export async function executeSizingStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'sizing', error: 'Workflow not found' };
  }

  if (!workflow.requirements) {
    return { success: false, workflowId, step: 'sizing', error: 'No requirements in workflow' };
  }

  await updateWorkflowStep(db, workflowId, userId, 'sizing', 'running');

  try {
    const params = buildSizingParams(workflow.requirements);
    // ADR-077 / OD-52 b: the factor source travels with the query (the engine's
    // 11th argument, engine-ieee485.ts:764/801), exactly as the calculate route
    // and the AI tool pass it. Without it the engine reports a defaulted margin
    // as "entered". Non-lithium keeps the five-argument call byte-for-byte, so
    // every lead-acid and NiCd result is unchanged.
    const result =
      params.batteryType === 'lithium'
        ? calculateIEEE485BatterySize(
            params.loads,
            params.batteryType,
            params.temperature,
            params.designMargin,
            params.systemVoltage,
            undefined, // agingFactorOverride — the workflow has never passed one
            undefined, // voltageInputs — no workflow input reaches ADR-019
            undefined, // constructionClass — the sizing step has no batteryId
            undefined, // constructionClassBasis — engine default "no-model"
            undefined, // datasheetCurve — the sizing step has no batteryId
            { designMarginSource: params.designMarginSource },
          )
        : calculateIEEE485BatterySize(
            params.loads,
            params.batteryType,
            params.temperature,
            params.designMargin,
            params.systemVoltage,
          );

    if (!result) {
      await updateWorkflowStep(db, workflowId, userId, 'sizing', 'failed', 'Engine returned no result');
      return { success: false, workflowId, step: 'sizing', error: 'IEEE 485 engine returned no result' };
    }

    await updateWorkflowResult(db, workflowId, userId, 'sizing_result_json', JSON.stringify(result));
    const summary = `${params.systemVoltage}V, ${Math.round(result.requiredCellCapacity)}Ah, ${result.cellsInSeries} cells, ${result.energyCapacity.toFixed(1)}kWh`;
    await updateWorkflowStep(db, workflowId, userId, 'sizing', 'complete', summary);

    // Store input_params and page_url for tool page pre-population
    const pageUrl = `/tools/ieee-485-battery-sizing?workflow=${workflowId}`;
    await updateWorkflowStepWithParams(db, workflowId, userId, 'sizing', 'complete', {
      input_params: params as unknown as Record<string, unknown>,
      page_url: pageUrl,
      resultSummary: summary,
    });

    return {
      success: true,
      workflowId,
      step: 'sizing',
      summary,
      result: result as unknown as Record<string, unknown>,
      navigateTo: pageUrl,
      navigationLabel: 'Open IEEE 485 Calculator',
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Sizing calculation failed';
    await updateWorkflowStep(db, workflowId, userId, 'sizing', 'failed', errorMsg);
    return { success: false, workflowId, step: 'sizing', error: errorMsg };
  }
}

/**
 * Fetch battery dimensions from D1 based on source type.
 * Returns null if battery not found (executor uses defaults).
 */
async function fetchBatteryDimensions(
  db: D1Database,
  batteryId: string,
  source: string,
  userId: string,
): Promise<{ width_mm: number | null; depth_mm: number | null; height_mm: number | null } | null> {
  if (source === 'user') {
    const row = await db.prepare(
      'SELECT length_mm, width_mm, height_mm FROM user_batteries WHERE id = ? AND user_id = ?',
    ).bind(batteryId, userId).first<{ length_mm: number | null; width_mm: number | null; height_mm: number | null }>();
    if (!row) return null;
    return { width_mm: row.width_mm, depth_mm: row.length_mm, height_mm: row.height_mm };
  }

  const row = await db.prepare(
    'SELECT length_mm, width_mm, height_mm FROM batteries WHERE id = ?',
  ).bind(batteryId).first<{ length_mm: number | null; width_mm: number | null; height_mm: number | null }>();
  if (!row) return null;
  return { width_mm: row.width_mm, depth_mm: row.length_mm, height_mm: row.height_mm };
}

/**
 * Execute the spatial layout optimization step for a workflow.
 * Requires sizing step to be complete (reads sizing_result_json).
 */
export async function executeSpatialStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'spatial', error: 'Workflow not found' };
  }

  if (!workflow.sizingResult) {
    return { success: false, workflowId, step: 'spatial', error: 'Sizing step must complete before spatial optimization' };
  }

  if (!workflow.requirements) {
    return { success: false, workflowId, step: 'spatial', error: 'No requirements in workflow' };
  }

  await updateWorkflowStep(db, workflowId, userId, 'spatial', 'running');

  try {
    const sizingResult = workflow.sizingResult as unknown as IEEE485Result;
    let batteryDimensions: { width_mm: number | null; depth_mm: number | null; height_mm: number | null } | null = null;

    if (workflow.selectedBatteryId && workflow.selectedBatterySource) {
      batteryDimensions = await fetchBatteryDimensions(
        db, workflow.selectedBatteryId, workflow.selectedBatterySource, userId,
      );
    }

    const params = buildSpatialParams(workflow.requirements, sizingResult, batteryDimensions);
    const result: LayoutOptimizationResult = optimizeLayout(params);

    await updateWorkflowResult(db, workflowId, userId, 'spatial_result_json', JSON.stringify(result));

    const best = result.bestCandidate;
    const summary = best
      ? `${best.rackCount} racks, ${best.arrangement} layout, compliance: ${best.isValid ? 'pass' : 'fail'}`
      : 'No valid layout found';

    await updateWorkflowStep(db, workflowId, userId, 'spatial', 'complete', summary);

    // Store input_params and page_url for tool page pre-population
    const pageUrl = `/room-layout?workflow=${workflowId}`;
    await updateWorkflowStepWithParams(db, workflowId, userId, 'spatial', 'complete', {
      input_params: params as unknown as Record<string, unknown>,
      page_url: pageUrl,
      resultSummary: summary,
    });

    return {
      success: true,
      workflowId,
      step: 'spatial',
      summary,
      result: {
        candidateCount: result.candidates.length,
        bestArrangement: best?.arrangement ?? null,
        rackCount: best?.rackCount ?? 0,
        isValid: best?.isValid ?? false,
        scores: best?.scores ?? null,
      },
      navigateTo: pageUrl,
      navigationLabel: 'Open Room Layout Optimizer',
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Spatial optimization failed';
    await updateWorkflowStep(db, workflowId, userId, 'spatial', 'failed', errorMsg);
    return { success: false, workflowId, step: 'spatial', error: errorMsg };
  }
}

/**
 * Map chemistry string from project requirements to quote chemistry enum.
 * Returns null if chemistry cannot be mapped (quote will use 'any').
 */
export function mapChemistryToQuote(chemistry: string | null | undefined): QuoteChemistry | null {
  if (!chemistry) return null;
  const upper = chemistry.toUpperCase();
  if (upper === 'VRLA' || upper === 'AGM' || upper === 'GEL') return 'VRLA';
  if (upper === 'VLA' || upper === 'FLOODED' || upper === 'WET') return 'VLA';
  if (upper.includes('LIFEPO4') || upper === 'LITHIUM' || upper === 'LFP') return 'LiFePO4';
  if (upper === 'NICD' || upper === 'NICAD' || upper.includes('NICKEL')) return 'NiCd';
  return null;
}

/**
 * Build CreateQuoteRequest parameters from workflow requirements and sizing result.
 */
export function buildRfqParams(
  requirements: Record<string, unknown>,
  sizingResult: Record<string, unknown> | null,
): CreateQuoteRequest {
  const chemistry = mapChemistryToQuote(requirements.chemistry as string | null);
  const systemVoltage = Number(requirements.systemVoltage ?? requirements.dcVoltage ?? null) || null;
  const capacityAh = sizingResult
    ? Number((sizingResult as Record<string, unknown>).requiredCellCapacity ?? null) || null
    : Number(requirements.capacityAh ?? null) || null;
  const projectType = String(requirements.projectType ?? requirements.applicationType ?? 'battery system');
  const quantity = Number(requirements.quantity ?? 1) || 1;

  const title = [
    systemVoltage ? `${systemVoltage}V` : null,
    chemistry,
    capacityAh ? `${Math.round(capacityAh)}Ah` : null,
    projectType,
  ].filter(Boolean).join(' ') || 'AI-designed battery system';

  const sourceData = {
    calculationType: 'ai_design' as const,
    conversationSummary: `AI-guided project workflow: ${title}`,
    extractedRequirements: requirements,
  };

  return {
    title,
    sourceType: 'ai_design',
    sourceDataJson: JSON.stringify(sourceData),
    chemistry: chemistry ?? 'any',
    systemVoltage: systemVoltage ? Math.round(systemVoltage) : null,
    minCapacityAh: capacityAh ? Math.round(capacityAh * 10) / 10 : null,
    quantity,
    applicationType: projectType !== 'battery system' ? projectType : null,
    urgency: 'standard',
  };
}

/**
 * Execute the floor plan step — confirms spatial data exists for client-side PDF rendering.
 * Does NOT generate a PDF (client-side only). Marks step complete with data summary.
 */
export async function executeFloorPlanStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'floor_plan', error: 'Workflow not found' };
  }

  if (!workflow.spatialResult) {
    return { success: false, workflowId, step: 'floor_plan', error: 'Spatial step must complete before floor plan' };
  }

  const spatial = workflow.spatialResult as Record<string, unknown>;
  const best = spatial.bestCandidate as Record<string, unknown> | undefined;
  const rackCount = best?.rackCount ?? 0;
  const arrangement = best?.arrangement ?? 'unknown';
  const room = workflow.requirements?.roomDimensions as Record<string, unknown> | undefined;
  const roomL = Number(room?.length ?? DEFAULTS.ROOM_LENGTH);
  const roomW = Number(room?.width ?? DEFAULTS.ROOM_WIDTH);

  const summary = `Floor plan data ready — ${rackCount} racks, ${arrangement} layout, room ${roomL}x${roomW}m`;
  const pageUrl = `/room-layout?workflow=${workflowId}`;
  await updateWorkflowStepWithParams(db, workflowId, userId, 'floor_plan', 'complete', {
    page_url: pageUrl,
    resultSummary: summary,
  });

  return { success: true, workflowId, step: 'floor_plan', summary, navigateTo: pageUrl, navigationLabel: 'Open Floor Plan' };
}

/**
 * Execute the SLD step — confirms sizing data exists for client-side PDF rendering.
 * Does NOT generate a PDF (client-side only). Marks step complete with data summary.
 */
export async function executeSldStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'sld', error: 'Workflow not found' };
  }

  if (!workflow.sizingResult) {
    return { success: false, workflowId, step: 'sld', error: 'Sizing step must complete before SLD' };
  }

  const sizing = workflow.sizingResult as Record<string, unknown>;
  const voltage = sizing.systemVoltage ?? sizing.nominalVoltage ?? '—';
  const cells = sizing.cellsInSeries ?? '—';
  const chemistry = workflow.requirements?.chemistry ?? 'unknown';

  const summary = `SLD data ready — ${voltage}V, ${cells} cells, ${chemistry}`;
  const pageUrl = `/tools/ieee-485-battery-sizing?workflow=${workflowId}`;
  await updateWorkflowStepWithParams(db, workflowId, userId, 'sld', 'complete', {
    page_url: pageUrl,
    resultSummary: summary,
  });

  return { success: true, workflowId, step: 'sld', summary, navigateTo: pageUrl, navigationLabel: 'Open SLD Generator' };
}

/**
 * Execute the 3D visualization step — confirms spatial data exists for client-side 3D scene.
 * Does NOT render 3D (client-side only). Marks step complete with data summary.
 */
export async function execute3dStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: '3d', error: 'Workflow not found' };
  }

  if (!workflow.spatialResult) {
    return { success: false, workflowId, step: '3d', error: 'Spatial step must complete before 3D visualization' };
  }

  const spatial = workflow.spatialResult as Record<string, unknown>;
  const best = spatial.bestCandidate as Record<string, unknown> | undefined;
  const rackCount = best?.rackCount ?? 0;

  const summary = `3D scene data ready — ${rackCount} racks positioned`;
  const pageUrl = `/room-layout-3d?workflow=${workflowId}`;
  await updateWorkflowStepWithParams(db, workflowId, userId, '3d', 'complete', {
    page_url: pageUrl,
    resultSummary: summary,
  });

  return { success: true, workflowId, step: '3d', summary, navigateTo: pageUrl, navigationLabel: 'Open 3D Viewer' };
}

/**
 * Execute the RFQ step — creates a draft quote request from workflow context.
 * Maps project requirements + sizing results to CreateQuoteRequest format.
 * Stores quote_request_id on the workflow for linking.
 */
export async function executeRfqStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'rfq', error: 'Workflow not found' };
  }

  if (!workflow.requirements) {
    return { success: false, workflowId, step: 'rfq', error: 'No requirements in workflow' };
  }

  await updateWorkflowStep(db, workflowId, userId, 'rfq', 'running');

  try {
    const rfqData = buildRfqParams(workflow.requirements, workflow.sizingResult);
    const quoteRow = await createQuoteRequest(db, userId, rfqData);

    await updateWorkflowResult(db, workflowId, userId, 'quote_request_id', quoteRow.id);
    const summary = `RFQ draft created — ${rfqData.title}, quote ID: ${quoteRow.id.slice(0, 8)}`;
    const pageUrl = `/quotes/${quoteRow.id}`;
    await updateWorkflowStepWithParams(db, workflowId, userId, 'rfq', 'complete', {
      page_url: pageUrl,
      resultSummary: summary,
      deliverables: [{ type: 'rfq_draft', label: `RFQ: ${rfqData.title}`, url: pageUrl }],
    });

    return {
      success: true,
      workflowId,
      step: 'rfq',
      summary,
      result: { quoteRequestId: quoteRow.id, title: rfqData.title },
      navigateTo: pageUrl,
      navigationLabel: 'View RFQ Draft',
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'RFQ creation failed';
    await updateWorkflowStep(db, workflowId, userId, 'rfq', 'failed', errorMsg);
    return { success: false, workflowId, step: 'rfq', error: errorMsg };
  }
}

/**
 * Execute the risk assessment step (data-readiness pattern).
 * Extracts risk params from workflow, stores as input_params, marks step 'ready'.
 * The AI will then call assessDesignRisk separately with the stored params.
 */
export async function executeRiskStep(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'risk_assessment', error: 'Workflow not found' };
  }

  const riskInput = mapWorkflowToRiskInput(workflow);
  if (!riskInput) {
    await updateWorkflowStep(db, workflowId, userId, 'risk_assessment', 'skipped', 'Insufficient data for risk assessment');
    return { success: true, workflowId, step: 'risk_assessment', summary: 'Skipped — insufficient workflow data for risk assessment' };
  }

  await updateWorkflowStepWithParams(db, workflowId, userId, 'risk_assessment', 'ready', {
    input_params: riskInput as unknown as Record<string, unknown>,
  });

  return {
    success: true,
    workflowId,
    step: 'risk_assessment',
    summary: 'Risk parameters prepared — ready for assessment',
  };
}
