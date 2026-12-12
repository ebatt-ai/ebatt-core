/**
 * Chemistry-specific installation and maintenance content generators (EBATT-054 Sprint 1).
 * Content is static typed data selected by chemistry — not AI-generated.
 */

import { mapChemistry } from './chemistry-helpers';

/** Context gathered from workflow state for content generation. */
export interface InstallationContext {
  batteryModel: string;
  chemistry: string;
  chemistryName: string;
  quantity: number;
  systemVoltage: number;
  capacity: number;
  cellsInSeries: number;
  roomDimensions?: { length: number; width: number; height: number };
  seismicZone?: string;
  h2AirflowRate?: number;
  temperature?: number;
}

export interface ChecklistItem {
  item: string;
  detail?: string;
  critical?: boolean;
}

export interface InstallationContent {
  preInstallationChecks: ChecklistItem[];
  handlingInstructions: ChecklistItem[];
  seismicRestraint: ChecklistItem[] | null;
  ventilationVerification: ChecklistItem[];
  electricalConnectionSequence: ChecklistItem[];
  commissioningTests: ChecklistItem[];
}

export interface MaintenanceTask {
  task: string;
  frequency: string;
  procedure: string;
  acceptanceCriteria: string;
}

export interface MaintenanceContent {
  calendar: MaintenanceTask[];
  visualInspection: ChecklistItem[];
  electricalTesting: ChecklistItem[];
  replacementCriteria: string[];
  spareParts: string[];
  emergencyProcedures: string[];
}

/** Map chemistry string to display name. */
export function chemistryDisplayName(mapped: string): string {
  switch (mapped) {
    case 'vrla': return 'VRLA (Valve-Regulated Lead-Acid)';
    case 'vla': return 'VLA (Vented Lead-Acid / Flooded)';
    case 'lithium': return 'LiFePO4 (Lithium Iron Phosphate)';
    case 'nicad': return 'NiCd (Nickel-Cadmium)';
    default: return 'VRLA (Valve-Regulated Lead-Acid)';
  }
}

/** Build an InstallationContext from workflow data. */
export function buildInstallationContext(data: {
  requirements: Record<string, unknown> | null;
  sizingResult: Record<string, unknown> | null;
  spatialResult: Record<string, unknown> | null;
  steps?: Array<{ step: string; status: string; input_params?: Record<string, unknown> }>;
  selectedBatteryId?: string | null;
}): InstallationContext {
  const req = data.requirements ?? {};
  const sizing = data.sizingResult ?? {};
  const spatial = data.spatialResult ?? {};
  const chemStr = String(req.chemistry ?? 'vrla');
  const mapped = mapChemistry(chemStr);

  const roomDims = spatial.room ?? spatial.roomDimensions;
  let roomDimensions: InstallationContext['roomDimensions'];
  if (roomDims && typeof roomDims === 'object') {
    const rd = roomDims as Record<string, unknown>;
    roomDimensions = {
      length: Number(rd.length ?? 0),
      width: Number(rd.width ?? 0),
      height: Number(rd.height ?? rd.ceilingHeight ?? 3),
    };
  }

  let h2AirflowRate: number | undefined;
  const h2Step = data.steps?.find(s => s.step === 'h2_venting' || s.step === 'hydrogen_venting');
  if (h2Step?.input_params) {
    h2AirflowRate = Number(h2Step.input_params.airflowRate ?? h2Step.input_params.requiredAirflow ?? 0) || undefined;
  }

  return {
    batteryModel: String(req.batteryModel ?? req.selectedBatteryModel ?? 'Selected Battery'),
    chemistry: mapped,
    chemistryName: chemistryDisplayName(mapped),
    quantity: Number(sizing.cellsInSeries ?? req.quantity ?? 0),
    systemVoltage: Number(req.systemVoltage ?? req.dcVoltage ?? 125),
    capacity: Number(sizing.requiredCellCapacity ?? sizing.stringCapacity ?? 0),
    cellsInSeries: Number(sizing.cellsInSeries ?? 0),
    roomDimensions,
    seismicZone: req.seismicZone ? String(req.seismicZone) : undefined,
    h2AirflowRate,
    temperature: req.temperature != null ? Number(req.temperature) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Installation Content by Chemistry
// ---------------------------------------------------------------------------

function vrlaPreInstallationChecks(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: 'Verify battery room ventilation system is operational', detail: 'EN 50272-2 compliant airflow required for hydrogen dissipation', critical: true },
    { item: 'Confirm rack/cabinet installation is complete and level', detail: 'Racks must be bolted to floor per manufacturer specs' },
    { item: `Verify ${ctx.cellsInSeries} cell positions are available in racks` },
    { item: 'Check ambient temperature is within 15-30°C range', detail: ctx.temperature ? `Design temperature: ${ctx.temperature}°C` : undefined },
    { item: 'Ensure acid spill containment is in place', critical: true },
    { item: 'Confirm DC disconnect switch is in OFF position', critical: true },
    { item: 'Verify torque wrench and insulated tools are available' },
    { item: 'Review manufacturer installation manual for model-specific requirements', detail: `Battery model: ${ctx.batteryModel}` },
  ];
}

