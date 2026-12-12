/**
 * EBATT-446 Sprint 1 (P25) — the construction-class mapping, shared.
 *
 * Ported verbatim from `scripts/audit/EBATT-420-capacity-fraction.ts` (DP-37: the
 * only class signal is the model-name prefix; `-MAX` is tested BEFORE the general
 * `^MR2-`, which would otherwise capture both; a no-match throws so a new
 * catalogue family fails loudly rather than being silently mis-bucketed). This
 * module is now the single source, imported and re-exported by the audit script
 * so the offline derivation and its tests cannot diverge from the future (P26)
 * engine consumer.
 *
 * Deliberately free of `import 'server-only'` and of Node builtins: the audit
 * script imports it from a plain `tsx` process, where `server-only` resolves to
 * the throwing build (precedent: `src/lib/validation/synthetic-discharge.ts:15-17`).
 */

/**
 * Inferred from the model-name prefix. NOT a stored field — see DP-37.
 *
 * EBATT-804 adds the sixth class, `"OPzS"` (EverExceed vented lead-acid), inferred
 * from the model-name prefix exactly like the other five; DP-37's no-match throw is
 * unchanged.
 */
export type ConstructionClass = "OPzV" | "MR2-MAX" | "MR2" | "ST" | "T12V" | "OPzS";

export const CONSTRUCTION_CLASSES: ConstructionClass[] = [
  "OPzV",
  "MR2-MAX",
  "MR2",
  "ST",
  "T12V",
  "OPzS",
];

/** DP-37: the only class signal is the model-name prefix. `-MAX` is tested BEFORE the general
 *  `^MR2-`, which would otherwise capture both. A no-match throws: a new catalogue family must
 *  fail loudly rather than be silently mis-bucketed. */
export function inferConstructionClass(modelName: string): ConstructionClass {
  if (/OPzV/.test(modelName)) return "OPzV";
  if (/^MR2-.*-MAX$/.test(modelName)) return "MR2-MAX";
  if (/^MR2-/.test(modelName)) return "MR2";
  if (/^ST-/.test(modelName)) return "ST";
  if (/^T12V/.test(modelName)) return "T12V";
  // EBATT-804: EverExceed OPzS part numbers — 2TS… (cells), 6TS… / 12TS… (blocks).
  // No VRLA capture family starts with <digits>TS, so this rule captures none of them
  // (verified: 0 of the 88 EBATT-408 capture models; all 25 OPzS catalogue models match).
  if (/^\d+TS\d/.test(modelName)) return "OPzS";
  throw new Error(`No construction-class rule matches model_name "${modelName}" (DP-37).`);
}
