/**
 * Pure mapping functions: workflow state → calculator form values.
 * EBATT-051 Sprint 2.
 *
 * Maps stored workflow input_params/requirements to the form state shapes
 * expected by IEEE 485 and H2 Venting calculators.
 */
import type { WorkflowPageState } from '@/hooks/useWorkflowState';
import type { LoadStep } from '../../../generated/types';

/** IEEE 485 form values that can be pre-populated. */
export interface IEEE485FormValues {
  batteryType: string;
  systemVoltage: string;
  temperature: string;
  designMargin: string;
  loads: LoadStep[];
}

/** H2 Venting form values that can be pre-populated. */
export interface H2VentingFormValues {
  batteryType: string;
  numCells: string;
  batteryCapacity: string;
  length: string;
  width: string;
  height: string;
}

/**
 * Map workflow state to IEEE 485 calculator form values.
 * Returns null if no usable input params exist.
 *
 * Stored inputParams shape (from buildSizingParams in step-executors.ts):
 *   { loads: LoadStep[], batteryType: string, temperature: number, designMargin: number, systemVoltage: number }
 *
 * Calculator form state uses strings for systemVoltage, temperature, designMargin.
 */
export function mapWorkflowToIEEE485Inputs(state: WorkflowPageState): IEEE485FormValues | null {
  const params = state.inputParams;
  if (!params) return null;

  const batteryType = typeof params.batteryType === 'string' ? params.batteryType : null;
  const systemVoltage = params.systemVoltage != null ? String(params.systemVoltage) : null;
  const temperature = params.temperature != null ? String(params.temperature) : null;
  const designMargin = params.designMargin != null ? String(params.designMargin) : null;
  const loads = Array.isArray(params.loads) ? (params.loads as LoadStep[]) : null;

  // Need at least one usable field
  if (!batteryType && !systemVoltage && !temperature && !designMargin && !loads) {
    return null;
  }

  return {
    batteryType: batteryType ?? 'vrla',
    systemVoltage: systemVoltage ?? '48',
    temperature: temperature ?? '25',
    designMargin: designMargin ?? '1.15',
    loads: loads && loads.length > 0 ? loads : [],
  };
}

/** Default cell voltages per chemistry for deriving numCells from systemVoltage. */
const CELL_VOLTAGES: Record<string, number> = {
  VRLA: 2.0,
  VLA: 2.0,
  LiFePO4: 3.2,
  NiCd: 1.2,
};

/**
 * Map workflow state to H2 Venting calculator form values.
 * Uses requirements (project-level data) since H2 step may not have stored input_params.
 * Returns null if no usable data exists.
 *
 * Calculator form state uses strings for all numeric fields.
 */
export function mapWorkflowToH2VentingInputs(state: WorkflowPageState): H2VentingFormValues | null {
  const reqs = state.requirements;
  if (!reqs) return null;

  const chemistry = typeof reqs.chemistry === 'string' ? reqs.chemistry.toUpperCase() : null;

  // Map chemistry to H2 calculator batteryType values (VRLA, VLA, LiFePO4, NiCd)
  let batteryType: string | null = null;
  if (chemistry) {
    if (chemistry.includes('VRLA') || chemistry.includes('AGM') || chemistry.includes('GEL')) batteryType = 'VRLA';
    else if (chemistry.includes('VLA') || chemistry.includes('FLOODED') || chemistry.includes('WET')) batteryType = 'VLA';
    else if (chemistry.includes('LIFEPO4') || chemistry.includes('LITHIUM') || chemistry.includes('LFP')) batteryType = 'LiFePO4';
    else if (chemistry.includes('NICD') || chemistry.includes('NICKEL') || chemistry.includes('NICAD')) batteryType = 'NiCd';
  }

  // Derive numCells from systemVoltage + chemistry
  let numCells: string | null = null;
  const systemVoltage = Number(reqs.systemVoltage ?? reqs.dcVoltage ?? 0);
  if (systemVoltage > 0 && batteryType) {
    const cellV = CELL_VOLTAGES[batteryType] ?? 2.0;
    numCells = String(Math.round(systemVoltage / cellV));
  } else if (reqs.numCells != null) {
    numCells = String(reqs.numCells);
  }

  // Battery capacity
  const capacityAh = reqs.capacityAh != null ? String(reqs.capacityAh) : null;

  // Room dimensions — from requirements or spatial step
  const room = reqs.roomDimensions as Record<string, unknown> | undefined;
  const roomLength = room?.length != null ? String(room.length) : null;
  const roomWidth = room?.width != null ? String(room.width) : null;
  const roomHeight = room?.height != null ? String(room.height) : null;

  // Need at least one usable field
  if (!batteryType && !numCells && !capacityAh && !roomLength) {
    return null;
  }

  return {
    batteryType: batteryType ?? 'VRLA',
    numCells: numCells ?? '24',
    batteryCapacity: capacityAh ?? '100',
    length: roomLength ?? '5',
    width: roomWidth ?? '4',
    height: roomHeight ?? '3',
  };
}
