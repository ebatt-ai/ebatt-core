/**
 * EBATT-203: Calculator ↔ ProjectContext hydration helpers.
 *
 * Pure functions that map between ProjectContext fields and calculator form
 * state. No side effects — safe for unit testing.
 */
import type {
  ProjectContext,
  ProjectContextPatch,
  WorkflowStage,
  LayoutArtifacts,
  BatterySnapshot,
  SelectedBattery,
  SizingInputs,
  RoomDimensions,
} from './types';
import type { DutyCyclePeriod, IEEE485Result, LoadStep } from '../../../generated/types';
import { summariseH2ZoneResult } from './h2-zone-summary';
import { deriveSystemTopology } from './block-count';
import type { H2VisualizationResult } from '../h2-visualization/types';
import type { DcConfiguratorFormState, DcLoadFormRow } from '../dc-systems/configurator-form';
import { DC_TEMPERATURE_DEGREES_C, dcLoadSchema } from '../calculations/shared/dc-system-schemas';
import { snapCatalogVoltage } from '../dc-systems/ieee485-charger-prefill';
import { calculatorLoadsToProjectSteps } from './ieee485-load-profile';

// ---------------------------------------------------------------------------
// Chemistry maps (ProjectContext ↔ IEEE 485 calculator form)
// ---------------------------------------------------------------------------

/** ProjectContext chemistryPreference → IEEE 485 calculator batteryType */
const CHEMISTRY_TO_CALC: Record<string, string> = {
  VRLA: 'vrla',
  VLA: 'vla',
  NiCd: 'nicad',
  LiFePO4: 'lithium',
};

/** IEEE 485 calculator batteryType → ProjectContext chemistryPreference */
const CALC_TO_CHEMISTRY: Record<string, string> = {
  vrla: 'VRLA',
  vla: 'VLA',
  nicad: 'NiCd',
  lithium: 'LiFePO4',
};

// ---------------------------------------------------------------------------
// Application maps (ProjectContext ↔ IEEE 485 calculator industry)
// ---------------------------------------------------------------------------

/** ProjectContext application → IEEE 485 calculator industry */
const APPLICATION_TO_INDUSTRY: Record<string, string> = {
  telecom: 'telecom',
  data_center: 'dataCenter',
  substation: 'switchgear',
  ups: 'dataCenter',
  off_grid: 'rapsRemote',
  hybrid: 'hybridPower',
};

/** IEEE 485 calculator industry → ProjectContext application (best-effort reverse) */
const INDUSTRY_TO_APPLICATION: Record<string, string> = {
  telecom: 'telecom',
  dataCenter: 'data_center',
  switchgear: 'substation',
  rapsRemote: 'off_grid',
  rapsMining: 'off_grid',
  hybridPower: 'hybrid',
  microGrid: 'hybrid',
};

// ---------------------------------------------------------------------------
// IEEE 485 hydration types
// ---------------------------------------------------------------------------

export interface IEEE485Hydration {
  batteryType: string;
  industry: string;
  systemVoltage: string;
  temperature: string;
  designMargin: string;
  /** EBATT-914: present only when `sizingInputs.designMarginFactor` is not null. */
  savedDesignMargin?: string;
  /**
   * EBATT-249 Sprint 2: calculator-shaped load steps mapped from
   * `loadProfile.steps` when steps are present AND systemVoltageV is a finite
   * positive number; otherwise `defaults.loads` (the component passes `[]` so
   * the hook's own default loads survive).
   */
  loads: LoadStep[];
  /** EBATT-540 (D8). Present only when the project holds an aging factor; absent → the caller keeps its own state. */
  agingFactor?: string;
  /** EBATT-540 (D8). End-of-discharge voltage, V/cell. Same presence rule. */
  endOfDischargeVoltage?: string;
  /** EBATT-540 (#1127). The project's saved result, present only when restorableIEEE485Result accepts it. */
  savedResult?: IEEE485Result;
  /** EBATT-554 (#1235 b). The project's backup time when it holds no load steps; absent otherwise. */
  defaultLoadMinutes?: number;
}

// ---------------------------------------------------------------------------
// projectStepsToCalculatorLoads (EBATT-249 Sprint 2)
// ---------------------------------------------------------------------------

/**
 * Maps persisted ProjectContext steps → calculator LoadStep[] with sequential
 * cumulative start/end times. current = loadKw * 1000 / voltageV (DC).
 * Persisted steps are schema-guaranteed positive-duration (loadStepSchema),
 * so no zero/negative-duration defense is needed here.
 */
export function projectStepsToCalculatorLoads(
  steps: { durationMinutes: number; loadKw: number; label: string }[],
  systemVoltageV: number,
): LoadStep[] {
  let cursor = 0;
  return steps.map((s, i) => {
    const startTime = cursor;
    const endTime = cursor + s.durationMinutes;
    cursor = endTime;
    return {
      id: i + 1,
      type: 'dc',
      power: s.loadKw,
      current: (s.loadKw * 1000) / systemVoltageV,
      startTime,
      endTime,
      duration: s.durationMinutes,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: s.label,
    };
  });
}

// ---------------------------------------------------------------------------
// hydrateIEEE485FromProject
// ---------------------------------------------------------------------------

/** EBATT-540: pre-fills from the D8 sizing inputs the project holds (null = not held). Runs after the range pre-fill so the basis wins. */
function applySizingInputs(result: IEEE485Hydration, sizing: SizingInputs | undefined): void {
  if (!sizing) return;
  if (sizing.sizingTemperatureC != null) result.temperature = String(sizing.sizingTemperatureC);
  if (sizing.designMarginFactor != null) {
    result.designMargin = String(sizing.designMarginFactor);
    result.savedDesignMargin = String(sizing.designMarginFactor);
  }
  if (sizing.agingFactor != null) result.agingFactor = String(sizing.agingFactor);
  if (sizing.endOfDischargeVpc != null) result.endOfDischargeVoltage = String(sizing.endOfDischargeVpc);
}

/** Every required number on IEEE485Result (src/lib/calculations/shared/types.ts:76-190). */
const RESULT_NUMBER_KEYS = [
  'uncorrectedCellSize', 'temperatureFactor', 'designMargin', 'agingFactor',
  'requiredCellCapacity', 'cellsInSeries', 'stringCapacity', 'energyCapacity',
  'worstCasePeriod', 'maxCumulativeCellSize', 'totalDurationHours', 'peakCurrent',
  'avgCurrent', 'peakToAverageRatio', 'worstCaseKt', 'worstCaseKtPeriod',
  'effectiveEfficiency', 'tempMarginAdjustment',
] as const satisfies readonly (keyof IEEE485Result)[];

