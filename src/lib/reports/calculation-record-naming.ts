/**
 * Canonical names for the IEEE 485 calculation record (EBATT-424 §9,
 * PRD docs/prds/IEEE485-DCSC-RELATIONSHIP.md §10.1).
 *
 * §9 rules the artifact's name an open naming decision and requires it be
 * changeable "in one pass". Sprint 1 chose the full title; Sprint 2 derives the
 * two shorter registers the other surfaces need and centralises all three here,
 * because §2.2 faults the existing design for duplicating the literal rather
 * than sharing it.
 *
 * NO React, @react-pdf, or Node-builtin imports may be added to this module.
 * It is imported by server-side surfaces (doc-register/types.ts, package-tools.ts,
 * compiler-filing.tsx) as well as by the PDF component, so a stray import here
 * would drag a PDF renderer or a Node builtin onto a Worker surface
 * (`npm run guard:worker` is the deterministic check).
 */

/** Full title: the PDF's own title bar and download metadata. */
export const CALCULATION_RECORD_TITLE =
  'IEEE 485-2020 Battery Sizing Calculation Record';

/** Short label: doc-register rows, design-package cards, report-type badge. */
export const CALCULATION_RECORD_LABEL = 'IEEE 485 Calculation Record';

/** Filename stem: the saved PDF and the design-package zip entry. */
export const CALCULATION_RECORD_FILENAME_SLUG = 'ieee485-calculation-record';
