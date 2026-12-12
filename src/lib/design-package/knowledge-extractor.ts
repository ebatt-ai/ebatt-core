/**
 * Knowledge extractor for design document packages (EBATT-061 Sprint 4).
 *
 * Pure function: maps (docType, payload) → KnowledgeEntry[].
 * No DB calls, no side effects. Extracted entries are persisted
 * by the caller (auto-file.ts) via saveProjectKnowledge().
 */
import type { DocType } from '@/lib/doc-register/types';

/** A single knowledge entry to persist via saveProjectKnowledge(). */
export interface KnowledgeEntry {
  key: string;
  scope: string;
  valueText: string;
  valueNum: number | null;
  unit: string | null;
  source: string;
  sourceDocId: string | null;
  revNumber: number;
}

/**
 * Extract structured knowledge entries from a document's generation payload.
 *
 * Safe by design:
 * - Unknown doc types → empty array
 * - Missing/null payload → empty array
 * - Missing keys within payload → skipped (no errors)
 */
export function extractKnowledge(
  docType: DocType,
  payload: Record<string, unknown> | null | undefined,
  docId: string,
  revNumber: number
): KnowledgeEntry[] {
  if (!payload || typeof payload !== 'object') {
    return [];
  }

  const source = `doc:${docId}`;
  const base = { source, sourceDocId: docId, revNumber };

  switch (docType) {
    case 'CALCULATION':
      return extractCalculation(payload, base);
    case 'DRAWING':
      return extractDrawing(payload, base);
    case 'COMPLIANCE':
      return extractCompliance(payload, base);
    case 'EVALUATION':
      return extractEvaluation(payload, base);
    case 'SHIPPING':
      return extractShipping(payload, base);
    default:
      return [];
  }
}

// --- Internal helpers ---

interface EntryBase {
  source: string;
  sourceDocId: string;
  revNumber: number;
}

/** Helper to create a text-only entry. */
function textEntry(
  base: EntryBase,
  key: string,
  value: string,
  scope = 'global'
): KnowledgeEntry {
  return { ...base, key, scope, valueText: value, valueNum: null, unit: null };
}

/** Helper to create a numeric entry with unit. */
function numEntry(
  base: EntryBase,
  key: string,
  value: number,
  unit: string,
  scope = 'global'
): KnowledgeEntry {
  return { ...base, key, scope, valueText: String(value), valueNum: value, unit };
}

/** Safe number extraction from unknown payload value. */
function toNum(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Number(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** Safe string extraction from unknown payload value. */
function toStr(val: unknown): string | null {
  if (typeof val === 'string' && val.length > 0) return val;
  return null;
}

/**
 * CALCULATION doc type — IEEE 485 sizing + ventilation results.
 * Expected payload keys: selectedBattery, requiredCapacity, numberOfStrings,
 * designMargin, tempCorrectionFactor, requiredFlow, fanCount, ventilationCompliance.
 */
function extractCalculation(
  payload: Record<string, unknown>,
  base: EntryBase
): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];

  const batteryModel = toStr(payload.selectedBattery);
  if (batteryModel) {
    entries.push(textEntry(base, 'sizing.battery_model', batteryModel));
  }

  const capacity = toNum(payload.requiredCapacity);
  if (capacity !== null) {
    entries.push(numEntry(base, 'sizing.required_capacity_ah', capacity, 'Ah'));
  }

  const strings = toNum(payload.numberOfStrings);
  if (strings !== null) {
    entries.push(numEntry(base, 'sizing.number_of_strings', strings, 'strings'));
  }

  const margin = toNum(payload.designMargin);
  if (margin !== null) {
    entries.push(numEntry(base, 'sizing.design_margin', margin, '%'));
  }

  const tempFactor = toNum(payload.tempCorrectionFactor);
  if (tempFactor !== null) {
    entries.push(numEntry(base, 'sizing.temp_correction_factor', tempFactor, 'factor'));
  }

  // Ventilation sub-domain
  const flow = toNum(payload.requiredFlow);
  if (flow !== null) {
    entries.push(numEntry(base, 'ventilation.required_flow', flow, 'm³/h'));
  }

  const fans = toNum(payload.fanCount);
  if (fans !== null) {
    entries.push(numEntry(base, 'ventilation.fan_count', fans, 'fans'));
  }

  const ventCompliance = toStr(payload.ventilationCompliance);
  if (ventCompliance) {
    entries.push(textEntry(base, 'ventilation.compliance', ventCompliance));
  }

  return entries;
}

/**
 * DRAWING doc type — spatial clearances and room utilization.
 * Expected payload keys: clearances (Record<string, number>),
 * roomUtilization (number), roomId (optional string).
 */
function extractDrawing(
  payload: Record<string, unknown>,
  base: EntryBase
): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];
  const roomId = toStr(payload.roomId);
  const scope = roomId ? `room:${roomId}` : 'global';

  const clearances = payload.clearances;
  if (clearances && typeof clearances === 'object' && !Array.isArray(clearances)) {
    for (const [direction, value] of Object.entries(clearances as Record<string, unknown>)) {
      const num = toNum(value);
      if (num !== null) {
        entries.push(numEntry(base, `spatial.clearance_${direction}`, num, 'mm', scope));
      }
    }
  }

  const utilization = toNum(payload.roomUtilization);
  if (utilization !== null) {
    entries.push(numEntry(base, 'spatial.room_utilization', utilization, '%', scope));
  }

  return entries;
}

/**
 * COMPLIANCE doc type — standard verdicts (PASS/FAIL).
 * Expected payload keys: standard (string), verdict (string).
 */
function extractCompliance(
  payload: Record<string, unknown>,
  base: EntryBase
): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];

  const standard = toStr(payload.standard);
  const verdict = toStr(payload.verdict);
  if (standard && verdict) {
    const safeKey = standard.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    entries.push(textEntry(base, `compliance.${safeKey}`, verdict));
  }

  return entries;
}

/**
 * EVALUATION doc type — risk assessment data.
 * Expected payload keys: overallRating (string), highestSeverity (string).
 */
function extractEvaluation(
  payload: Record<string, unknown>,
  base: EntryBase
): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];

  const rating = toStr(payload.overallRating);
  if (rating) {
    entries.push(textEntry(base, 'risk.overall_rating', rating));
  }

  const severity = toStr(payload.highestSeverity);
  if (severity) {
    entries.push(textEntry(base, 'risk.highest_severity', severity));
  }

  return entries;
}

/**
 * SHIPPING doc type — logistics data.
 * Expected payload keys: totalWeightKg (number), containerType (string).
 */
function extractShipping(
  payload: Record<string, unknown>,
  base: EntryBase
): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];

  const weight = toNum(payload.totalWeightKg);
  if (weight !== null) {
    entries.push(numEntry(base, 'logistics.total_weight_kg', weight, 'kg'));
  }

  const container = toStr(payload.containerType);
  if (container) {
    entries.push(textEntry(base, 'logistics.container_type', container));
  }

  return entries;
}