function vrlaHandlingInstructions(): ChecklistItem[] {
  return [
    { item: 'Maintain upright orientation at all times', detail: 'VRLA cells contain immobilized electrolyte but must not be inverted', critical: true },
    { item: 'Wear acid-resistant gloves and safety glasses (acid spill PPE)', critical: true },
    { item: 'Lift cells using approved lifting equipment — do not drag across rack shelves' },
    { item: 'Do not stack cells beyond manufacturer-specified limits' },
    { item: 'Allow cells to acclimate to room temperature before installation (minimum 4 hours)' },
    { item: 'Inspect each cell for shipping damage: cracks, bulging, leakage, or terminal corrosion' },
    { item: 'Keep flame and sparks away from battery area during installation' },
  ];
}

function vrlaVentilation(ctx: InstallationContext): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { item: 'Verify room ventilation meets EN 50272-2 requirements for VRLA batteries', critical: true },
    { item: 'Confirm air intake is at low level and exhaust at high level' },
    { item: 'Check that ventilation runs continuously or is interlocked with charger' },
  ];
  if (ctx.h2AirflowRate) {
    items.push({ item: `Verify minimum airflow rate: ${ctx.h2AirflowRate.toFixed(2)} m³/h`, detail: 'Calculated per EN 50272-2 from battery parameters', critical: true });
  }
  return items;
}

function vrlaElectricalSequence(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: `Connect ${ctx.cellsInSeries} cells in series — negative terminal of cell N to positive terminal of cell N+1`, critical: true },
    { item: `Verify total string voltage: ${ctx.cellsInSeries} cells × 2.0V nominal = ${(ctx.cellsInSeries * 2.0).toFixed(0)}V`, detail: `System voltage: ${ctx.systemVoltage}V DC` },
    { item: 'Torque all terminal connections to manufacturer specification', detail: 'Record torque values on commissioning sheet' },
    { item: 'Apply anti-corrosion grease to all terminal connections' },
    { item: 'Install cell-to-cell interconnects in correct polarity sequence' },
    { item: 'Verify no tools or foreign objects remain on battery tops', critical: true },
    { item: 'Measure and record open circuit voltage (OCV) of each cell', detail: 'Expected: 2.10-2.15V per cell for VRLA' },
    { item: 'Connect battery string to DC panel — verify polarity before closing disconnect' },
  ];
}

function vrlaCommissioningTests(): ChecklistItem[] {
  return [
    { item: 'Measure total string OCV and record', critical: true },
    { item: 'Apply float charge and verify current acceptance' },
    { item: 'Check individual cell float voltages after 24 hours of charging' },
    { item: 'Perform initial impedance test on each cell — record baseline values' },
    { item: 'Verify charger float voltage setting matches manufacturer recommendation' },
    { item: 'Conduct acceptance capacity test per IEEE 450 or manufacturer procedure' },
    { item: 'Verify all alarm setpoints: low voltage, high voltage, ground fault' },
    { item: 'Document all baseline readings for future comparison' },
  ];
}

function lithiumPreInstallationChecks(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: 'Verify BMS (Battery Management System) is available and configured', critical: true },
    { item: 'Confirm thermal management system is operational', detail: 'LiFePO4 requires active or passive cooling', critical: true },
    { item: 'Verify rack/cabinet installation is complete and grounded' },
    { item: `Verify ${ctx.cellsInSeries} cell positions are available` },
    { item: 'Check ambient temperature is within 10-35°C range', detail: ctx.temperature ? `Design temperature: ${ctx.temperature}°C` : undefined },
    { item: 'Confirm DC disconnect switch is in OFF position', critical: true },
    { item: 'Verify insulated tools and Class 0 rubber gloves are available' },
    { item: 'Review manufacturer BMS configuration manual', detail: `Battery model: ${ctx.batteryModel}` },
  ];
}