/** Every required number on DutyCyclePeriod (src/lib/calculations/shared/types.ts:15-50). */
const PERIOD_NUMBER_KEYS = [
  'periodNumber', 'startTime', 'endTime', 'duration', 'loadAtStart', 'loadAtEnd',
  'loadChange', 'timeToEnd', 'Kt', 'cellSizeContribution', 'cumulativeCellSize',
] as const satisfies readonly (keyof DutyCyclePeriod)[];

type UnknownRecord = Record<string, unknown>;
const isRecord = (v: unknown): v is UnknownRecord => typeof v === 'object' && v !== null && !Array.isArray(v);
const isPositive = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v > 0;
const isStringArray = (v: unknown): boolean => Array.isArray(v) && v.every((s) => typeof s === 'string');
const hasFiniteNumbers = (r: UnknownRecord, keys: readonly string[]): boolean =>
  keys.every((k) => Number.isFinite(r[k]));

/**
 * EBATT-540 (#1127, D-4): the stored result when every required field the results
 * panel and its deliverables read has its type; otherwise null and the calculator
 * opens empty, as before. Optional engine fields (voltageWindow, sizingProvenance, …)
 * are not required, so any result the current engine emits is accepted.
 */
function restorableIEEE485Result(value: unknown): IEEE485Result | null {
  if (!isRecord(value) || !hasFiniteNumbers(value, RESULT_NUMBER_KEYS)) return null;
  if ((value.requiredCellCapacity as number) <= 0) return null;
  if (typeof value.subHourFloorApplied !== 'boolean') return null;
  if (!isStringArray(value.warnings) || !isStringArray(value.complianceNotes)) return null;
  const periods = value.periods;
  const periodsOk = Array.isArray(periods) && periods.every((p) =>
    isRecord(p) && hasFiniteNumbers(p, PERIOD_NUMBER_KEYS)
    && isStringArray(p.activeLoads) && typeof p.ktFloorApplied === 'boolean');
  return periodsOk ? (value as unknown as IEEE485Result) : null;
}

/**
 * Maps ProjectContext fields to IEEE 485 calculator form values.
 * Returns `defaults` for any null/missing field — never throws.
 */
export function hydrateIEEE485FromProject(
  project: ProjectContext | null,
  defaults: IEEE485Hydration,
): IEEE485Hydration {
  if (!project) return defaults;

  const result = { ...defaults };

  if (project.chemistryPreference && CHEMISTRY_TO_CALC[project.chemistryPreference]) {
    result.batteryType = CHEMISTRY_TO_CALC[project.chemistryPreference];
  }

  if (project.application && APPLICATION_TO_INDUSTRY[project.application]) {
    result.industry = APPLICATION_TO_INDUSTRY[project.application];
  }

  if (project.systemVoltageV != null) {
    result.systemVoltage = String(project.systemVoltageV);
  }

  if (project.temperatureRangeC?.min != null) {
    result.temperature = String(project.temperatureRangeC.min);
  }
  applySizingInputs(result, project.sizingInputs);

  // EBATT-249 Sprint 2: map stored load steps when present and a usable DC
  // voltage exists. Voltage must be finite and > 0 — 0 would yield Infinity
  // current. `loadProfile` is typed non-nullable but legacy/partial rows may
  // omit it; the optional chain upholds the never-throws contract.
  const steps = project.loadProfile?.steps;
  if (
    steps &&
    steps.length > 0 &&
    project.systemVoltageV != null &&
    Number.isFinite(project.systemVoltageV) &&
    project.systemVoltageV > 0
  ) {
    result.loads = projectStepsToCalculatorLoads(steps, project.systemVoltageV);
  } else if ((!steps || steps.length === 0) && isPositive(project.backupTimeMinutes)) {
    // EBATT-554 (#1235 b, D-5): no steps — the caller's default row runs for the backup time.
    result.defaultLoadMinutes = project.backupTimeMinutes;
  }

  const saved = restorableIEEE485Result(project.ieee485Result);
  if (saved) result.savedResult = saved;
  return result;
}

// ---------------------------------------------------------------------------
// buildIEEE485Patch
// ---------------------------------------------------------------------------

interface BuildIEEE485PatchInput {
  batteryType: string;
  industry: string;
  systemVoltage: string;
  ieee485Result: unknown;
  currentStage: WorkflowStage;
  /**
   * Current project.application — passed so the patch only sets application
   * on first-time init (null) and never overwrites a user-chosen value (#40).
   * Undefined = treat as first-time init for back-compat.
   */
  currentApplication?: ProjectContext['application'] | null;
  /** EBATT-554 (#1235 a). The rows the result was calculated from. Absent → `loadProfile` is not written (existing callers). */
  loads?: readonly LoadStep[];
}

/**
 * Builds a ProjectContextPatch from IEEE 485 calculator state after
 * a successful calculation. Stage only advances (never regresses).
 *
 * EBATT-550 (D5): no stageStatuses. The server derives stage 4 from ieee485Result and marks a
 * saved layout stale when this result differs from the one the layout was generated against
 * (EBATT-545, queries.ts layout basis).
 */
export function buildIEEE485Patch(input: BuildIEEE485PatchInput): ProjectContextPatch {
  const patch: ProjectContextPatch = {
    ieee485Result: input.ieee485Result,
  };

  // Reverse-map chemistry
  const chemistry = CALC_TO_CHEMISTRY[input.batteryType];
  if (chemistry) {
    patch.chemistryPreference = chemistry;
  }

  // Reverse-map application — only on first-time init, never overwrite a
  // user-chosen value (#40). currentApplication === undefined is treated as
  // init for back-compat with existing callers.
  const application = INDUSTRY_TO_APPLICATION[input.industry];
  if (application && input.currentApplication == null) {
    patch.application = application as ProjectContext['application'];
  }

  // System voltage
  const voltage = parseFloat(input.systemVoltage);
  if (!isNaN(voltage) && voltage > 0) {
    patch.systemVoltageV = voltage;
  }

  // EBATT-540 (#1126, D-1): no temperatureRangeC. One sizing temperature is not a
  // site range — writing {t, t} replaced a saved 15–30 °C with 15–15 °C. The sizing
  // basis is D8's sizingTemperatureC, written through the requirements route.

  // EBATT-554 (#1235): the rows this result was sized from, so a reopen shows them beside it.
  // Rows a project profile cannot hold (an idle period, D-3) leave the stored profile alone.
  const mapped = input.loads ? calculatorLoadsToProjectSteps(input.loads) : null;
  if (mapped?.ok) patch.loadProfile = { presetId: null, steps: mapped.steps };

  // Stage: advance to 4 (IEEE 485) if currently below, never regress
  if (input.currentStage < 4) {
    patch.stage = 4 as WorkflowStage;
  }

  return patch;
}

