/**
 * ieee485-parity-exclusions — EBATT-421 Sprint 4
 *
 * The Cosmic↔Legacy parity guard's EXCLUSION LEDGER, split out of
 * `ieee485-parity-manifest.ts` so that file lands under the 300-line ceiling in
 * `.claude/rules/quality-gates.md` without shortening any reviewed row. Split,
 * not trimmed: every `reason` and `citation` below is byte-identical to what
 * Sprints 2-3 reviewed, apart from source-line anchors corrected by Sprint 4's
 * citation sweep. `ieee485-parity-manifest.ts` re-exports both symbols, so no
 * importer changes.
 *
 * This module is DATA plus the prose that justifies it. The derivation
 * algorithm — name resolution, inventory collection, the coverage check — stays
 * in the manifest.
 */

/** A Legacy identity deliberately not required of Cosmic. */
export interface ParityExclusion {
  /** Matches `ControlIdentity.key` exactly — never a prefix or a regex. */
  key: string;
  /** Why Cosmic need not render it. Prose, reviewed by a human. */
  reason: string;
  /** Where the ruling lives: a spec id, guard file, or plan item. */
  citation: string;
}

/**
 * The exclusion ledger — REVIEWED PROSE, not a cleanup surface. Growing it is a
 * decision that must name the ruling permitting the row. Reconciled against a
 * measured render: every key is confirmed present in the derived Legacy
 * inventory by `ieee485-cosmic-legacy-parity.test.tsx` case 6, which reddens on
 * any row that stops matching. Why it deviates from spec §4.3's "only E1–E4 on
 * landing" (E2 deleted, E5–E7 added), and each row's evidence:
 * `docs/architecture-status/EBATT-421-cosmic-legacy-parity.md` §5.
 */
export const PARITY_EXCLUSIONS: readonly ParityExclusion[] = [
  {
    // E1. `Accordion` (Legacy:107-146) renders its `title` inside a real
    // <button> (that button is Legacy:121-141; `{title}` is Legacy:134), so
    // `action:` is the well-founded category here.
    key: "action:ieee 485 methodology",
    reason:
      "Cosmic ships five MethodPopover bodies instead of a collapsible section. A deliberate replacement, not a loss.",
    citation: "EBATT-412; src/components/tools/method-content.tsx",
  },
  {
    // E3. MEASURED — Legacy:1671, gated on `isClient && calculationDetails`,
    // which is why the guard's post-calculation state sets that field.
    key: "action:download pdf report",
    reason:
      "Present in Cosmic as 'Download PDF', repositioned into the action stack. Same deliverable, different label.",
    citation: "EBATT-410",
  },
  {
    // E4. MEASURED — Legacy:1400-1424.
    key: "action:request quote for this configuration",
    reason:
      "Present in Cosmic as 'Request quote'. Same rationale as E3.",
    citation: "EBATT-410",
  },
  {
    // E5-E6. MEASURED. Legacy's section chrome is four <Accordion> toggles
    // (:716/:908/:1362/:1765); Cosmic's is a three-step section nav
    // (Cosmic:750-767). "Load Profile" ↔ "Load profile" matches by name already.
    key: "action:battery configuration",
    reason:
      "Cosmic renders this section as the 'Battery selection' step of its section nav (Cosmic:757-761). Same section chrome, different label — the E3/E4 ruling; and section chrome is neither a user-editable control nor a deliverable action (spec §2.1).",
    citation: "EBATT-421 Sprint 3 measured inventory; Cosmic:750-767; Legacy:716",
  },
  {
    key: "action:calculation results",
    reason:
      "Cosmic renders this section as the 'Results' step of its section nav (Cosmic:762-766). Same section chrome, different label.",
    citation: "EBATT-421 Sprint 3 measured inventory; Cosmic:750-767; Legacy:1362",
  },
  {
    // E7. MEASURED (Sprint 3). A name-SOURCE difference, not a missing control.
    key: "input:load description (optional)",
    reason:
      "Present in Cosmic as 'Description' (Cosmic:1464-1478) — same control, same placeholder. Legacy renders no <label> at all (Legacy:1113-1122) so its name falls through to the placeholder, while Cosmic has a real label[for]. Cosmic's control is pinned independently by cosmic-ieee485-p04-restorations.test.tsx:199, so this row opens no blind spot.",
    citation: "EBATT-411; cosmic-ieee485-p04-restorations.test.tsx:199",
  },
] as const;