function lithiumHandlingInstructions(): ChecklistItem[] {
  return [
    { item: 'Orientation is flexible — verify manufacturer mounting specifications' },
    { item: 'Wear Class 0 insulated rubber gloves for high-voltage DC work', critical: true },
    { item: 'Do not expose cells to temperatures above 60°C during handling' },
    { item: 'Inspect each module for shipping damage: dents, connector damage, BMS indicator status' },
    { item: 'Keep cells away from conductive materials to prevent short circuits', critical: true },
    { item: 'Allow cells to acclimate to room temperature before installation (minimum 2 hours)' },
    { item: 'Do not open cell enclosures — voiding warranty and risking thermal event' },
  ];
}

function lithiumVentilation(ctx: InstallationContext): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { item: 'Verify thermal management ventilation is operational', detail: 'LiFePO4 requires cooling airflow, not H2 ventilation', critical: true },
    { item: 'Confirm room HVAC can maintain temperature below 35°C under load' },
    { item: 'Verify smoke detection system is installed and tested' },
  ];
  if (ctx.roomDimensions) {
    items.push({ item: `Room dimensions: ${ctx.roomDimensions.length}m × ${ctx.roomDimensions.width}m × ${ctx.roomDimensions.height}m — verify adequate cooling volume` });
  }
  return items;
}

function lithiumElectricalSequence(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: 'Verify BMS is powered and in configuration mode before connecting cells', critical: true },
    { item: `Connect ${ctx.cellsInSeries} cells in series per manufacturer wiring diagram`, detail: `System voltage: ${ctx.systemVoltage}V DC` },
    { item: 'Torque all terminal connections to manufacturer specification' },
    { item: 'Connect BMS cell voltage monitoring leads to each cell tap point', critical: true },
    { item: 'Connect temperature sensors to designated cell positions' },
    { item: 'Verify BMS reads all cell voltages before connecting to DC bus' },
    { item: 'Set BMS parameters: cell overvoltage/undervoltage limits, temperature limits, balancing thresholds' },
    { item: 'Connect battery string to DC panel — verify polarity before closing disconnect' },
  ];
}

function lithiumCommissioningTests(): ChecklistItem[] {
  return [
    { item: 'Verify BMS reports all cells within normal voltage range (3.0-3.4V per cell)', critical: true },
    { item: 'Run BMS self-test and verify all protection functions' },
    { item: 'Charge to 100% SOC and verify cell balancing activates' },
    { item: 'Measure and record individual cell voltages at full charge' },
    { item: 'Verify communication interface between BMS and monitoring system' },
    { item: 'Perform acceptance capacity test per manufacturer procedure' },
    { item: 'Verify all alarm setpoints: cell over/under voltage, temperature, current limits' },
    { item: 'Document BMS configuration parameters and baseline cell voltages' },
  ];
}

function vlaPreInstallationChecks(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: 'Verify forced ventilation system is operational and sized per EN 50272-2', detail: 'VLA batteries produce the highest hydrogen emission rates', critical: true },
    { item: 'Confirm acid-resistant flooring and containment is installed', critical: true },
    { item: 'Verify eyewash station and safety shower are accessible within 10 seconds' },
    { item: 'Confirm reinforced racks are installed and anchored — VLA cells are heavy', detail: 'Racks must be rated for wet cell weight' },
    { item: `Verify ${ctx.cellsInSeries} cell positions are available in racks` },
    { item: 'Check ambient temperature is within 15-30°C range', detail: ctx.temperature ? `Design temperature: ${ctx.temperature}°C` : undefined },
    { item: 'Ensure electrolyte (sulfuric acid) supply and hydrometer are available' },
    { item: 'Confirm DC disconnect switch is in OFF position', critical: true },
    { item: 'Review manufacturer installation manual', detail: `Battery model: ${ctx.batteryModel}` },
  ];
}

function vlaHandlingInstructions(): ChecklistItem[] {
  return [
    { item: 'Maintain strictly upright orientation at all times — liquid electrolyte will spill', critical: true },
    { item: 'Wear full acid-resistant PPE: face shield, apron, gloves, boots (acid spill PPE)', critical: true },
    { item: 'Use approved lifting equipment rated for wet cell weight' },
    { item: 'Do not tilt cells more than 15° during transport' },
    { item: 'Inspect each cell for cracks, electrolyte leakage, or terminal damage' },
    { item: 'Fill cells with electrolyte to manufacturer-specified level if shipped dry' },
    { item: 'Allow cells to acclimate to room temperature before installation (minimum 4 hours)' },
    { item: 'Keep flame and sparks away — VLA cells emit hydrogen continuously', critical: true },
  ];
}

