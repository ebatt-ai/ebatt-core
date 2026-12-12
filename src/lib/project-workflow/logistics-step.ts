/**
 * Logistics step executor: an accepted quote reply feeds the landed-cost engine.
 *
 * The reply's price × quantity becomes the goods-value anchor (EBATT-809's
 * `deriveReplyValuation`), while the Incoterm/currency/origin travel with it as
 * stored provenance. Freight is never invented: a goods-only term computes a
 * partial breakdown, and a CIF-inclusive or mixed term is refused with a reason
 * instead of a fabricated figure (EBATT-814).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import { getAcceptedResponse, type AcceptedResponseWithManufacturer } from '@/lib/quotes/acceptance-queries';
import { calculateLogistics } from '@/lib/logistics/logistics-calculator';
import { deriveReplyValuation } from '@/lib/logistics/reply-valuation';
import type { LogisticsChemistry } from '@/lib/logistics/types';
import type { LogisticsCalculateInput } from '@/lib/logistics/schemas';
import { getProjectWorkflow, updateWorkflowStep, updateWorkflowStepWithParams } from './queries';
import {
  formatLogisticsResultSummary,
  mapWorkflowToLogisticsInput,
  type LogisticsInput,
} from './logistics-bridge';
import type { StepExecutionResult } from './schemas';

/** The reply fields the anchor reads. */
export interface AcceptedReplyPricing {
  unitPriceAmount: number;
  unitPriceCurrency: string;
  quantityOffered: number;
  incoterm: string | null;
  originCountry: string | null;
}

/** A reply's valuation as the engine can accept it, or why it cannot. */
export type AcceptedQuoteAnchor =
  | {
      ok: true;
      goodsValueUsd: number;
      goodsValueNote?: string;
      incotermLabel: string;
      assumedIncoterm: boolean;
    }
  | { ok: false; reason: string };

/** Provenance stored beside the result so the goods line stays explainable. */
export interface StoredAcceptedQuote {
  responseId: string;
  manufacturerName: string;
  unitPriceAmount: number;
  unitPriceCurrency: string;
  quantityOffered: number;
  /** The reply's stored term or OD-6's assumed label; null only when no reply exists. */
  incotermLabel: string | null;
  originCountry: string | null;
  /** The USD goods anchor actually handed to the engine; null when none. */
  goodsValueUsd: number | null;
  /** Why no anchor was produced; null when one was. */
  valuationError: string | null;
}

/**
 * Map one accepted reply to the engine's goods anchor (spec §4).
 * A CIF-inclusive price cannot yield a goods value without a freight figure.
 */
export function acceptedQuoteAnchor(reply: AcceptedReplyPricing): AcceptedQuoteAnchor {
  const valuation = deriveReplyValuation({
    unitPriceAmount: reply.unitPriceAmount,
    unitPriceCurrency: reply.unitPriceCurrency,
    quantityOffered: reply.quantityOffered,
    incoterm: reply.incoterm,
  });
  if (!valuation.ok) return { ok: false, reason: valuation.reason };
  if (valuation.goodsValueUsd == null) {
    return {
      ok: false,
      reason:
        `the accepted price is ${valuation.incotermLabel}-inclusive; its goods value needs a ` +
        'freight figure this step does not have (K2.5 is parked)',
    };
  }
  return {
    ok: true,
    goodsValueUsd: valuation.goodsValueUsd,
    ...(valuation.goodsValueNote ? { goodsValueNote: valuation.goodsValueNote } : {}),
    incotermLabel: valuation.incotermLabel,
    assumedIncoterm: valuation.assumedIncoterm,
  };
}

/** The accepted row together with the anchor derived from it. */
interface LoadedAcceptedAnchor {
  accepted: AcceptedResponseWithManufacturer;
  anchor: AcceptedQuoteAnchor;
}

/**
 * Read the workflow's accepted reply and derive its anchor.
 * No RFQ means no D1 query; `?? null` covers a preview without migration 0108.
 */
async function loadAcceptedAnchor(
  db: D1Database,
  quoteRequestId: string | null,
): Promise<LoadedAcceptedAnchor | null> {
  if (!quoteRequestId) return null;
  const accepted = await getAcceptedResponse(db, quoteRequestId);
  if (!accepted) return null;
  const anchor = acceptedQuoteAnchor({
    unitPriceAmount: accepted.unitPriceAmount,
    unitPriceCurrency: accepted.unitPriceCurrency,
    quantityOffered: accepted.quantityOffered,
    incoterm: accepted.incoterm ?? null,
    originCountry: accepted.originCountry ?? null,
  });
  return { accepted, anchor };
}

/** The spec's stored provenance object for one accepted reply. */
function buildStoredAcceptedQuote(
  accepted: AcceptedResponseWithManufacturer,
  anchor: AcceptedQuoteAnchor,
): StoredAcceptedQuote {
  return {
    responseId: accepted.id,
    manufacturerName: accepted.manufacturerName,
    unitPriceAmount: accepted.unitPriceAmount,
    unitPriceCurrency: accepted.unitPriceCurrency,
    quantityOffered: accepted.quantityOffered,
    incotermLabel: anchor.ok ? anchor.incotermLabel : (accepted.incoterm ?? null),
    originCountry: accepted.originCountry ?? null,
    goodsValueUsd: anchor.ok ? anchor.goodsValueUsd : null,
    valuationError: anchor.ok ? null : anchor.reason,
  };
}

