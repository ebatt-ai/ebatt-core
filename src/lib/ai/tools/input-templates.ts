/**
 * Field templates for requestStructuredInput tool.
 * Templates provide curated field sets for common engineering forms,
 * so the AI can present comprehensive input panels with one parameter.
 */
import type { FieldSpec } from './input-tools';

/** Template definition: a named, curated set of form fields. */
export interface InputFieldTemplate {
  /** Template identifier used in the tool's `template` parameter. */
  name: string;
  /** Human-readable description of this template's purpose. */
  description: string;
  /** Curated field definitions for this template. */
  fields: FieldSpec[];
}

/**
 * IEEE 485 battery sizing template — 11 fields covering all standard
 * sizing parameters. The AI passes these values through unchanged; the
 * SERVER converts totalLoadWatts + autonomyMinutes into the IEEE 485
 * load-step array (buildDutyCycleFromSummary), placing any momentary
 * load at the END of the discharge (EBATT-396, #502).
 *
 * Every field here except `industry` maps to a `calculateIEEE485` tool
 * parameter, and `ieee485-template-tool-contract.test.ts` fails the build if
 * that stops being true. `industry` is narrative context for the assistant
 * rather than a sizing input, and is allowlisted there with that reason.
 * Was 12 fields until #638 removed `endOfDischargeVoltage` — see below.
 */
export const IEEE485_SIZING_TEMPLATE: InputFieldTemplate = {
  name: 'ieee485_sizing',
  description: 'Comprehensive IEEE 485 battery sizing parameters',
  fields: [
    {
      id: 'systemVoltage',
      label: 'System DC Voltage',
      type: 'select',
      options: [
        { label: '48V', value: '48' },
        { label: '110V', value: '110' },
        { label: '125V', value: '125' },
        { label: '250V', value: '250' },
        { label: '400V', value: '400' },
      ],
      required: true,
      unit: 'V',
    },
    {
      id: 'batteryType',
      label: 'Battery Chemistry',
      type: 'select',
      options: [
        { label: 'VRLA (Valve-Regulated Lead-Acid)', value: 'VRLA' },
        { label: 'VLA (Vented Lead-Acid)', value: 'VLA' },
        { label: 'LiFePO4 (Lithium Iron Phosphate)', value: 'LiFePO4' },
        { label: 'NiCd (Nickel-Cadmium)', value: 'NiCd' },
      ],
      required: true,
    },
    {
      id: 'industry',
      label: 'Application / Industry',
      type: 'select',
      options: [
        { label: 'Data Center', value: 'dataCenter' },
        { label: 'Telecom', value: 'telecom' },
        { label: 'Substation', value: 'substation' },
        { label: 'UPS', value: 'ups' },
        { label: 'Renewable Energy', value: 'renewable' },
        { label: 'Industrial', value: 'industrial' },
      ],
      required: false,
    },
    {
      id: 'temperature',
      label: 'Lowest expected electrolyte temperature',
      type: 'number',
      unit: '°C',
      min: '-40',
      max: '60',
      validationHint: 'Lowest expected electrolyte temperature at the battery',
    },
    {
      id: 'designMargin',
      label: 'Design Margin',
      type: 'number',
      unit: '×',
      defaultValue: '1.15',
      min: '1.0',
      max: '2.0',
      step: '0.05',
      validationHint: 'ADR-0016 default (IEEE 485 recommends 1.10–1.15); edit or accept',
    },
    {
      id: 'totalLoadWatts',
      label: 'Total Continuous Load',
      type: 'number',
      unit: 'W',
      required: true,
      placeholder: 'e.g. 10000',
      validationHint: 'Total DC load power during backup (watts)',
    },
    {
      id: 'autonomyMinutes',
      label: 'Autonomy / Backup Duration',
      type: 'number',
      unit: 'minutes',
      required: true,
      placeholder: 'e.g. 240',
      validationHint: 'Required backup time in minutes',
    },
    {
      id: 'loadType',
      label: 'Load Type',
      type: 'select',
      options: [
        { label: 'DC Load', value: 'dc' },
        { label: 'AC Load (via inverter)', value: 'ac' },
      ],
      defaultValue: 'dc',
    },
    {
      id: 'momentaryLoadWatts',
      label: 'Momentary / Inrush Load',
      type: 'number',
      unit: 'W',
      placeholder: 'e.g. 25000',
      validationHint: 'Optional peak power event (breaker trip, motor start)',
    },
    {
      id: 'momentaryDurationSeconds',
      label: 'Momentary Load Duration',
      type: 'number',
      unit: 's',
      min: '0.1',
      max: '60',
      validationHint: 'Duration of peak current event',
    },
    {
      id: 'agingFactor',
      label: 'Aging Factor',
      type: 'number',
      unit: '×',
      defaultValue: '1.25',
      min: '1.0',
      max: '2.0',
      step: '0.05',
      validationHint: 'ADR-0016 default (IEEE 485: 1.25); edit or accept',
    },
    // #638: `endOfDischargeVoltage` was removed here. It was collected from the
    // user and read by NOTHING — `grep -rn endOfDischargeVoltage src/` found no
    // consumer outside this file, and the calculation layer has no concept of
    // end-of-discharge voltage at all (`CAPACITY_RATING_FACTORS` is keyed by
    // chemistry and duration only; `CELL_VOLTAGES` is NOMINAL cell voltage,
    // 2.0 V for lead-acid, used for cells-in-series arithmetic — not the
    // 1.75 V/cell the field asked for).
    //
    // Honouring it properly means end-voltage-dependent Kt tables, which is a
    // real IEEE 485 engineering change requiring sourced data, not a plumbing
    // fix — and inventing those numbers for a paid report would be worse than
    // omitting the field. Asking an engineer for a value that changes nothing
    // is a claim/effect parity violation, so the field goes until the tables
    // exist to back it.
  ],
};

/** Registry of all available field templates, keyed by template name. */
const TEMPLATE_REGISTRY: Record<string, InputFieldTemplate> = {
  ieee485_sizing: IEEE485_SIZING_TEMPLATE,
};

/**
 * Look up a field template by name.
 * Returns null if the template name is not found.
 */
export function getTemplate(name: string): InputFieldTemplate | null {
  return TEMPLATE_REGISTRY[name] ?? null;
}

/**
 * Merge explicit field overrides onto a template's field set.
 * Explicit fields replace template fields with matching `id`.
 * Explicit fields with new `id`s are appended at the end.
 */
export function mergeFields(
  templateFields: FieldSpec[],
  overrides: FieldSpec[],
): FieldSpec[] {
  const overrideMap = new Map(overrides.map((f) => [f.id, f]));
  const merged: FieldSpec[] = [];
  const usedIds = new Set<string>();

  for (const field of templateFields) {
    if (overrideMap.has(field.id)) {
      merged.push(overrideMap.get(field.id)!);
      usedIds.add(field.id);
    } else {
      merged.push(field);
    }
  }

  // Append overrides with IDs not in the template
  for (const override of overrides) {
    if (!usedIds.has(override.id)) {
      merged.push(override);
    }
  }

  return merged;
}