function vlaVentilation(ctx: InstallationContext): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { item: 'Verify forced ventilation meets EN 50272-2 requirements for VLA batteries', detail: 'VLA requires the highest ventilation rates of all lead-acid types', critical: true },
    { item: 'Confirm hydrogen detector is installed and calibrated', critical: true },
    { item: 'Verify ventilation is interlocked with charger — charger must shut down if ventilation fails' },
    { item: 'Confirm air intake at low level and exhaust at high level (hydrogen rises)' },
  ];
  if (ctx.h2AirflowRate) {
    items.push({ item: `Verify minimum airflow rate: ${ctx.h2AirflowRate.toFixed(2)} m³/h`, detail: 'Calculated per EN 50272-2 — VLA gassing factor is highest', critical: true });
  }
  return items;
}

function vlaElectricalSequence(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: `Connect ${ctx.cellsInSeries} cells in series — negative terminal of cell N to positive terminal of cell N+1`, critical: true },
    { item: `Verify total string voltage: ${ctx.cellsInSeries} cells × 2.0V nominal = ${(ctx.cellsInSeries * 2.0).toFixed(0)}V`, detail: `System voltage: ${ctx.systemVoltage}V DC` },
    { item: 'Torque all terminal connections to manufacturer specification' },
    { item: 'Apply anti-corrosion grease (petroleum jelly or NoOx) to terminals' },
    { item: 'Verify electrolyte levels are at manufacturer-specified marks before energizing' },
    { item: 'Measure and record specific gravity of each cell', detail: 'Expected: 1.215-1.225 at 25°C for standard flooded cells' },
    { item: 'Measure and record OCV of each cell', detail: 'Expected: 2.05-2.10V per cell for VLA' },
    { item: 'Connect battery string to DC panel — verify polarity before closing disconnect' },
  ];
}

function vlaCommissioningTests(): ChecklistItem[] {
  return [
    { item: 'Measure total string OCV and record', critical: true },
    { item: 'Apply initial charge (freshening charge if cells were shipped wet and filled)' },
    { item: 'Record specific gravity of each cell after initial charge stabilizes' },
    { item: 'Check individual cell float voltages after 48 hours of charging' },
    { item: 'Verify charger equalize voltage setting matches manufacturer recommendation' },
    { item: 'Conduct acceptance capacity test per IEEE 450' },
    { item: 'Verify all alarm setpoints: low voltage, high voltage, ground fault, H2 detector' },
    { item: 'Document all baseline readings: OCV, specific gravity, impedance' },
  ];
}

function nicadPreInstallationChecks(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: 'Verify battery room ventilation system is operational', detail: 'NiCd cells emit hydrogen during overcharge', critical: true },
    { item: 'Confirm alkali-resistant flooring and containment is installed', detail: 'NiCd uses potassium hydroxide (KOH) electrolyte — not acid' },
    { item: 'Verify rack/cabinet installation is complete and level' },
    { item: `Verify ${ctx.cellsInSeries} cell positions are available in racks` },
    { item: 'Check ambient temperature is within 0-40°C range', detail: ctx.temperature ? `Design temperature: ${ctx.temperature}°C` : 'NiCd has wider temperature tolerance than lead-acid' },
    { item: 'Confirm DC disconnect switch is in OFF position', critical: true },
    { item: 'Verify insulated tools and alkali-resistant PPE are available' },
    { item: 'Review manufacturer installation manual', detail: `Battery model: ${ctx.batteryModel}` },
  ];
}

function nicadHandlingInstructions(): ChecklistItem[] {
  return [
    { item: 'Maintain upright orientation for vented NiCd cells', detail: 'Sealed NiCd may be mounted in any orientation — check manufacturer specs' },
    { item: 'Wear alkali-resistant gloves and safety glasses', detail: 'KOH electrolyte causes chemical burns — different from acid PPE', critical: true },
    { item: 'Use approved lifting equipment — NiCd cells are dense' },
    { item: 'Inspect each cell for electrolyte leakage (white residue on terminals indicates KOH)' },
    { item: 'Allow cells to acclimate to room temperature before installation (minimum 4 hours)' },
    { item: 'Do not mix NiCd cells with lead-acid cells in the same rack or circuit', critical: true },
  ];
}

function nicadVentilation(ctx: InstallationContext): ChecklistItem[] {
  const items: ChecklistItem[] = [
    { item: 'Verify ventilation meets EN 50272-2 requirements for NiCd batteries', critical: true },
    { item: 'Confirm air exchange rate accounts for hydrogen emission during equalization charge' },
    { item: 'Check that ventilation runs continuously or is interlocked with charger' },
  ];
  if (ctx.h2AirflowRate) {
    items.push({ item: `Verify minimum airflow rate: ${ctx.h2AirflowRate.toFixed(2)} m³/h`, detail: 'Calculated per EN 50272-2', critical: true });
  }
  return items;
}