/** The reply's origin wins over the tool's normalised origin (spec §5). */
function resolveOrigin(
  accepted: AcceptedResponseWithManufacturer | null,
  logisticsInput: LogisticsInput,
  originCountry: string,
): string {
  return accepted?.originCountry ?? logisticsInput.originCountry ?? originCountry;
}

/**
 * EBATT-661 D1: this exact object is handed to the engine and stored as
 * `calculationInput`. The conditional spread keeps `goodsValueUsd` absent —
 * not present with an undefined value — when there is no anchor.
 */
function buildCalculationInput(
  logisticsInput: LogisticsInput,
  origin: string,
  destination: string,
  anchor: AcceptedQuoteAnchor | null,
): LogisticsCalculateInput {
  return {
    chemistry: logisticsInput.chemistry as LogisticsChemistry,
    batteryWeightKg: logisticsInput.batteryWeightKg,
    batteryDimensions: logisticsInput.batteryDimensions,
    quantity: logisticsInput.quantity,
    palletType: 'EUR' as const,
    transportMode: 'sea' as const,
    originCountry: origin,
    destinationCountry: destination,
    ...(anchor?.ok ? { goodsValueUsd: anchor.goodsValueUsd } : {}),
  };
}

/** The step summary, with the refusal reason appended when no anchor was usable. */
function composeLogisticsSummary(
  result: Record<string, unknown>,
  anchor: AcceptedQuoteAnchor | null,
): string {
  const base = formatLogisticsResultSummary(result);
  return anchor && !anchor.ok ? `${base} — landed cost not computed: ${anchor.reason}` : base;
}

/** Store the result and its exact calculation input in one step update (EBATT-661 D1). */
async function storeLogisticsResult(
  db: D1Database,
  workflowId: string,
  userId: string,
  result: Record<string, unknown>,
  calculationInput: LogisticsCalculateInput,
  logisticsInput: LogisticsInput,
  destination: string,
  loaded: LoadedAcceptedAnchor | null,
  summary: string,
): Promise<void> {
  await updateWorkflowStepWithParams(db, workflowId, userId, 'logistics', 'complete', {
    input_params: {
      ...result,
      destinationCountry: destination,
      calculationInput,
      // EBATT-663 A1: sibling of calculationInput, so the engine argument stays
      // the exact object stored as calculationInput (EBATT-661 D1).
      estimatedInputs: {
        weight: logisticsInput.weightEstimated === true,
        dimensions: logisticsInput.dimensionsEstimated === true,
        quantity: logisticsInput.quantityEstimated === true,
      },
      acceptedQuote: loaded ? buildStoredAcceptedQuote(loaded.accepted, loaded.anchor) : null,
    } as unknown as Record<string, unknown>,
    resultSummary: summary,
  });
}

/**
 * Execute the logistics calculation step.
 * Calls calculateLogistics() directly (pure function, no API key needed).
 */
export async function executeLogisticsStep(
  db: D1Database,
  workflowId: string,
  userId: string,
  originCountry: string,
  destinationCountry: string,
): Promise<StepExecutionResult> {
  const workflow = await getProjectWorkflow(db, workflowId, userId);
  if (!workflow) {
    return { success: false, workflowId, step: 'logistics', error: 'Workflow not found' };
  }

  const logisticsInput = mapWorkflowToLogisticsInput(workflow, originCountry, destinationCountry);
  if (!logisticsInput) {
    await updateWorkflowStep(db, workflowId, userId, 'logistics', 'skipped', 'No chemistry data available');
    return { success: true, workflowId, step: 'logistics', summary: 'Skipped — no chemistry data available for logistics' };
  }

  const destination = logisticsInput.destinationCountry || destinationCountry;

  try {
    const loaded = await loadAcceptedAnchor(db, workflow.quoteRequestId);
    const anchor = loaded?.anchor ?? null;
    const origin = resolveOrigin(loaded?.accepted ?? null, logisticsInput, originCountry);
    const calculationInput = buildCalculationInput(logisticsInput, origin, destination, anchor);
    // Conditional second argument: with no note the call stays arity-1 exactly as before.
    const result = anchor?.ok && anchor.goodsValueNote
      ? calculateLogistics(calculationInput, { goodsValueNote: anchor.goodsValueNote })
      : calculateLogistics(calculationInput);
    const summary = composeLogisticsSummary(result as unknown as Record<string, unknown>, anchor);

    await storeLogisticsResult(
      db, workflowId, userId, result as unknown as Record<string, unknown>,
      calculationInput, logisticsInput, destination, loaded, summary,
    );

    return {
      success: true,
      workflowId,
      step: 'logistics',
      summary,
      result: result as unknown as Record<string, unknown>,
    };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : 'Logistics calculation failed';
    await updateWorkflowStep(db, workflowId, userId, 'logistics', 'failed', errorMsg);
    return { success: false, workflowId, step: 'logistics', error: errorMsg };
  }
}