// ---------------------------------------------------------------------------
// H2 Venting chemistry map (ProjectContext → H2 calculator form)
// ---------------------------------------------------------------------------

/** ProjectContext chemistryPreference → H2 Venting calculator batteryType (uppercase) */
const CHEMISTRY_TO_H2_TYPE: Record<string, string> = {
  VRLA: 'VRLA',
  VLA: 'VLA',
  NiCd: 'NiCad',  // PC stores "NiCd", H2 form uses "NiCad"
  // LiFePO4 omitted — no H2 production, leave as default
};

// ---------------------------------------------------------------------------
// H2 Venting hydration types
// ---------------------------------------------------------------------------

export interface H2VentHydration {
  batteryType: string;
  numCells: string;
  batteryCapacity: string;
  length: string;
  width: string;
  height: string;
  ambientTemp: string;
  /** EBATT-543 (D-2). Where numCells/batteryCapacity came from; absent when neither source applied. */
  batterySource?: H2VentBatterySource;
}

/** EBATT-543 (D-2): the installed battery, or the IEEE 485 sizing when none is selected. */
export type H2VentBatterySource = 'selectedBattery' | 'ieee485';

/**
 * EBATT-543 (D-1): the Cosmic H2 form (useH2VentingCalculatorState.ts:69-92) without the
 * fixed batteryVolume and the result-derived fanFlowRate. Stored as `h2VentResult.inputs`.
 */
export interface H2VentInputs {
  batteryType: string;
  chargingMethod: string;
  numCells: string;
  batteryCapacity: string;
  dilutionFactor: string;
  length: string;
  width: string;
  height: string;
  ventilationType: string;
  fanFlowMargin: string;
  fansInParallel: string;
  fanRedundancy: string;
  heightDifference: string;
  useStackEffect: boolean;
  deltaT: string;
  ambientTemp: string;
  altitude: string;
}

/** EBATT-543: what the Cosmic H2 calculator opens with. */
export interface H2VentOpen {
  form: H2VentInputs;
  batterySource: H2VentBatterySource | null;
  /** True when the project holds all three room dimensions. */
  roomFromProject: boolean;
}

// ---------------------------------------------------------------------------
// hydrateH2VentFromProject
// ---------------------------------------------------------------------------

/**
 * EBATT-543 (D-2): cells and C10 of the selected battery — blocks in series × cells per
 * block, block Ah × parallel strings. Null unless the selection is complete and its
 * chemistry produces hydrogen.
 */
function h2BatteryFromSelection(
  selected: SelectedBattery | undefined,
): { batteryType: string; numCells: number; capacityAh: number } | null {
  const snapshot = selected?.snapshot;
  if (!selected || !snapshot) return null;
  const batteryType = CHEMISTRY_TO_H2_TYPE[snapshot.chemistry];
  const series = selected.seriesGroups;
  if (!batteryType || !isPositive(series) || !isPositive(snapshot.cellCount) || !isPositive(snapshot.capacityAh)) {
    return null;
  }
  return {
    batteryType,
    numCells: series * snapshot.cellCount,
    capacityAh: snapshot.capacityAh * (selected.parallelGroups ?? 1),
  };
}

/**
 * Maps ProjectContext fields to H2 Venting calculator form values.
 * Returns `defaults` for any null/missing field — never throws.
 * EBATT-543: cells/capacity come from the selected battery, else the IEEE 485 result
 * (D-2); ambient is the site maximum (D-4).
 */
export function hydrateH2VentFromProject(
  project: ProjectContext | null,
  defaults: H2VentHydration,
): H2VentHydration {
  if (!project) return defaults;

  const result = { ...defaults };

  if (project.chemistryPreference && CHEMISTRY_TO_H2_TYPE[project.chemistryPreference]) {
    result.batteryType = CHEMISTRY_TO_H2_TYPE[project.chemistryPreference];
  }

  if (project.roomDimensions?.lengthM != null) {
    result.length = String(project.roomDimensions.lengthM);
  }
  if (project.roomDimensions?.widthM != null) {
    result.width = String(project.roomDimensions.widthM);
  }
  if (project.roomDimensions?.heightM != null) {
    result.height = String(project.roomDimensions.heightM);
  }

  // EBATT-543 (D-4): the site maximum. Gas evolution rises with temperature
  // (ventilation-design.ts:343-346); the minimum is the IEEE 485 correction basis.
  if (project.temperatureRangeC?.max != null) {
    result.ambientTemp = String(project.temperatureRangeC.max);
  }

  // EBATT-543 (D-2): the installed battery first, then the IEEE 485 sizing. Cells and
  // capacity always come from one source.
  const installed = h2BatteryFromSelection(project.selectedBattery);
  const ieee485 = isRecord(project.ieee485Result) ? project.ieee485Result : null;
  const cells = ieee485?.cellsInSeries;
  const capacity = ieee485?.requiredCellCapacity;
  if (installed) {
    result.batteryType = installed.batteryType;
    result.numCells = String(installed.numCells);
    result.batteryCapacity = String(installed.capacityAh);
    result.batterySource = 'selectedBattery';
  } else if (isPositive(cells) && isPositive(capacity)) {
    result.numCells = String(cells);
    result.batteryCapacity = String(capacity);
    result.batterySource = 'ieee485';
  }

  return result;
}

