/** EBATT-924 Sprint 1: the pure reply check. Flags an excluded model named as recommended and IEEE 485 on a lithium turn. Sprint 2 adds below_requirement and unsourced_number. */
import type { ReplyCheckInput, ReplyCheckResult, ReplyCheckToolResult, ReplyViolation } from "./types";
import { containsModelName, extractQuantities, quantitiesFromUnknown, sameQuantity, sentenceAt, splitSentences } from "./normalise";
/** Sprint 2's below-requirement detector uses this; exported here so it is not a bare number. */
export const CAPACITY_TOLERANCE_AH = 0.5;
const RECOMMEND_VERB = /\b(recommend\w*|qualif\w*|suitable|select\w*|choos\w*|chose|chosen)\b/i;
const IEEE_485 = /\bIEEE\s*485\b/i;
const asRecord = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const positive = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
/** `excluded.modelNames`, else the pre-change five-entry `sample` fallback; deduplicated in order. */
function collectExcludedNames(toolResults: ReadonlyArray<ReplyCheckToolResult>): string[] {
  const names: string[] = [];
  const add = (name: unknown): void => { if (typeof name === "string" && !names.includes(name)) names.push(name); };
  for (const result of toolResults) {
    const excluded = asRecord(asRecord(result.output).excluded);
    if (isStrings(excluded.modelNames)) excluded.modelNames.forEach(add);
    else if (Array.isArray(excluded.sample)) excluded.sample.forEach((entry) => add(asRecord(entry).modelName));
  }
  return names;
}
/** The first finite positive required capacity the turn carries, then the record's. */
function collectRequiredCapacity(toolResults: ReadonlyArray<ReplyCheckToolResult>, record: ReplyCheckInput["record"]): number | null {
  for (const result of toolResults) {
    const output = asRecord(result.output);
    const criteria = asRecord(asRecord(output.metadata).criteriaUsed);
    const input = asRecord(result.input);
    for (const candidate of [output.requiredCapacityAh, output.requiredCellCapacityAh, criteria.requiredCapacityAh, input.requiredCapacityAh, input.minCapacityAh]) {
      const value = positive(candidate);
      if (value != null) return value;
    }
  }
  return record?.requiredCapacityAh ?? null;
}
/** The only entry point. Pure and synchronous; never throws on a malformed tool output. */
export function checkReply(input: ReplyCheckInput): ReplyCheckResult {
  const violations: ReplyViolation[] = [];
  const excludedModelNames = collectExcludedNames(input.toolResults);
  const requiredCapacityAh = collectRequiredCapacity(input.toolResults, input.record);
  const lithiumTurn = input.toolResults.some((result) => asRecord(result.output).lithiumSizing != null);
  // One violation per (sentence, excluded name); the same name twice in a sentence is one hit.
  for (const sentence of splitSentences(input.text)) {
    if (!RECOMMEND_VERB.test(sentence.text)) continue;
    for (const name of excludedModelNames) {
      if (containsModelName(sentence.text, name)) violations.push({ kind: "excluded_recommended", match: name, sentence: sentence.text });
    }
  }
  // A lithium turn that names the lead-acid standard; one violation per text.
  if (lithiumTurn) {
    const match = IEEE_485.exec(input.text);
    if (match) violations.push({ kind: "method_misnamed", match: "IEEE 485", sentence: sentenceAt(input.text, match.index) });
  }
  // A recommending sentence that states an Ah value below the turn's required capacity.
  if (requiredCapacityAh != null) {
    for (const sentence of splitSentences(input.text)) {
      if (!RECOMMEND_VERB.test(sentence.text)) continue;
      for (const q of extractQuantities(sentence.text)) {
        if (q.unit === "Ah" && q.value < requiredCapacityAh - CAPACITY_TOLERANCE_AH) {
          violations.push({ kind: "below_requirement", match: `${q.value} Ah`, sentence: sentence.text, detail: `Required ${requiredCapacityAh} Ah.` });
          break;
        }
      }
    }
  }
  // A tool-backed turn only; a figure is sourced by any tool output, record quantity or the user text.
  if (input.toolResults.length > 0) {
    const sourced = [
      ...input.toolResults.flatMap((r) => quantitiesFromUnknown(r.output)),
      ...(input.record?.quantities ?? []),
      ...extractQuantities(input.userText ?? ""),
    ];
    for (const q of extractQuantities(input.text)) {
      if (sourced.some((x) => sameQuantity(x, q))) continue;
      violations.push({ kind: "unsourced_number", match: `${q.value} ${q.unit}`, sentence: sentenceAt(input.text, q.index), detail: "No tool result or record value carries this figure." });
    }
  }
  return { violations, requiredCapacityAh, excludedModelNames, lithiumTurn };
}
