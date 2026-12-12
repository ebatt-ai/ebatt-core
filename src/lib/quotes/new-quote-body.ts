/**
 * EBATT-771 (walkthrough Q1): the request bodies NewQuoteClient sends, built in one place so the
 * §8.A probe posts exactly what the form posts.
 *
 * No React, Next or `server-only` import: scripts/verify-ebatt-771-rfq-keeps-project.ts imports
 * this module under `tsx`.
 */

/** The form's inputs as the controlled fields hold them (all strings). */
export interface NewQuoteFormValues {
  title: string;
  chemistry: string;
  systemVoltage: string;
  minCapacityAh: string;
  quantity: string;
  deliveryRegion: string;
  urgency: string;
  requirementsText: string;
}

/**
 * The editable fields, sent by both the create POST and the draft PATCH. Wire shape only: the
 * server's createQuoteRequestSchema / updateQuoteRequestSchema (src/lib/quotes/schemas.ts) validate it.
 */
export interface QuoteFieldsBody {
  title: string;
  chemistry?: string;
  systemVoltage?: number;
  minCapacityAh?: number;
  quantity: number;
  deliveryRegion?: string;
  urgency: string;
  requirementsText?: string;
}

/** The create POST body: the fields, the manual source type and, when linked, the project. */
export interface CreateQuoteBody extends QuoteFieldsBody {
  sourceType: "manual";
  projectId?: string;
}

/** Fallback quantity when the input is empty or not a positive number (today's `|| 1`). */
export const DEFAULT_QUOTE_QUANTITY = 1;

/** `?projectId=` as the form uses it: trimmed; absent or blank → null. Not format-checked here. */
export function readProjectIdParam(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/** The fields body, identical to the inline literal NewQuoteClient.tsx built before EBATT-771. */
export function buildQuoteFieldsBody(values: NewQuoteFormValues): QuoteFieldsBody {
  return {
    title: values.title.trim(),
    chemistry: values.chemistry || undefined,
    systemVoltage: values.systemVoltage ? Number(values.systemVoltage) : undefined,
    minCapacityAh: values.minCapacityAh ? Number(values.minCapacityAh) : undefined,
    quantity: Number(values.quantity) || DEFAULT_QUOTE_QUANTITY,
    deliveryRegion: values.deliveryRegion || undefined,
    urgency: values.urgency,
    requirementsText: values.requirementsText.trim() || undefined,
  };
}

/** The create body. `projectId` is a key only when non-null; the bare form sends no key. */
export function buildCreateQuoteBody(
  fields: QuoteFieldsBody,
  projectId: string | null,
): CreateQuoteBody {
  return projectId === null
    ? { ...fields, sourceType: "manual" }
    : { ...fields, sourceType: "manual", projectId };
}