const H2_VENT_TEXT_KEYS = [
  'batteryType', 'chargingMethod', 'numCells', 'batteryCapacity', 'dilutionFactor',
  'length', 'width', 'height', 'ventilationType', 'fanFlowMargin', 'fansInParallel',
  'fanRedundancy', 'heightDifference', 'deltaT', 'ambientTemp', 'altitude',
] as const satisfies readonly Exclude<keyof H2VentInputs, 'useStackEffect'>[];

/**
 * EBATT-543 (D-1): `h2VentResult.inputs` rebuilt from its 17 known keys, so extra stored
 * keys never reach the form. Null (the form opens as before) when any is missing or mistyped.
 */
export function restorableH2VentInputs(h2VentResult: unknown): H2VentInputs | null {
  const stored = isRecord(h2VentResult) ? h2VentResult.inputs : null;
  if (!isRecord(stored) || typeof stored.useStackEffect !== 'boolean') return null;
  const inputs = { useStackEffect: stored.useStackEffect } as H2VentInputs;
  for (const key of H2_VENT_TEXT_KEYS) {
    const value = stored[key];
    if (typeof value !== 'string') return null;
    inputs[key] = value;
  }
  return inputs;
}

/** EBATT-543: the same value in every field; key order does not matter. */
export function sameH2VentInputs(a: H2VentInputs, b: H2VentInputs): boolean {
  return a.useStackEffect === b.useStackEffect && H2_VENT_TEXT_KEYS.every((key) => a[key] === b[key]);
}

/** EBATT-543 (D-6): the same room text in the two forms. */
export function sameH2VentRoom(a: H2VentInputs, b: H2VentInputs): boolean {
  return a.length === b.length && a.width === b.width && a.height === b.height;
}

/** EBATT-543: the form's room in metres; null unless all three parse to positive numbers. */
function h2FormRoom(form: H2VentInputs): { lengthM: number; widthM: number; heightM: number } | null {
  const lengthM = parseFloat(form.length);
  const widthM = parseFloat(form.width);
  const heightM = parseFloat(form.height);
  return isPositive(lengthM) && isPositive(widthM) && isPositive(heightM) ? { lengthM, widthM, heightM } : null;
}

/** Room dimensions closer than this (metres) are the same room. Tolerance as LegacyHydrogenVentingCalculator.tsx:458-462. */
const ROOM_TOLERANCE_M = 1e-6;
const sameMetres = (a: number, b: number | null | undefined): boolean =>
  b != null && Math.abs(a - b) < ROOM_TOLERANCE_M;

/**
 * EBATT-543 (#1128, D-3): the form to open with. Layers, lowest first: `current` (the
 * hook's state), this calculator's saved inputs, then every value the project holds
 * (hydrateH2VentFromProject). Never throws.
 */
export function openH2VentForm(project: ProjectContext | null, current: H2VentInputs): H2VentOpen {
  const base: H2VentInputs = { ...current, ...restorableH2VentInputs(project?.h2VentResult) };
  const held = hydrateH2VentFromProject(project, base);
  const room = project?.roomDimensions;
  return {
    form: {
      ...base,
      batteryType: held.batteryType,
      numCells: held.numCells,
      batteryCapacity: held.batteryCapacity,
      length: held.length,
      width: held.width,
      height: held.height,
      ambientTemp: held.ambientTemp,
    },
    batterySource: held.batterySource ?? null,
    roomFromProject: room?.lengthM != null && room.widthM != null && room.heightM != null,
  };
}

// ---------------------------------------------------------------------------
// buildH2VentPatch
// ---------------------------------------------------------------------------

interface BuildH2VentPatchInput {
  h2VentResult: unknown;
  currentStage: WorkflowStage;
  /** EBATT-543 (#1128): the form that produced h2VentResult. Stored inside it as `inputs`. */
  inputs?: H2VentInputs;
  /**
   * EBATT-543 (D-6): the project's room, passed only once the user changed the room this
   * visit. With `inputs`, a complete form room that differs from it is written back.
   */
  replaceRoom?: RoomDimensions;
}

/**
 * Builds a ProjectContextPatch from H2 Venting calculator state after
 * a successful calculation. Does NOT advance stage (IEEE 485 already set
 * stage 4) and sends no stageStatuses (EBATT-550, D5: derived on read). Writes
 * h2VentResult; with `inputs` the result carries them as `h2VentResult.inputs`
 * (EBATT-543 D-1), and with `inputs` + `replaceRoom` a changed, complete form
 * room is written as `roomDimensions` (D-6).
 */
export function buildH2VentPatch(input: BuildH2VentPatchInput): ProjectContextPatch {
  const patch: ProjectContextPatch = {
    // EBATT-543 (D-1): with `inputs`, the stored result carries the form that produced it.
    h2VentResult: input.inputs && isRecord(input.h2VentResult)
      ? { ...input.h2VentResult, inputs: input.inputs }
      : input.h2VentResult,
  };

  // EBATT-543 (D-6): a room the user changed this visit, when it differs from the project's.
  const room = input.inputs && input.replaceRoom ? h2FormRoom(input.inputs) : null;
  const held = input.replaceRoom;
  if (room && !(sameMetres(room.lengthM, held?.lengthM) && sameMetres(room.widthM, held?.widthM)
    && sameMetres(room.heightM, held?.heightM))) {
    patch.roomDimensions = room;
  }

  return patch;
}

// ---------------------------------------------------------------------------
// EBATT-546: DC System Configurator hydration (#1132)
// ---------------------------------------------------------------------------

/** EBATT-546: the DC configurator form fields a project can supply. */
export type DcPrefillField = 'nominalBatteryVoltage' | 'batteryTemperatureDegreesC' | 'designMarginPercent' | 'loads' | 'loadDuration';

/** EBATT-546: what the DC configurator opens with. */
export interface DcConfiguratorOpen {
  /** Only the fields the project supplied (D-1); the caller merges it into its form. */
  patch: Partial<DcConfiguratorFormState>;
  /** The supplied fields in the order voltage, temperature, margin, loads or load duration — for the pre-fill note. */
  fields: DcPrefillField[];
  /** The project's voltage when it is not a catalog voltage; `patch` holds the nearest one (D-2). */
  voltageFrom: number | null;
  /** The project's temperature basis when it is not tabulated; `patch` holds the tabulated one (D-3). */
  temperatureFrom: number | null;
  /** True when the margin came from the filed IEEE 485 result because the project holds no D8 margin (D-4). */
  marginFromIeee485: boolean;
}

