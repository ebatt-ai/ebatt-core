/**
 * Guard: the IEEE 485 accuracy notice must stay on BOTH customer-facing
 * surfaces, and both must render the SAME shared constant.
 *
 * Why a guard rather than a render test: the notice states what the capacity
 * rating factor rests on, and keeps the procurement caveat for the chemistries
 * where that factor is still a generic unvalidated table (VLA, NiCd — tracked in
 * #924). Lithium was removed from that residual when ADR-077 / LFP-1 replaced
 * the Kt table for lithium (EBATT-912, EBATT-913). Silently dropping it from either surface — or letting the
 * on-screen and in-PDF wording drift apart — would put a headline capacity
 * figure in front of a paying customer with no caveat. That is the
 * claim-vs-effect failure `.claude/rules/quality-gates.md` exists to prevent,
 * so it should fail the build, not a review.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";

const ROOT = process.cwd();
const PAGE = join(ROOT, "src/app/tools/ieee-485-battery-sizing/page.tsx");
const PDF = join(ROOT, "src/components/tools/IEEE485PDFReport.tsx");
// EBATT-424 Sprint 1 (#720): a third surface. Added, never edited into the two
// above — this file's existing entries belong to another lane (spec §6).
const CERT = join(ROOT, "src/components/tools/IEEE485ComplianceCert.tsx");
// EBATT-427 (#720): three more in-product surfaces — the two AI result cards and
// the exported single-line diagram. APPENDED. The PAGE, PDF and CERT entries
// above belong to other lanes and are not edited here (spec §6).
const CALC_CARDS = join(ROOT, "src/components/ai/cards/calculation-cards.tsx");
// EBATT-929 Sprint 1 moved the lithium branch into its own module; the LFP-1
// notice assertion follows the file, it is not weakened.
const LITHIUM_CARD = join(ROOT, "src/components/ai/cards/lithium-result-card.tsx");
const WORKFLOW_CARDS = join(ROOT, "src/components/ai/cards/workflow-cards.tsx");
const SLD_PDF = join(ROOT, "src/components/tools/SingleLineDiagramPDF.tsx");
// EBATT-930 Sprint 2: the paid report's lithium section (shared with the record).
const LITHIUM_REPORT_SECTION = join(
  ROOT,
  "src/components/tools/IEEE485LithiumReportSection.tsx",
);

const read = (p: string) => readFileSync(p, "utf8");

describe("IEEE 485 accuracy notice", () => {
  it("names the chemistries the factor is and is not validated for", () => {
    const body = IEEE485_ACCURACY_NOTICE.body;
    // The positive claim: VRLA rests on measured manufacturer data.
    expect(body).toMatch(/VRLA/);
    // The residual (#924). Word-anchored: `VLA` is not a substring of `VRLA`
    // (V-R-L-A), but anchoring states the intent and survives a future edit that
    // would make the two collide.
    expect(body).toMatch(/\bVLA\b/);
    expect(body).toMatch(/NiCd/);
    // ADR-077 / LFP-1 (EBATT-913): lithium no longer uses the Kt table, so the
    // notice must not name it. NiCd still does and the positive assertion above
    // keeps this from passing over an emptied body.
    expect(body).not.toMatch(/lithium/i);
    // Still true of the new body — the procurement caveat is the one sentence
    // that survives the rewrite unchanged.
    expect(body).toMatch(/independently verified/i);
    // EBATT-993 Sprint 4 (owner-approved 2026-12-14): the NiCd clause now states
    // the printed-rows preference and the IEEE Std 1115-2025 method.
    expect(body).toContain(
      "the selected product's own printed discharge table where eBatt holds it",
    );
    expect(body).toContain(
      "NiCd is sized by the IEEE Std 1115-2025 method, outside the scope of IEEE 485.",
    );
    // The retired generic-table-only sentence must be gone.
    expect(body).not.toContain(
      "For NiCd the factor is a generic table not validated against manufacturer data",
    );
  });

  it("no longer asserts the two defects that were closed on 2026-09-12", () => {
    // #697 and #700 are closed and the baselines re-pinned. These are ABSENCE
    // assertions over a constant this same file also asserts positively above,
    // so they cannot go vacuous: the positive block would fail first if `body`
    // were emptied.
    const body = IEEE485_ACCURACY_NOTICE.body;
    expect(body).not.toMatch(/UNDERSIZED/);
    expect(body).not.toMatch(/OVERSIZED/);
    expect(body).not.toMatch(/do not rely on short-duration results/i);
    expect(body).not.toMatch(/shorter than about one hour/i);
    expect(body).not.toMatch(/physically requires/i);
    expect(body).not.toMatch(/steady load held for several hours is not affected/i);
  });

  it("is rendered on the calculator page from the shared constant", () => {
    const src = read(PAGE);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.heading/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.body/);
    // Must not be hard-coded copy that can drift from the PDF.
    expect(src).not.toMatch(/Basis of the capacity rating factor"/);
  });

  it("is rendered in the paid PDF report from the same shared constant", () => {
    const src = read(PDF);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.heading/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.body/);
  });

  // The calculation record circulates detached from the screen that produced it,
  // so it is the surface where a missing caveat is least recoverable.
  it("is rendered in the IEEE 485 calculation record from the same shared constant", () => {
    const src = read(CERT);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.heading/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.body/);
  });

  it("appears in the PDF above the capacity figure, not buried after it", () => {
    const src = read(PDF);
    const noticeAt = src.indexOf("IEEE485_ACCURACY_NOTICE.heading");
    // `styles.capacityHighlight` is the JSX *usage*; a bare "capacityHighlight"
    // would match the StyleSheet definition near the top of the file and make
    // this assertion measure declaration order rather than render order.
    const capacityAt = src.indexOf("styles.capacityHighlight");
    expect(noticeAt).toBeGreaterThan(-1);
    expect(capacityAt).toBeGreaterThan(-1);
    expect(noticeAt).toBeLessThan(capacityAt);
  });

  // ── EBATT-427 (#720): the three surfaces added by Sprints 1-2 ──────────────
  //
  // Appended, never merged into the assertions above. These pin STRUCTURAL
  // REACH only — that each surface still reaches the shared constant. Ordering
  // and conditional rendering are covered by the Sprint 1/2 render tests
  // (`ieee485-accuracy-notice-cards.test.tsx`,
  // `ieee485-sld-accuracy-notice.test.tsx`); duplicating them here would put
  // two owners on one behaviour. The PDF ordering check above stays PDF-only by
  // design.

  // The AI assistant hands back a capacity figure in a chat card, far from the
  // calculator page that carries the on-screen banner, so this is a surface
  // where the caveat can go missing without anyone noticing on the page.
  it("is rendered on the AI calculation result card from the same shared constant", () => {
    const src = read(CALC_CARDS);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.heading/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.body/);
  });

  // The workflow phase card restates the sizing outcome inside a multi-step
  // design flow, where the reader is furthest from the original inputs.
  it("is rendered on the AI workflow phase card from the same shared constant", () => {
    const src = read(WORKFLOW_CARDS);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.heading/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.body/);
  });

  // The exported single-line diagram is a downloadable artifact: it circulates
  // as a file, so a missing caveat there is the least recoverable of all.
  it("is rendered in the exported single-line diagram from the same shared constant", () => {
    const src = read(SLD_PDF);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.heading/);
    expect(src).toMatch(/IEEE485_ACCURACY_NOTICE\.body/);
  });

  // ── EBATT-BUGFIX-3047: the LFP-1 caveat reaches the same two result surfaces ──
  //
  // Appended, never merged into the assertions above. For an LFP-1 result the
  // IEEE notice would state bases that do not apply, so these pin that both the
  // AI card and the exported SLD switch to the shared LFP-1 notice rather than
  // rendering nothing (the bug #3047 fixes).
  // EBATT-938 Sprint 1 made the notice version-parameterised; the assertion
  // follows the shared function, it is not weakened.
  it("renders the LFP-1 accuracy notice on the AI calculation result card", () => {
    const src = read(LITHIUM_CARD);
    expect(src).toMatch(/const notice = lfpAccuracyNotice\(/);
    expect(src).toMatch(/notice\.heading/);
    expect(src).toMatch(/notice\.body/);
  });

  // EBATT-938 Sprint 1 made the notice version-parameterised; the assertion
  // follows the shared function, it is not weakened.
  it("renders the LFP-1 accuracy notice in the exported single-line diagram", () => {
    const src = read(SLD_PDF);
    expect(src).toMatch(/const notice = lfpAccuracyNotice\(/);
    expect(src).toMatch(/notice\.heading/);
    expect(src).toMatch(/notice\.body/);
  });

  // EBATT-930 Sprint 2: the paid report's lithium section is the surface that
  // carries the LFP-1 caveat next to the headline capacity figure (and, because
  // the record renders the same component, both customer-facing artifacts).
  // Appended, never merged into the assertions above.
  // EBATT-938 Sprint 1 made the notice version-parameterised; the assertion
  // follows the shared function, it is not weakened.
  it("renders the LFP-1 accuracy notice in the paid report's lithium section", () => {
    const src = read(LITHIUM_REPORT_SECTION);
    expect(src).toMatch(/const notice = lfpAccuracyNotice\(/);
    expect(src).toMatch(/notice\.heading/);
    expect(src).toMatch(/notice\.body/);
  });
});