function nicadElectricalSequence(ctx: InstallationContext): ChecklistItem[] {
  return [
    { item: `Connect ${ctx.cellsInSeries} cells in series`, detail: `System voltage: ${ctx.systemVoltage}V DC (1.2V nominal per NiCd cell)`, critical: true },
    { item: `Verify total string voltage: ${ctx.cellsInSeries} cells × 1.2V nominal = ${(ctx.cellsInSeries * 1.2).toFixed(0)}V` },
    { item: 'Torque all terminal connections to manufacturer specification' },
    { item: 'Apply anti-corrosion grease suitable for alkaline environment' },
    { item: 'Verify electrolyte levels for vented cells' },
    { item: 'Measure and record OCV of each cell', detail: 'Expected: 1.25-1.30V per cell for NiCd' },
    { item: 'Connect battery string to DC panel — verify polarity before closing disconnect' },
  ];
}

function nicadCommissioningTests(): ChecklistItem[] {
  return [
    { item: 'Measure total string OCV and record', critical: true },
    { item: 'Apply initial charge per manufacturer procedure' },
    { item: 'Check individual cell voltages after 24 hours of float charging' },
    { item: 'Perform initial capacity test per IEEE 1106' },
    { item: 'Verify charger float and equalize voltage settings' },
    { item: 'Verify all alarm setpoints: low voltage, high voltage, ground fault' },
    { item: 'Document all baseline readings for future comparison' },
  ];
}

// ---------------------------------------------------------------------------
// Seismic content (chemistry-agnostic, only included when seismicZone is set)
// ---------------------------------------------------------------------------