/** dcSystemCalculateInputSchema's load-count bound (dc-system-schemas.ts:41). */
const DC_MAX_LOADS = 50;

/** EBATT-546 (D-3): the highest tabulated temperature at or below `t`; the lowest one when `t` is below the table. */
function dcTableTemperature(t: number): number {
  const atOrBelow = DC_TEMPERATURE_DEGREES_C.filter((v) => v <= t);
  return atOrBelow.length > 0 ? atOrBelow[atOrBelow.length - 1] : DC_TEMPERATURE_DEGREES_C[0];
}

/** EBATT-546 (D-4): a margin multiplier (1.15) as the DC form's percent (15); null outside 1–2. */
function dcMarginPercent(factor: unknown): number | null {
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor < 1 || factor > 2) return null;
  return Math.round((factor - 1) * 10_000) / 100;
}

/**
 * EBATT-546 (D-5): one row per project step with the step's own power and duration, so the
 * energy is unchanged; the longest step (the earliest on a tie) is the continuous row. Null
 * when there are no steps, more than the form takes, or a row dcLoadSchema rejects.
 */
function dcLoadRows(steps: ProjectContext['loadProfile']['steps'] | undefined): DcLoadFormRow[] | null {
  if (!steps || steps.length === 0 || steps.length > DC_MAX_LOADS) return null;
  const longest = steps.reduce((best, s, i) => (s.durationMinutes > steps[best].durationMinutes ? i : best), 0);
  const rows = steps.map((s, i) => ({
    id: i + 1,
    isContinuous: i === longest,
    // kW → W. The rounding removes float noise from the multiplication, not precision.
    powerWatts: Math.round(s.loadKw * 1_000_000) / 1_000,
    durationMinutes: s.durationMinutes,
  }));
  return rows.every((r) => dcLoadSchema.safeParse(r).success) ? rows : null;
}

/**
 * EBATT-546 (#1132): the project's voltage, battery temperature, design margin and load profile
 * (or, with no steps, the backup time as the continuous row's duration — EBATT-554)
 * as DC configurator form fields. A field the project does not hold stays out of `patch`, so the
 * form keeps its own value. Never throws.
 */
export function openDcConfiguratorForm(project: ProjectContext | null): DcConfiguratorOpen {
  const open: DcConfiguratorOpen = { patch: {}, fields: [], voltageFrom: null, temperatureFrom: null, marginFromIeee485: false };
  if (!project) return open;

  const voltage = project.systemVoltageV;
  if (isPositive(voltage)) {
    const catalog = snapCatalogVoltage(voltage);
    open.patch.nominalBatteryVoltage = catalog;
    if (catalog !== voltage) open.voltageFrom = voltage;
    open.fields.push('nominalBatteryVoltage');
  }

  // D-3: the D8 sizing basis, else the site minimum — hydrateIEEE485FromProject's order.
  const basis = project.sizingInputs?.sizingTemperatureC ?? project.temperatureRangeC?.min;
  if (typeof basis === 'number' && Number.isFinite(basis)) {
    const tabulated = dcTableTemperature(basis);
    open.patch.batteryTemperatureDegreesC = tabulated;
    if (tabulated !== basis) open.temperatureFrom = basis;
    open.fields.push('batteryTemperatureDegreesC');
  }

  // D-4: the D8 margin, else the margin the filed IEEE 485 result was sized with.
  const held = dcMarginPercent(project.sizingInputs?.designMarginFactor);
  const filed = isRecord(project.ieee485Result) ? dcMarginPercent(project.ieee485Result.designMargin) : null;
  const margin = held ?? filed;
  if (margin !== null) {
    open.patch.designMarginPercent = margin;
    open.marginFromIeee485 = held === null;
    open.fields.push('designMarginPercent');
  }

  const loads = dcLoadRows(project.loadProfile?.steps);
  const backup = project.backupTimeMinutes;
  if (loads) {
    open.patch.loads = loads;
    open.fields.push('loads');
  } else if (!project.loadProfile?.steps?.length && isPositive(backup)
    && dcLoadSchema.shape.durationMinutes.safeParse(backup).success) {
    // EBATT-554 (#1235 b, D-5): no steps — the continuous row runs for the backup time; its power stays blank.
    open.patch.loads = [{ id: 1, isContinuous: true, powerWatts: '', durationMinutes: backup }];
    open.fields.push('loadDuration');
  }
  return open;
}

// ---------------------------------------------------------------------------
// EBATT-204 Sprint 1: Battery Search hydration helpers
// ---------------------------------------------------------------------------

/** ProjectContext application → Battery Search form applicationType */
const APP_PC_TO_BS: Record<string, string> = {
  telecom: 'telecom',
  data_center: 'data_center',
  substation: 'substation',
  ups: 'data_center',
  off_grid: 'telecom',
  hybrid: 'telecom',
  other: '',
};

export interface BatterySearchHydration {
  applicationType: string;
  chemistry: string;
  systemVoltage: number;
  minCapacityAh: string | number;
  temperatureMin: string;
  temperatureMax: string;
  /** EBATT-548 (#1129, D-4): the project's backup time for Backup Time (minutes); absent when not held. */
  backupTimeMinutes?: string;
  /** EBATT-548 (#1129, D-3): the project's D8 design life in whole years; absent when not held. The page shows it pending. */
  designLifeMinYears?: string;
}

/**
 * Maps ProjectContext fields to Battery Search form values.
 * Returns `defaults` for any null/missing field — never throws.
 * EBATT-548 (#1129): also the backup time and the D8 design life.
 *
 * NOTE (R1): The spec uses `ieee485Result.requiredAh` but the live IEEE 485
 * engine emits `requiredCellCapacity` (src/lib/calculations/shared/types.ts:47).
 * Both paths are checked so that hydration works with current production data
 * while preserving spec test compatibility.
 */
