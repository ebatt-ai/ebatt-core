/**
 * EBATT-347 Sprint 2 (P01) — the 26 originally-reported runtime-acceptance
 * failures, as a pure, side-effect-free data module.
 *
 * Source: SPEC.md §5 (Sprint 2 registry table) and the implementation plan's
 * §F1 map. Every `(specFile, testTag)` pair below was grep-verified byte-verbatim
 * against the real spec file on the execution base (`main` HEAD `c595c2a6`) — the
 * spec was authored in the stale `78d2928b` snapshot, so the registry is anchored
 * to the live tree, not the snapshot.
 *
 * LOAD-BEARING byte-fidelity notes (do NOT normalize whitespace):
 *   - Row 20 (`ebatt-334`) is `[§8.A#3]` — NO space after `§8.A`.
 *   - Rows 17 & 26 are `[§8.A #3]` — WITH a space.
 * The classifier (`rebaseline-runtime-matrix.ts`) joins on the (specFile, testTag)
 * PAIR, not the tag alone — tags repeat
 * (`[RA-1]`/`[RA-3]` rows 13/14 & 21/22; `[§8.A #2]` rows 16&18; `[§8.A #3]`
 * /`[§8.A#3]` rows 17/26/20) — and matches the tag as a plain leading token, never
 * a RegExp (the tags carry regex metacharacters: `[`, `]`, `..`, `§`).
 *
 * Pure data: no imports, no I/O, no `console`, no top-level side effects. Safe to
 * import from the classifier and from a unit test.
 */

/** One originally-reported runtime-acceptance failure, keyed by its owning file + test tag. */
export interface RegistryRow {
  /** 1..26, the original failure number from the Sprint-1 CI run signal. */
  failureNo: number;
  /** Repo-relative `e2e/…` spec-file path. */
  specFile: string;
  /** The leading `[…]` tag on the owning `test(...)` title, byte-verbatim. */
  testTag: string;
  /** The downstream program item that owns this row's triage (P03, P05–P15). */
  owningItem: string;
}

/**
 * The 26 originally-reported failures. Length is asserted `=== 26` by the
 * classifier's `--selftest`; every `owningItem` is in
 * {P03, P05, P06, P07, P08, P09, P10, P11, P12, P13, P14, P15}.
 */
export const REGISTRY: readonly RegistryRow[] = [
  { failureNo: 1, specFile: "e2e/design-studio/auto-update.runtime.spec.ts", testTag: "[S4-A-R3]", owningItem: "P05" },
  { failureNo: 2, specFile: "e2e/design-studio/candidate-cards.runtime.spec.ts", testTag: "[S5-K1..K4]", owningItem: "P05" },
  { failureNo: 3, specFile: "e2e/design-studio/detail-meshes.runtime.spec.ts", testTag: "[S6]", owningItem: "P05" },
  { failureNo: 4, specFile: "e2e/design-studio/drag-edit.runtime.spec.ts", testTag: "[S6-G1..G5]", owningItem: "P05" },
  { failureNo: 5, specFile: "e2e/design-studio/fps-baseline.runtime.spec.ts", testTag: "[S2]", owningItem: "P05" },
  { failureNo: 6, specFile: "e2e/design-studio/measure-tool.runtime.spec.ts", testTag: "[S6-B1..B6]", owningItem: "P05" },
  { failureNo: 7, specFile: "e2e/design-studio/rack-mode.runtime.spec.ts", testTag: "[S6-R1..R2]", owningItem: "P05" },
  { failureNo: 8, specFile: "e2e/design-studio/walkthrough.runtime.spec.ts", testTag: "[S6-W1..W6]", owningItem: "P05" },
  { failureNo: 9, specFile: "e2e/ebatt-269-expert-reply.runtime.spec.ts", testTag: "[S4-A]", owningItem: "P06" },
  { failureNo: 10, specFile: "e2e/ebatt-305-dc-configurator.runtime.spec.ts", testTag: "[S6-1]", owningItem: "P07" },
  { failureNo: 11, specFile: "e2e/ebatt-305-dc-configurator.runtime.spec.ts", testTag: "[S6-3]", owningItem: "P07" },
  { failureNo: 12, specFile: "e2e/ebatt-320-project-workspace.runtime.spec.ts", testTag: "[A1]", owningItem: "P03" },
  { failureNo: 13, specFile: "e2e/ebatt-321-discoverability.runtime.spec.ts", testTag: "[RA-1]", owningItem: "P08" },
  { failureNo: 14, specFile: "e2e/ebatt-321-discoverability.runtime.spec.ts", testTag: "[RA-3]", owningItem: "P08" },
  { failureNo: 15, specFile: "e2e/ebatt-328-save-chip.runtime.spec.ts", testTag: "[§8.A #1]", owningItem: "P10" },
  { failureNo: 16, specFile: "e2e/ebatt-328-save-chip.runtime.spec.ts", testTag: "[§8.A #2]", owningItem: "P10" },
  { failureNo: 17, specFile: "e2e/ebatt-329-h2-parity.runtime.spec.ts", testTag: "[§8.A #3]", owningItem: "P14" },
  { failureNo: 18, specFile: "e2e/ebatt-330-dcsc-persistence.runtime.spec.ts", testTag: "[§8.A #2]", owningItem: "P12" },
  { failureNo: 19, specFile: "e2e/ebatt-331-battery-to-studio.runtime.spec.ts", testTag: "[S2-1]", owningItem: "P13" },
  // Row 20: `[§8.A#3]` NO space (byte-differs from rows 17/26); wrapped in a
  // `test.describe(...)` at ebatt-334:98 → the classifier MUST recurse suites[].
  { failureNo: 20, specFile: "e2e/ebatt-334-vendor-docs.runtime.spec.ts", testTag: "[§8.A#3]", owningItem: "P15" },
  { failureNo: 21, specFile: "e2e/ebatt-335-add-charger.runtime.spec.ts", testTag: "[RA-1]", owningItem: "P11" },
  { failureNo: 22, specFile: "e2e/ebatt-335-add-charger.runtime.spec.ts", testTag: "[RA-3]", owningItem: "P09" },
  { failureNo: 23, specFile: "e2e/ebatt-336-dcsc-to-rfq.runtime.spec.ts", testTag: "[§8.A Case A]", owningItem: "P14" },
  { failureNo: 24, specFile: "e2e/ebatt-337-package-builder.runtime.spec.ts", testTag: "[RA-5]", owningItem: "P03" },
  { failureNo: 25, specFile: "e2e/ebatt-338-document-set-checkout.runtime.spec.ts", testTag: "[RA-2]", owningItem: "P03" },
  { failureNo: 26, specFile: "e2e/ieee485-323-h2-bridge.runtime.spec.ts", testTag: "[§8.A #3]", owningItem: "P14" },
];
