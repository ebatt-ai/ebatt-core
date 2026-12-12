/**
 * EBATT-540 (PRD D2, D8): the IEEE 485 calculator's D8 write-back. Sends only the
 * inputs the user changed from what the form opened with (SPEC D-3), through the
 * single requirements write path, tagged calculator:ieee485. Never clears a value.
 */
import type { RequirementSource, SizingInputs } from './types';
import type { RequirementsWriteInput } from './schemas';

/** The calculator's four D8 inputs as the form holds them ("" = blank). */
export interface IEEE485SizingForm {
  temperature: string;
  designMargin: string;
  agingFactor: string;
  endOfDischargeVoltage: string;
}

export const IEEE485_REQUIREMENTS_SOURCE: RequirementSource = 'calculator:ieee485';

const FORM_TO_SIZING = [
  ['temperature', 'sizingTemperatureC'],
  ['designMargin', 'designMarginFactor'],
  ['agingFactor', 'agingFactor'],
  ['endOfDischargeVoltage', 'endOfDischargeVpc'],
] as const satisfies readonly (readonly [keyof IEEE485SizingForm, keyof SizingInputs])[];

/** parseFloat like the calculator (useIEEE485CalculatorState.ts:765-771); blank or unparseable → null. */
function parseInput(raw: string): number | null {
  const n = parseFloat(raw);
  return Number.isFinite(n) ? n : null;
}

/** The requirements write for the D8 inputs `used` changed from `opened`; null when none changed. */
export function buildIEEE485SizingWrite(
  opened: IEEE485SizingForm,
  used: IEEE485SizingForm,
): RequirementsWriteInput | null {
  const values: Partial<Record<keyof SizingInputs, number>> = {};
  for (const [formKey, field] of FORM_TO_SIZING) {
    const now = parseInput(used[formKey]);
    if (now !== null && now !== parseInput(opened[formKey])) values[field] = now;
  }
  return Object.keys(values).length > 0 ? { values, source: IEEE485_REQUIREMENTS_SOURCE } : null;
}

export interface RequirementsPostOutcome {
  ok: boolean;
  /** Server or network message when !ok; null on success. */
  message: string | null;
}

/** POST /api/v1/projects/{id}/requirements from the browser (same request as RequirementsConfirmSection.tsx:48-62). */
export async function postProjectRequirements(
  projectId: string,
  body: RequirementsWriteInput,
): Promise<RequirementsPostOutcome> {
  try {
    const res = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}/requirements`, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: { message?: string } };
    if (res.ok && json.success === true) return { ok: true, message: null };
    return { ok: false, message: json.error?.message ?? `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Network error' };
  }
}