export function hydrateBatterySearchFromProject(
  p: ProjectContext | null,
  defaults: BatterySearchHydration,
): BatterySearchHydration {
  if (!p) return defaults;

  const ieee485 = p.ieee485Result as
    | { requiredAh?: number; requiredCellCapacity?: number }
    | null;
  const requiredAh = ieee485?.requiredAh ?? ieee485?.requiredCellCapacity;
  const designLife = p.sizingInputs?.designLifeYears;

  return {
    applicationType: p.application
      ? (APP_PC_TO_BS[p.application] ?? defaults.applicationType)
      : defaults.applicationType,
    chemistry: p.chemistryPreference ?? defaults.chemistry,
    systemVoltage: p.systemVoltageV ?? defaults.systemVoltage,
    minCapacityAh: requiredAh ?? defaults.minCapacityAh,
    temperatureMin:
      p.temperatureRangeC?.min != null
        ? String(p.temperatureRangeC.min)
        : defaults.temperatureMin,
    temperatureMax:
      p.temperatureRangeC?.max != null
        ? String(p.temperatureRangeC.max)
        : defaults.temperatureMax,
    // EBATT-548 (#1129): optional keys, so defaults written before them still type-check.
    backupTimeMinutes: isPositive(p.backupTimeMinutes) ? String(p.backupTimeMinutes) : defaults.backupTimeMinutes,
    designLifeMinYears: isPositive(designLife) ? String(designLife) : defaults.designLifeMinYears,
  };
}

/**
 * Builds a ProjectContextPatch for a shortlist add/remove.
 * - Add is idempotent (no duplicate), capped at 64 entries.
 * - Remove filters by batteryId.
 * Returns an empty patch when add is a no-op.
 */
export function buildShortlistPatch(
  currentIds: string[],
  action: { type: 'add' | 'remove'; batteryId: string },
): ProjectContextPatch {
  if (action.type === 'add') {
    if (currentIds.includes(action.batteryId)) return {};
    return {
      shortlistBatteryIds: [...currentIds, action.batteryId].slice(0, 64),
    };
  }
  return {
    shortlistBatteryIds: currentIds.filter((id) => id !== action.batteryId),
  };
}

/**
 * Builds a ProjectContextPatch for "Use in this project" on a Battery Search
 * result row. Sets selectedBattery.batteryId and advances stage to max(5, prior).
 * When the selection engine's configuration and/or a frozen battery snapshot are
 * provided (EBATT-248 Sprint 2), they are persisted; both are optional for back-compat.
 *
 * EBATT-550 (D5): no stageStatuses. A re-selection after a layout is marked stale by
 * the server from the layout basis (EBATT-545).
 */
export function buildSelectedBatteryPatch(input: {
  batteryId: string;
  priorStage: number;
  /** From the selection engine's RankedBattery.configuration. Optional/back-compat. */
  configuration?: { cellsInSeries: number; stringsInParallel: number; totalUnits: number } | null;
  /** Frozen battery facts captured at selection time. Optional/back-compat. */
  snapshot?: BatterySnapshot | null;
}): ProjectContextPatch {
  return {
    selectedBattery: {
      batteryId: input.batteryId,
      userBatteryId: null,
      quantity: input.configuration?.totalUnits ?? null,
      // Configuration.cellsInSeries is units-in-series (engine computes
      // round(systemVoltage / batteryVoltage)) despite its name — the
      // seriesGroups mapping is correct per spec EBATT-248 §2.
      seriesGroups: input.configuration?.cellsInSeries ?? null,
      parallelGroups: input.configuration?.stringsInParallel ?? null,
      snapshot: input.snapshot ?? null,
    },
    stage: Math.max(input.priorStage, 5) as WorkflowStage,
  };
}

// ---------------------------------------------------------------------------
// EBATT-205 Sprint 1: Room Layout 2D hydration helpers
// ---------------------------------------------------------------------------

export interface RoomLayoutHydration {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  /** Hint derived from ieee485Result — total number of cells/batteries to place. */
  cabinetCount: number | null;
  /** Drives the battery-row fetch in the client. */
  batteryId: string | null;
}

/**
 * Maps ProjectContext fields to Room Layout 2D calculator form values.
 * Returns `defaults` for any null/missing field — never throws.
 *
 * Hint resolution for `cabinetCount`: prefers `ieee485Result.cellCount`
 * (spec-locked name), falls back to `cellsInSeries` (live IEEE 485 engine
 * field — see note in hydrateBatterySearchFromProject for the same pattern).
 */
export function hydrateRoomLayoutFromProject(
  p: ProjectContext | null,
  defaults: RoomLayoutHydration,
): RoomLayoutHydration {
  if (!p) return defaults;

  const result: RoomLayoutHydration = { ...defaults };

  if (p.roomDimensions?.lengthM != null && Number.isFinite(p.roomDimensions.lengthM)) {
    result.roomLength = String(p.roomDimensions.lengthM);
  }
  if (p.roomDimensions?.widthM != null && Number.isFinite(p.roomDimensions.widthM)) {
    result.roomWidth = String(p.roomDimensions.widthM);
  }
  if (p.roomDimensions?.heightM != null && Number.isFinite(p.roomDimensions.heightM)) {
    result.roomHeight = String(p.roomDimensions.heightM);
  }

  const ieee485 = p.ieee485Result as
    | { cellCount?: number; cellsInSeries?: number }
    | null;
  const count = ieee485?.cellCount ?? ieee485?.cellsInSeries;
  if (count != null && Number.isFinite(count) && count > 0 && Number.isInteger(count)) {
    result.cabinetCount = count;
  } else {
    result.cabinetCount = null;
  }

  result.batteryId = p.selectedBattery?.batteryId ?? null;

  return result;
}

interface BuildRoomLayoutPatchInput {
  roomDimensions: RoomDimensionsInput;
  cabinetPlacements: unknown[];
  clearanceValidation: unknown;
  priorStage: number;
}

interface RoomDimensionsInput {
  lengthM: number | null;
  widthM: number | null;
  heightM: number | null;
}

/**
 * Builds a ProjectContextPatch for a Room Layout 2D candidate selection.
 *
 * - Writes `roomDimensions`, `cabinetPlacements`, `clearanceValidation` in a
 *   single patch (spec §2.1 — avoid split state).
 * - Stage advances to max(9, priorStage) — never regresses.
 * - No stageStatuses (EBATT-550, D5: derived on read).
 * - The helper does not re-validate placements / clearance — the optimizer
 *   owns that contract.
 */
export function buildRoomLayoutPatch(
  input: BuildRoomLayoutPatchInput,
): ProjectContextPatch {
  return {
    roomDimensions: input.roomDimensions,
    cabinetPlacements: input.cabinetPlacements,
    clearanceValidation: input.clearanceValidation,
    stage: Math.max(9, input.priorStage) as WorkflowStage,
  };
}

