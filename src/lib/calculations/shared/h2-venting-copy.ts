/**
 * EN 50272-2 hydrogen venting — user-facing copy, one source.
 *
 * Client-safe: string constants and pure helpers only. Do NOT import
 * "server-only" here — the calculator components, the PDF report and the
 * server-only notes builder all import this module.
 *
 * Every literal below is an owner decision in
 * docs/prds/2026-11-26-en50272-verification-prd.md and, for P01, in
 * docs/prds/2026-11-26-claim-accuracy-bundle-prd.md. Change a literal only with
 * the owner decision that changes it, and re-pin the surfaces' tests.
 */

/** OD-1 — eBatt's own 100 cm² floor, stricter than EN 50272-2:2001 cl. 8.3. */
export const APERTURE_FLOOR_NOTE =
  "eBatt applies a 100 cm² minimum free area as its own floor; EN 50272-2:2001 cl. 8.3 requires A = 28·Q and sets no minimum.";

/** OD-5 — the stack-effect aperture is eBatt's method, not the standard's. */
export const STACK_EFFECT_NOTE =
  "eBatt method beyond EN 50272-2 (stack effect); the cl. 8.3 figure is shown alongside.";

/** OD-4 — the cl. 8.2 basis that replaces "2% (50% of LEL)". */
export const CONCENTRATION_BASIS_NOTE =
  "Ventilation sized per EN 50272-2:2001 cl. 8.2: dilution below 4% (v = 24) with general safety factor s = 5.";

/** OD-3 — Qh2 includes Table 1's safety factor and is display-only. */
export const HYDROGEN_PRODUCTION_NOTE =
  "Includes Table 1's safety factor f_s = 5; not the expected hydrogen generation.";

/** Decision point 4 — the margin is against eBatt's floor, not a standard minimum. */
export const SAFETY_MARGIN_BASIS =
  "above eBatt's 100 cm² floor (cl. 8.3 sets no minimum)";

/** OD-6 — safety distance d (cl. 8.7, Annex B), N = 1 vent opening per cell. */
export const SAFETY_DISTANCE_LABEL =
  "Safety distance d (cl. 8.7, Annex B; N = 1)";

/** Footnote 5 — the monobloc multiplier is a caveat, not an input. */
export const SAFETY_DISTANCE_CAVEAT =
  "For monoblocs, multiply by the cube root of N, where N = cells per monobloc.";

/** P04 — the badge claim, one source for the four surfaces and the public page. */
export const VERIFICATION_CLAIM =
  "Calculated per EN 50272-2:2001 — verified against 10 worked cases";

/** P04 — the published verification record the badge links to. */
export const VERIFICATION_HREF = "https://ebatt.ai/trust/en-50272-2";

/** P01 (OD-1) — the certificate is a calculation certificate, not a compliance certificate. */
export const CERTIFICATE_TITLE =
  "EN 50272-2:2001 Ventilation Calculation Certificate";

/** P01 (OD-1) — the download button names what the document is. */
export const DOWNLOAD_BUTTON_LABEL = "Download Calculation Certificate";

/** P01 (OD-3) — the verification record behind the calculator's version footer. */
export const VERIFICATION_FOOTER =
  "Verified against 10 worked cases, 26 Nov 2026";

/** P01 (OD-2) — the checklist rows the calculator does not compute, neutralised. */
export const NEUTRAL_HYDROGEN_CONCENTRATION_ROW =
  "Install ventilation of at least Q to keep hydrogen below 4% (cl. 8.2) — confirm on site";
export const NEUTRAL_VENTILATION_TYPE_ROW =
  "Confirm the ventilation type suits the room — not assessed by this calculator";

/** cl. 8.2 capacity basis for the DOM surfaces. */
export function capacityBasisLabel(batteryType: string): "C₁₀" | "C₅" {
  return batteryType === "NiCad" ? "C₅" : "C₁₀";
}

/** cl. 8.2 capacity basis, ASCII for the react-pdf surfaces. */
export function capacityBasisPlain(batteryType: string): "C10" | "C5" {
  return batteryType === "NiCad" ? "C5" : "C10";
}

/** cl. 8.2 capacity basis note for the calculator inputs. */
export function capacityBasisNote(batteryType: string): string {
  return batteryType === "NiCad"
    ? "C₅ at 1.00 V/cell (EN 50272-2:2001 cl. 8.2)"
    : "C₁₀ at 1.80 V/cell (EN 50272-2:2001 cl. 8.2)";
}