function seismicRestraintContent(ctx: InstallationContext): ChecklistItem[] | null {
  if (!ctx.seismicZone) return null;
  return [
    { item: `Seismic zone: ${ctx.seismicZone} — verify rack seismic restraint per IEEE 693 / IBC requirements`, critical: true },
    { item: 'Confirm rack base plates are anchored to floor with seismic-rated fasteners' },
    { item: 'Install cross-bracing on multi-tier racks per seismic design requirements' },
    { item: 'Verify battery hold-down brackets or restraint bars are installed on each tier' },
    { item: 'Confirm flexible connections at battery string entry/exit points to absorb seismic movement' },
    { item: 'Review seismic qualification documentation from rack manufacturer' },
  ];
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/** Get chemistry-specific installation content for a given workflow context. */
export function getInstallationContent(chemistry: string, context: InstallationContext): InstallationContent {
  const mapped = mapChemistry(chemistry);

  switch (mapped) {
    case 'lithium':
      return {
        preInstallationChecks: lithiumPreInstallationChecks(context),
        handlingInstructions: lithiumHandlingInstructions(),
        seismicRestraint: seismicRestraintContent(context),
        ventilationVerification: lithiumVentilation(context),
        electricalConnectionSequence: lithiumElectricalSequence(context),
        commissioningTests: lithiumCommissioningTests(),
      };
    case 'vla':
      return {
        preInstallationChecks: vlaPreInstallationChecks(context),
        handlingInstructions: vlaHandlingInstructions(),
        seismicRestraint: seismicRestraintContent(context),
        ventilationVerification: vlaVentilation(context),
        electricalConnectionSequence: vlaElectricalSequence(context),
        commissioningTests: vlaCommissioningTests(),
      };
    case 'nicad':
      return {
        preInstallationChecks: nicadPreInstallationChecks(context),
        handlingInstructions: nicadHandlingInstructions(),
        seismicRestraint: seismicRestraintContent(context),
        ventilationVerification: nicadVentilation(context),
        electricalConnectionSequence: nicadElectricalSequence(context),
        commissioningTests: nicadCommissioningTests(),
      };
    default: // vrla
      return {
        preInstallationChecks: vrlaPreInstallationChecks(context),
        handlingInstructions: vrlaHandlingInstructions(),
        seismicRestraint: seismicRestraintContent(context),
        ventilationVerification: vrlaVentilation(context),
        electricalConnectionSequence: vrlaElectricalSequence(context),
        commissioningTests: vrlaCommissioningTests(),
      };
  }
}

// ---------------------------------------------------------------------------
// Maintenance Content by Chemistry
// ---------------------------------------------------------------------------

function vrlaMaintenanceCalendar(): MaintenanceTask[] {
  return [
    { task: 'Visual inspection', frequency: 'Quarterly', procedure: 'Inspect cells for swelling, cracks, leakage, terminal corrosion, and abnormal temperature', acceptanceCriteria: 'No visible damage, no corrosion, temperature within 5°C of ambient' },
    { task: 'Float voltage check', frequency: 'Monthly', procedure: 'Measure and record float voltage of each cell', acceptanceCriteria: 'All cells within ±0.03V of average float voltage' },
    { task: 'Impedance/conductance test', frequency: 'Semi-annually', procedure: 'Measure internal impedance of each cell using approved tester', acceptanceCriteria: 'No cell exceeds 150% of baseline impedance' },
    { task: 'Capacity test', frequency: 'Annually', procedure: 'Perform constant-current discharge test per IEEE 450', acceptanceCriteria: 'String capacity ≥ 80% of rated capacity' },
    { task: 'Connection resistance check', frequency: 'Annually', procedure: 'Measure resistance of all inter-cell and terminal connections', acceptanceCriteria: 'All connections within manufacturer specification' },
    { task: 'Charger output verification', frequency: 'Semi-annually', procedure: 'Verify charger float and equalize voltage settings and current limit', acceptanceCriteria: 'Settings match manufacturer recommendation' },
  ];
}

function vrlaVisualInspection(): ChecklistItem[] {
  return [
    { item: 'Check for cell swelling or bulging (indicates thermal runaway risk)', critical: true },
    { item: 'Inspect terminals for white/green corrosion' },
    { item: 'Verify no electrolyte leakage around valve seals' },
    { item: 'Check rack integrity and bolt tightness' },
    { item: 'Verify ventilation system operation' },
    { item: 'Inspect cable insulation for degradation' },
  ];
}

function vrlaElectricalTesting(): ChecklistItem[] {
  return [
    { item: 'Measure individual cell float voltages' },
    { item: 'Measure total string voltage' },
    { item: 'Record ripple current from charger' },
    { item: 'Perform impedance/conductance test on each cell' },
    { item: 'Check ground fault detection system' },
  ];
}

function lithiumMaintenanceCalendar(): MaintenanceTask[] {
  return [
    { task: 'BMS health check', frequency: 'Quarterly', procedure: 'Verify BMS firmware version, check all sensor readings, review alarm history and error logs', acceptanceCriteria: 'No active faults, all sensors reporting, firmware current' },
    { task: 'Cell balancing verification', frequency: 'Quarterly', procedure: 'Check cell voltage spread at full SOC and verify balancing function activates', acceptanceCriteria: 'Cell voltage spread < 50mV at full charge' },
    { task: 'Thermal sensor calibration', frequency: 'Annually', procedure: 'Verify temperature sensor accuracy against calibrated reference', acceptanceCriteria: 'All sensors within ±2°C of reference' },
    { task: 'Capacity test', frequency: 'Annually', procedure: 'Perform full charge/discharge cycle per manufacturer procedure', acceptanceCriteria: 'Capacity ≥ 80% of rated (≥ 70% if high-cycle application)' },
    { task: 'Connection integrity check', frequency: 'Semi-annually', procedure: 'Measure connection resistance, inspect terminal torque', acceptanceCriteria: 'All connections within specification' },
    { task: 'Cooling system check', frequency: 'Quarterly', procedure: 'Verify fan operation, clean filters, check coolant levels if liquid-cooled', acceptanceCriteria: 'All cooling functions operational, filters clean' },
  ];
}

function lithiumVisualInspection(): ChecklistItem[] {
  return [
    { item: 'Check module enclosures for damage, swelling, or discoloration', critical: true },
    { item: 'Inspect BMS indicator LEDs for fault conditions' },
    { item: 'Verify cooling system airflow is unobstructed' },
    { item: 'Check cable connections and insulation' },
    { item: 'Inspect fire suppression system (if installed)' },
    { item: 'Verify smoke detection system operation' },
  ];
}

function lithiumElectricalTesting(): ChecklistItem[] {
  return [
    { item: 'Review BMS logged data: cell voltages, temperatures, current history' },
    { item: 'Measure individual cell voltages at float/storage SOC' },
    { item: 'Verify BMS protection thresholds are correctly set' },
    { item: 'Check communication link between BMS and monitoring system' },
    { item: 'Verify ground fault detection' },
  ];
}

function vlaMaintenanceCalendar(): MaintenanceTask[] {
  return [
    { task: 'Electrolyte level check', frequency: 'Monthly', procedure: 'Check electrolyte level in each cell, top up with distilled water as needed', acceptanceCriteria: 'Electrolyte between min and max marks in all cells' },
    { task: 'Specific gravity measurement', frequency: 'Quarterly', procedure: 'Measure specific gravity of each cell using calibrated hydrometer', acceptanceCriteria: 'All cells within ±0.010 of average, corrected to 25°C' },
    { task: 'Equalizing charge', frequency: 'Per manufacturer schedule', procedure: 'Apply equalize charge voltage for specified duration', acceptanceCriteria: 'All cells within ±0.005 specific gravity after equalization' },
    { task: 'Capacity test', frequency: 'Annually', procedure: 'Perform constant-current discharge test per IEEE 450', acceptanceCriteria: 'String capacity ≥ 80% of rated capacity' },
    { task: 'Connection resistance check', frequency: 'Semi-annually', procedure: 'Measure resistance of all connections', acceptanceCriteria: 'All connections within specification' },
    { task: 'Impedance test', frequency: 'Semi-annually', procedure: 'Measure internal impedance of each cell', acceptanceCriteria: 'No cell exceeds 150% of baseline' },
    { task: 'Ventilation system check', frequency: 'Monthly', procedure: 'Verify forced ventilation operation, check H2 detector calibration', acceptanceCriteria: 'Ventilation operational, H2 detector responds to test gas' },
  ];
}

function vlaVisualInspection(): ChecklistItem[] {
  return [
    { item: 'Check electrolyte clarity (cloudiness indicates contamination)', critical: true },
    { item: 'Inspect for electrolyte leakage around cell jars' },
    { item: 'Check terminals for corrosion and clean if necessary' },
    { item: 'Verify containment system is intact and clean' },
    { item: 'Inspect rack integrity and anchor bolts' },
    { item: 'Check cable insulation and bus bar connections' },
    { item: 'Verify hydrogen detector is operational', critical: true },
  ];
}

function vlaElectricalTesting(): ChecklistItem[] {
  return [
    { item: 'Measure individual cell float voltages' },
    { item: 'Record specific gravity of pilot cells' },
    { item: 'Measure total string voltage' },
    { item: 'Perform impedance test on each cell' },
    { item: 'Check charger output voltage and current' },
    { item: 'Verify ground fault detection system' },
  ];
}

function nicadMaintenanceCalendar(): MaintenanceTask[] {
  return [
    { task: 'Electrolyte level check', frequency: 'Quarterly', procedure: 'Check KOH electrolyte level in each cell, top up with distilled water', acceptanceCriteria: 'Electrolyte between min and max marks' },
    { task: 'Cell voltage check', frequency: 'Monthly', procedure: 'Measure float voltage of each cell', acceptanceCriteria: 'All cells within ±0.05V of average' },
    { task: 'Capacity test', frequency: 'Every 2 years', procedure: 'Perform discharge test per IEEE 1106', acceptanceCriteria: 'Capacity ≥ 80% of rated capacity' },
    { task: 'Connection resistance check', frequency: 'Annually', procedure: 'Measure resistance of all connections', acceptanceCriteria: 'All connections within specification' },
    { task: 'Equalizing charge', frequency: 'Semi-annually', procedure: 'Apply equalize charge per manufacturer schedule', acceptanceCriteria: 'All cell voltages equalized within specification' },
    { task: 'Charger verification', frequency: 'Annually', procedure: 'Verify charger float and equalize settings', acceptanceCriteria: 'Settings match manufacturer recommendation' },
  ];
}

function nicadVisualInspection(): ChecklistItem[] {
  return [
    { item: 'Check for white crystalline deposits on terminals (KOH residue)' },
    { item: 'Inspect cell jars for cracks or deformation' },
    { item: 'Verify electrolyte is clear (not contaminated)' },
    { item: 'Check rack integrity and bolt tightness' },
    { item: 'Inspect cable insulation' },
    { item: 'Verify ventilation system operation' },
  ];
}

function nicadElectricalTesting(): ChecklistItem[] {
  return [
    { item: 'Measure individual cell float voltages' },
    { item: 'Measure total string voltage' },
    { item: 'Check charger output voltage and current' },
    { item: 'Verify ground fault detection system' },
  ];
}

/** Get chemistry-specific maintenance content. */
export function getMaintenanceContent(chemistry: string): MaintenanceContent {
  const mapped = mapChemistry(chemistry);

  const commonReplacementCriteria = [
    'Capacity falls below 80% of rated capacity on discharge test',
    'Manufacturer-stated design life is reached',
    'Repeated impedance increases exceeding 50% above baseline',
  ];

  switch (mapped) {
    case 'lithium':
      return {
        calendar: lithiumMaintenanceCalendar(),
        visualInspection: lithiumVisualInspection(),
        electricalTesting: lithiumElectricalTesting(),
        replacementCriteria: [
          ...commonReplacementCriteria,
          'BMS reports persistent cell imbalance that balancing cannot correct',
          'BMS fault codes indicate internal cell degradation',
          'Thermal events or swelling observed in any module',
        ],
        spareParts: [
          'Replacement BMS module (compatible with installed firmware)',
          'Temperature sensors (type and connector per manufacturer)',
          'Cell voltage monitoring harness',
          'Cooling fan assemblies (if forced-air cooled)',
          'DC fuses or circuit breakers (rated for system voltage and current)',
        ],
        emergencyProcedures: [
          'Thermal event: Evacuate room, activate fire suppression, do NOT use water on lithium battery fire — use Class D or CO2 extinguisher',
          'BMS lockout: Do not attempt to override BMS — contact manufacturer',
          'Cell venting: Ventilate room, evacuate, do not re-enter until fumes dissipate',
          'Ground fault: Open DC disconnect immediately, investigate before re-energizing',
        ],
      };
    case 'vla':
      return {
        calendar: vlaMaintenanceCalendar(),
        visualInspection: vlaVisualInspection(),
        electricalTesting: vlaElectricalTesting(),
        replacementCriteria: [
          ...commonReplacementCriteria,
          'Specific gravity cannot be equalized across cells after multiple equalize charges',
          'Electrolyte consumption rate increases significantly (indicates grid corrosion)',
        ],
        spareParts: [
          'Distilled water supply for electrolyte top-up',
          'Calibrated hydrometer and thermometer',
          'Replacement inter-cell connectors',
          'Anti-corrosion grease (petroleum jelly or NoOx)',
          'Acid spill neutralization kit (sodium bicarbonate)',
          'DC fuses or circuit breakers (rated for system voltage and current)',
        ],
        emergencyProcedures: [
          'Acid spill: Neutralize with sodium bicarbonate, flush with water, report per facility procedures',
          'Hydrogen alarm: Evacuate room, do NOT operate electrical switches, increase ventilation',
          'Ground fault: Open DC disconnect immediately, investigate before re-energizing',
          'Thermal runaway: Evacuate, activate ventilation to maximum, call fire department',
        ],
      };
    case 'nicad':
      return {
        calendar: nicadMaintenanceCalendar(),
        visualInspection: nicadVisualInspection(),
        electricalTesting: nicadElectricalTesting(),
        replacementCriteria: [
          ...commonReplacementCriteria,
          'KOH electrolyte becomes contaminated (visible color change or carbonate deposits)',
          'Cell reversal observed during discharge testing',
        ],
        spareParts: [
          'Distilled water for electrolyte top-up',
          'Replacement KOH electrolyte (specific gravity per manufacturer)',
          'Inter-cell connectors',
          'Anti-corrosion grease suitable for alkaline environment',
          'Alkali spill neutralization kit (boric acid solution)',
          'DC fuses or circuit breakers (rated for system voltage and current)',
        ],
        emergencyProcedures: [
          'Alkali spill: Neutralize with boric acid solution, flush with water, report per facility procedures',
          'Hydrogen alarm: Evacuate room, do NOT operate electrical switches, increase ventilation',
          'Ground fault: Open DC disconnect immediately, investigate before re-energizing',
          'Note: NiCd is more thermally stable than lead-acid — thermal runaway is rare',
        ],
      };
    default: // vrla
      return {
        calendar: vrlaMaintenanceCalendar(),
        visualInspection: vrlaVisualInspection(),
        electricalTesting: vrlaElectricalTesting(),
        replacementCriteria: [
          ...commonReplacementCriteria,
          'Cell swelling or bulging observed (VRLA thermal runaway precursor)',
          'Valve resealing failures (electrolyte residue around valve)',
        ],
        spareParts: [
          'Replacement inter-cell connectors and terminal hardware',
          'Anti-corrosion grease (petroleum jelly or NoOx)',
          'Insulated torque wrench with correct socket sizes',
          'DC fuses or circuit breakers (rated for system voltage and current)',
          'Impedance/conductance test equipment calibration standards',
        ],
        emergencyProcedures: [
          'Thermal runaway (cell hot to touch, swelling): Open DC disconnect, evacuate, increase ventilation, call fire department',
          'Acid spill: Neutralize with sodium bicarbonate, flush with water, report per facility procedures',
          'Hydrogen alarm: Evacuate room, do NOT operate electrical switches, increase ventilation',
          'Ground fault: Open DC disconnect immediately, investigate before re-energizing',
        ],
      };
  }
}