// ---------------------------------------------------------------------------
// EBATT-206 Sprint 2: Room Layout 3D hydration helpers
// ---------------------------------------------------------------------------

export interface RoomLayout3DHydration {
  roomLengthM: number | null;
  roomWidthM: number | null;
  roomHeightM: number | null;
  batteryId: string | null;
  cabinetPlacements: unknown[];
  terminalClearanceMm: number;
  layoutArtifacts: LayoutArtifacts;
  /** Corrected block count for the studio (SystemTopology.totalBlocks). null when not derivable. */
  batteryCountHint: number | null;
  // EBATT-270: battery model + physical defaults sourced from selectedBattery.snapshot.
  /** Snapshot dimensionsMm.widthMm → form batteryWidth (mm). null when no snapshot. */
  batteryWidthMm: number | null;
  /** Snapshot dimensionsMm.lengthMm → form batteryDepth (mm). null when no snapshot. */
  batteryDepthMm: number | null;
  /** Snapshot dimensionsMm.heightMm → form batteryHeight (mm). null when no snapshot. */
  batteryHeightMm: number | null;
  /** Snapshot blockVoltageV → form batteryNominalVoltage (V). null when no snapshot. */
  batteryNominalVoltageV: number | null;
  /** Display-only model name for the picker summary card. null when no snapshot. */
  batteryModel: string | null;
  /** Display-only manufacturer for the picker summary card. null when no snapshot. */
  batteryManufacturer: string | null;
  /** Display-only chemistry for the picker summary card. null when no snapshot. */
  batteryChemistry: string | null;
  /** Display-only capacity (Ah) for the picker summary card. null when no snapshot. */
  batteryCapacityAh: number | null;
  /** Display-only mass (kg) for the picker summary card. null/absent → omitted. */
  batteryWeightKg: number | null;
}

/**
 * Maps ProjectContext fields to Room Layout 3D client form + scene values.
 * Returns `defaults` for any null/missing field — never throws.
 *
 * - `terminalClearanceMm` is not stored in PC; always returns the default.
 * - `cabinetPlacements` falls back to defaults when PC stores a non-array
 *   (defensive against legacy / malformed records).
 */
export function hydrateRoomLayout3DFromProject(
  p: ProjectContext | null,
  defaults: RoomLayout3DHydration,
): RoomLayout3DHydration {
  if (!p) return defaults;

  // EBATT-248 Sprint 3: derive the physical block count (not raw cellsInSeries)
  // via the authoritative topology function. Snapshot absent (pre-Sprint-2 rows)
  // → fallback-quantity; no selection → null.
  const sb = p.selectedBattery;
  const snap = sb?.snapshot ?? null;
  // EBATT-270: snapshot physical dimensions (null when no snapshot / legacy row).
  const dims = snap?.dimensionsMm ?? null;
  const topology = sb
    ? deriveSystemTopology(
        p.ieee485Result as { cellsInSeries?: number } | null,
        snap ? { cellCount: snap.cellCount, chemistry: snap.chemistry } : null,
        { parallelGroups: sb.parallelGroups ?? null, quantity: sb.quantity ?? null },
      )
    : null;

  return {
    roomLengthM:
      p.roomDimensions?.lengthM != null && Number.isFinite(p.roomDimensions.lengthM)
        ? p.roomDimensions.lengthM
        : defaults.roomLengthM,
    roomWidthM:
      p.roomDimensions?.widthM != null && Number.isFinite(p.roomDimensions.widthM)
        ? p.roomDimensions.widthM
        : defaults.roomWidthM,
    roomHeightM:
      p.roomDimensions?.heightM != null && Number.isFinite(p.roomDimensions.heightM)
        ? p.roomDimensions.heightM
        : defaults.roomHeightM,
    batteryId: p.selectedBattery?.batteryId ?? defaults.batteryId,
    cabinetPlacements: Array.isArray(p.cabinetPlacements)
      ? p.cabinetPlacements
      : defaults.cabinetPlacements,
    terminalClearanceMm: defaults.terminalClearanceMm,
    layoutArtifacts: p.layoutArtifacts ?? defaults.layoutArtifacts,
    batteryCountHint: topology?.totalBlocks ?? defaults.batteryCountHint,
    // EBATT-270: pre-fill battery model/dimensions/voltage from the snapshot.
    // Axis mapping matches BatteryPickerSection: widthMm→batteryWidth,
    // lengthMm→batteryDepth, heightMm→batteryHeight, blockVoltageV→nominalVoltage.
    batteryWidthMm: dims?.widthMm ?? defaults.batteryWidthMm,
    batteryDepthMm: dims?.lengthMm ?? defaults.batteryDepthMm,
    batteryHeightMm: dims?.heightMm ?? defaults.batteryHeightMm,
    batteryNominalVoltageV: snap?.blockVoltageV ?? defaults.batteryNominalVoltageV,
    batteryModel: snap?.model ?? defaults.batteryModel,
    batteryManufacturer: snap?.manufacturer ?? defaults.batteryManufacturer,
    batteryChemistry: snap?.chemistry ?? defaults.batteryChemistry,
    batteryCapacityAh: snap?.capacityAh ?? defaults.batteryCapacityAh,
    batteryWeightKg: snap?.weightKg ?? defaults.batteryWeightKg,
  };
}

/**
 * Builds a ProjectContextPatch carrying new layoutArtifacts (e.g. after
 * uploading a GLB export to R2). Ships dormant in Sprint 2 — no current call
 * site; available for future R2 upload feature.
 */
export function buildLayoutArtifactsPatch(
  artifacts: LayoutArtifacts,
): ProjectContextPatch {
  return { layoutArtifacts: artifacts };
}

// ---------------------------------------------------------------------------
// EBATT-207 Sprint 1: H2 Zones hydration helpers
// ---------------------------------------------------------------------------

