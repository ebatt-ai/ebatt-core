/**
 * Pure mapping functions: workflow state → 3D designer form values.
 * EBATT-051 Sprint 3.
 *
 * Maps stored workflow input_params/requirements to the form state shape
 * expected by the 3D battery room designer.
 */
import type { WorkflowPageState } from '@/hooks/useWorkflowState';

/** 3D designer form values that can be pre-populated from workflow. */
export interface RoomConfigFormValues {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  batteryWidth: string;
  batteryDepth: string;
  batteryHeight: string;
  batteryCount: string;
  systemVoltage: number;
  terminalClearance: string;
}

/**
 * Map workflow state to 3D designer form values.
 * Returns null if no usable data exists.
 *
 * Stored inputParams shape (from buildSpatialParams in step-executors.ts):
 *   { room: { length, width, height }, batteryWidth, batteryDepth, batteryHeight, batteryCount, systemVoltage }
 *
 * Note: spatial step stores battery dimensions in meters (divided by 1000).
 * The 3D designer form uses mm for battery dimensions, meters for room.
 */
export function mapWorkflowToRoomConfig(state: WorkflowPageState): RoomConfigFormValues | null {
  const params = state.inputParams;
  const reqs = state.requirements;

  if (!params && !reqs) return null;

  // Room dimensions from inputParams (primary) or requirements (fallback)
  const room = params?.room as Record<string, unknown> | undefined;
  const reqRoom = reqs?.roomDimensions as Record<string, unknown> | undefined;

  const roomLength = room?.length ?? reqRoom?.length ?? null;
  const roomWidth = room?.width ?? reqRoom?.width ?? null;
  const roomHeight = room?.height ?? reqRoom?.height ?? null;

  // Battery dimensions from inputParams (stored in meters, convert to mm)
  const batteryWidthM = params?.batteryWidth != null ? Number(params.batteryWidth) : null;
  const batteryDepthM = params?.batteryDepth != null ? Number(params.batteryDepth) : null;
  const batteryHeightM = params?.batteryHeight != null ? Number(params.batteryHeight) : null;

  const batteryWidthMm = batteryWidthM != null && batteryWidthM > 0 ? Math.round(batteryWidthM * 1000) : null;
  const batteryDepthMm = batteryDepthM != null && batteryDepthM > 0 ? Math.round(batteryDepthM * 1000) : null;
  const batteryHeightMm = batteryHeightM != null && batteryHeightM > 0 ? Math.round(batteryHeightM * 1000) : null;

  // Battery count and system voltage
  const batteryCount = params?.batteryCount != null ? Number(params.batteryCount) : null;
  const systemVoltage = params?.systemVoltage ?? reqs?.systemVoltage ?? reqs?.dcVoltage ?? null;
  const systemVoltageNum = systemVoltage != null ? Number(systemVoltage) : null;

  // Need at least one usable field
  if (roomLength == null && batteryWidthMm == null && batteryCount == null) {
    return null;
  }

  return {
    roomLength: roomLength != null ? String(roomLength) : '6',
    roomWidth: roomWidth != null ? String(roomWidth) : '4',
    roomHeight: roomHeight != null ? String(roomHeight) : '3',
    batteryWidth: batteryWidthMm != null ? String(batteryWidthMm) : '200',
    batteryDepth: batteryDepthMm != null ? String(batteryDepthMm) : '500',
    batteryHeight: batteryHeightMm != null ? String(batteryHeightMm) : '200',
    batteryCount: batteryCount != null ? String(batteryCount) : '24',
    systemVoltage: systemVoltageNum != null && systemVoltageNum > 0 ? systemVoltageNum : 48,
    terminalClearance: '180',
  };
}

/**
 * Format a spatial optimization result into a summary string for reportResult().
 * Returns a human-readable summary of the layout result.
 */
export function formatSpatialResultSummary(
  optimizationResult: Record<string, unknown>,
): string {
  const best = optimizationResult.bestCandidate as Record<string, unknown> | undefined;
  if (!best) {
    const candidates = optimizationResult.candidates;
    const candidateCount = Array.isArray(candidates) ? candidates.length : Number(candidates ?? 0);
    return candidateCount > 0
      ? `${candidateCount} layout candidate(s) generated`
      : 'No valid layout found';
  }

  const arrangement = best.arrangement ?? 'unknown';
  const rackCount = best.rackCount ?? 0;
  const isValid = best.isValid ?? false;
  const scores = best.scores as Record<string, number> | undefined;
  const composite = scores?.composite != null ? Math.round(scores.composite * 100) : null;

  const parts = [
    `${rackCount} racks`,
    `${arrangement} layout`,
    `compliance: ${isValid ? 'pass' : 'fail'}`,
  ];
  if (composite != null) {
    parts.push(`score: ${composite}%`);
  }

  return parts.join(', ');
}
