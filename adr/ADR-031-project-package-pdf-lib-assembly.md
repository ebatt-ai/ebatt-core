# ADR-031: The project package is assembled server-side with pdf-lib from already-filed PDFs, filed as `PROJECT_PACKAGE`, and charged last

- **Status:** Accepted
- **Date:** 2026-09-30
- **Spec:** EBATT-547 — Assemble project package (D6); closes #1135 (program `zero-reentry-2026-09`, item P15)
- **Deciders:** spec author (decisions D-1..D-12), Planner/Builder per sprint, recorded by the Docs agent

## Context

The project page had no action that turns a project's documents into one deliverable (audit J9, #1135).
`POST /api/v1/packages/document-set` builds a ZIP, returns 400 at zero documents and files nothing, so it
could not serve J9's seeded project (no filed documents). Workers cannot render PDFs with
`@react-pdf/renderer` `renderToBuffer` (#304; enforced by `scripts/worker-constraint-guard.ts`). The same
PRD item also found that per-document Regenerate posted `btoa("regenerated-placeholder")` (23 bytes) and
the route saved it as a new S3 revision.

## Decision

1. Assemble with `pdf-lib` (`^1.17.1`, MIT, pure JS, no `renderToBuffer`) on the server: a cover sheet of
   included / missing / "filed but not included" items, followed by the merged filed PDFs.
   Composer: `src/lib/packages/project-package-pdf.ts`; service: `src/lib/packages/project-package.ts`;
   route: `POST /api/v1/projects/[id]/package`.
2. The result is filed as one `doc_register` row of a new `DocTypeV2` value `PROJECT_PACKAGE` (E6, stage 10).
   E6 evidence becomes `facts.packageComplete || filed.has('PROJECT_PACKAGE')`; status stays derived (D5), never stored.
3. Order of effects: every fallible step (size limit, R2 reads, compose, file) runs before the charge; the
   3-credit charge (`CREDIT_COSTS.project_package`, via `atomicDeductForDocumentSet`) is last. A refused
   charge withdraws the filed package with `current_status = 'S5'` (never a delete: `revision_events` is a
   hash-chained ledger). Assembling does not open a free-regeneration window.
4. The UI states missing items and the 3-credit cost in a dialog before any charge. A filed document that
   cannot be merged is listed on the cover sheet with its reason and assembly continues.
5. Regenerate re-renders on the client through the same resolver and producer path as the Pro upgrade
   instead of posting placeholder bytes. As shipped it is offered only for `INSTALL` and `MAINT`
   (`canRegenerateDocType` = producer AND complete resolver props). Every other producer doc type, including
   `DCSC_REPORT`, hides the button.

We will not render PDFs server-side with `@react-pdf/renderer`. We will not delete `doc_register` rows to undo a refused charge.

## Consequences

- **Positive:** a package can be built from zero filed PDFs (cover sheet only); a failed compose or filing
  charges nothing; the 23-byte placeholder can no longer become a revision; Regenerate cannot reach a
  render that is known to throw.
- **Negative:**
  - Worker bundle +200.46 KiB gzip (Sprint 4 dry-run: 3972.07 -> 4172.53 KiB gzip; stop rule 9216 KiB).
  - Regenerate was narrowed from spec D-11 ("shown for doc types with a producer") after the Tester's
    RA-547B3 failed: `resolveSourceStateForDocType('INSTALL')` returned only `{ aiContext }`, so
    `InstallationChecklist` threw on `preInstallationChecks`. A real-renderer test then showed all 17
    producer doc types throw on a sparse project. INSTALL and MAINT now get complete template props; the
    other 15 are hidden in `DocumentsCard`.
  - `DCSC_REPORT` Regenerate is hidden rather than failing with a toast, which departs from the spec's
    disclosed gap (section 7.5).
  - A hand-uploaded `PROJECT_PACKAGE` also completes E6 (D-2): `doc_register` has no originator column.
- **Neutral / open:**
  - `PackageUpgradeModal` (EBATT-226, pre-existing) still attempts the 15 producer doc types that throw on sparse projects.
  - The regenerate route stores client-supplied `pdfBase64` bytes; no server-side `%PDF-` magic or size check (security appendix, pre-existing).
  - Single-row charge: `atomicDeductForDocumentSet` needs one `credits` row holding >= 3 while the pre-flight reads the total balance.
  - No idempotency key: two confirmed POSTs assemble and charge twice (same as `document-set`).
  - 25 MiB `MAX_PACKAGE_INPUT_BYTES` and workerd CPU/memory at that limit are unmeasured.
  - Production J9 (spends 3 real credits) has not been run; it passed on a seeded preview.

## Alternatives Considered

- **Extend `document-set`.** Rejected: ZIP output, 400 at zero documents, files nothing.
- **Reuse an existing doc type (e.g. `CERT485`).** Rejected: mislabels the artefact and feeds calculation-record logic.
- **Delete rows on a refused charge.** Rejected: breaks the `revision_events` hash chain; S5 withdrawal is the existing precedent (expert cancellation).
- **Fail the whole package when one filed PDF is unmergeable.** Rejected: one encrypted vendor PDF would block the project permanently.
- **Remove Regenerate (PRD's other option).** Rejected in the spec: six-file change and it drops the window Pro-upgrade buyers paid for. The shipped outcome is a narrowing: removed for 15 types, working for 2.
- **Embed a Unicode font for cover text.** Rejected: needs `@pdf-lib/fontkit` and a font in the bundle; text goes through `toWinAnsi`.

## References

- Spec: `docs/agent-comms/EBATT-547/SPEC.md`; plan: `docs/plans/EBATT-547-implementation-plan.md`
- Sprint PRs: #1201, #1203, #1205, #1208, #1210, #1213
- Related: EBATT-537 (charge-last order), EBATT-545 (derived E6 evidence), EBATT-539 (doc-type registration), ADR-0006 (doc-register doc type app-layer enforcement)
- Issue: #1135; J9 in #1141