/** Axis-aligned bounding box (meters) derived from a set of rack placements. */
export interface H2ZoneBounds {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface H2ZonesHydration {
  /** Meters as string — matches H2ZonesClient FormState shape. */
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  /** null = no placements present, client falls back to manual mode. */
  batteryBounds: H2ZoneBounds | null;
  /** false when chemistryPreference is lithium (EN 50272-2 doesn't apply). */
  chemistryIsH2Producing: boolean;
}

/** Fallback square (m) for entries without footprint keys — every persisted `BatteryPosition` today (#1534). */
const DEFAULT_PLACEMENT_FOOTPRINT_M = 0.6;

/** Chemistry tokens (lowercased) treated as non-H2-producing. */
const LITHIUM_TOKENS: ReadonlySet<string> = new Set([
  'lifepo4',
  'li-ion',
  'lithium',
]);

/**
 * Reads a numeric field from an unknown object via a chain of candidate keys.
 * Returns the first finite numeric value found, else `undefined`.
 */
function pickFiniteNumber(
  obj: Record<string, unknown> | undefined | null,
  keys: readonly string[],
): number | undefined {
  if (!obj || typeof obj !== 'object') return undefined;
  for (const k of keys) {
    const v = (obj as Record<string, unknown>)[k];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
  }
  return undefined;
}

/**
 * Derives a bounding-box around all rack placements.
 *
 * Input shape is `unknown[]` because PC stores `cabinetPlacements` as `unknown`.
 * Accepts two shapes:
 *
 * - `{ position: { x, y }, footprint: { x, y } }`
 *   (plus tolerated variants `footprint: { widthM, depthM }` or `{ w, d }`)
 * - EBATT-205:     `{ x, y, z?, rackId?, ... }` (`BatteryPosition`) — no footprint
 *
 * For both shapes `(x, y)` is the optimizer's minimum corner (scene-frame.ts,
 * #1534), so each entry spans `[x, x + fpW] × [y, y + fpD]`. The 0.6 m square
 * is a fallback for entries without footprint keys, which today is every
 * persisted entry.
 *
 * Callers: hydrateH2ZonesFromProject only (/h2-zones, redirected while LEGACY_2D_REDIRECTS_ENABLED). The studio Safety panel takes its zone from the drawn scene (batteryZoneFromScene, scene-battery-zone.ts, #1534).
 *
 * Returns `null` for empty or non-array input.
 */
export function deriveBatteryZoneBounds(placements: unknown[]): H2ZoneBounds | null {
  if (!Array.isArray(placements) || placements.length === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const raw of placements) {
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Record<string, unknown>;

    const posObj = (p.position as Record<string, unknown> | undefined) ?? p;
    const x = pickFiniteNumber(posObj, ['x']) ?? 0;
    const y = pickFiniteNumber(posObj, ['y']) ?? 0;

    const fpObj = p.footprint as Record<string, unknown> | undefined;
    const fpW =
      pickFiniteNumber(fpObj, ['x', 'widthM', 'w', 'width']) ??
      DEFAULT_PLACEMENT_FOOTPRINT_M;
    const fpD =
      pickFiniteNumber(fpObj, ['y', 'depthM', 'd', 'depth']) ??
      DEFAULT_PLACEMENT_FOOTPRINT_M;

    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x + fpW > maxX) maxX = x + fpW;
    if (y + fpD > maxY) maxY = y + fpD;
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null;

  return {
    x: minX,
    y: minY,
    width: maxX - minX,
    depth: maxY - minY,
  };
}

/**
 * Maps ProjectContext fields to H2 Zones calculator form + auto-mode inputs.
 * Returns `defaults` for any null/missing field — never throws.
 *
 * - Room dims: reads `roomDimensions.{lengthM, widthM, heightM}`; requires
 *   finite positive values (per Fallback F-2, treats explicit 0 as "not set").
 * - Battery bounds: calls `deriveBatteryZoneBounds(cabinetPlacements)`.
 *   `null` means manual entry mode in the client.
 * - Chemistry: compares `p.chemistryPreference` (case-insensitive exact match)
 *   against the lithium token set. Default when null → true (conservative;
 *   keeps the form available rather than hiding it for unknown chemistries).
 */
export function hydrateH2ZonesFromProject(
  p: ProjectContext | null,
  defaults: H2ZonesHydration,
): H2ZonesHydration {
  if (!p) return defaults;

  const roomLength =
    p.roomDimensions?.lengthM != null &&
    Number.isFinite(p.roomDimensions.lengthM) &&
    p.roomDimensions.lengthM > 0
      ? String(p.roomDimensions.lengthM)
      : defaults.roomLength;

  const roomWidth =
    p.roomDimensions?.widthM != null &&
    Number.isFinite(p.roomDimensions.widthM) &&
    p.roomDimensions.widthM > 0
      ? String(p.roomDimensions.widthM)
      : defaults.roomWidth;

  const roomHeight =
    p.roomDimensions?.heightM != null &&
    Number.isFinite(p.roomDimensions.heightM) &&
    p.roomDimensions.heightM > 0
      ? String(p.roomDimensions.heightM)
      : defaults.roomHeight;

  const batteryBounds = Array.isArray(p.cabinetPlacements)
    ? deriveBatteryZoneBounds(p.cabinetPlacements)
    : null;

  const chemKey = p.chemistryPreference?.toLowerCase() ?? null;
  const chemistryIsH2Producing = chemKey == null ? true : !LITHIUM_TOKENS.has(chemKey);

  return {
    roomLength,
    roomWidth,
    roomHeight,
    batteryBounds,
    chemistryIsH2Producing,
  };
}

interface BuildH2ZonePatchInput {
  h2ZoneResult: unknown;
  priorStage: number;
}

/**
 * Builds a ProjectContextPatch after a successful H2 zone calculation.
 *
 * - Stage advances to max(9, priorStage) — never regresses.
 * - No stageStatuses (EBATT-550, D5: derived on read).
 * - Reduces the H2VisualizationResult to its persisted H2ZoneSummary
 *   (EBATT-245) — the up-to-2,500-cell grid is never written to D1.
 */
export function buildH2ZonePatch(input: BuildH2ZonePatchInput): ProjectContextPatch {
  return {
    h2ZoneResult: summariseH2ZoneResult(input.h2ZoneResult as H2VisualizationResult),
    stage: Math.max(9, input.priorStage) as WorkflowStage,
  };
}

// ---------------------------------------------------------------------------
// Exported maps (for Sprint 2 and testing)
// ---------------------------------------------------------------------------

export { CHEMISTRY_TO_CALC, CALC_TO_CHEMISTRY, APPLICATION_TO_INDUSTRY, INDUSTRY_TO_APPLICATION, CHEMISTRY_TO_H2_TYPE, APP_PC_TO_BS };
