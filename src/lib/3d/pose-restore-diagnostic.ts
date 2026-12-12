/**
 * Pose-restore diagnostic contract (EBATT-382 Sprint 1, spec §4.2).
 *
 * Pure geometry / classification / marker math for the row-8 W6 discriminator.
 * `e2e/design-studio/walkthrough.runtime.spec.ts` collects the numbers against
 * a live scene and emits one `[POSE_RESTORE]` line; Sprint 2 parses that line
 * out of the runtime-results artifact, so both the arm rule and the marker
 * format are load-bearing (unit-pinned by T1–T9). No I/O, no DOM, no app imports.
 */

/** Grep anchor for the diagnostic line in a CI job log / parsed stdout. */
export const POSE_RESTORE_MARKER = "[POSE_RESTORE]";

/** Differing-pixel histogram over an N×N grid, plus the bounding box. */
export const DIFF_GRID_N = 4;

/** §7.2: a deliberate super-majority — the gizmo occupies a small fraction of
 *  the frame, so a residual MOSTLY in its cell is qualitatively different from
 *  one merely INCLUDING it. Declared in advance of any measurement; T6/T7 pin it. */
export const GIZMO_CORNER_SHARE = 0.7;

export type DiffGeometry = {
  count: number;
  width: number;
  height: number;
  /** [x0,y0,x1,y1]; all -1 when count === 0. */
  bbox: readonly [number, number, number, number];
  /** Length DIFF_GRID_N², row-major. */
  grid: readonly number[];
};

export type PoseRestoreArm =
  | "VOID" // the comparison does not discriminate — instrument invalid
  | "N-noise-floor" // an unchanged scene already exceeds the threshold
  | "L-latency" // the residual disappears given one more settle
  | "G-localised" // the residual persists and is confined to the gizmo corner
  | "R-roundtrip"; // the residual persists and is scene-wide

/** Share of differing pixels in the bottom-right grid cell. Row-major N×N puts
 *  that cell LAST: (n-1)*n + (n-1) = n²-1. Returns 0 when count === 0, so a
 *  clean comparison never yields NaN from a 0/0 divide. */
export function bottomRightShare(g: DiffGeometry): number {
  if (g.count === 0) return 0;
  return g.grid[g.grid.length - 1] / g.count;
}

/** The §7.2 decision rule, in evaluation order. Pure; no I/O.
 *
 *  `input` is taken whole and read field-by-field rather than destructured:
 *  `d1` (diffPixels(F0,F1), the assertion's own number) is RECORDED but never
 *  read by the rule, which keys on d2/base/neg/brShare. */
export function classifyArm(input: {
  d1: number;
  /** diffPixels(F0, F2) — after one further settle. */
  d2: number;
  /** diffPixels(F0, B1) — renderer noise floor. */
  base: number;
  /** diffPixels(F0, F_in) — negative control. */
  neg: number;
  brShare: number;
  /** PIXEL_DIFF_MIN. */
  threshold: number;
}): PoseRestoreArm {
  if (input.neg < input.threshold) return "VOID";
  if (input.base >= input.threshold) return "N-noise-floor";
  if (input.d2 < input.threshold) return "L-latency";
  if (input.brShare >= GIZMO_CORNER_SHARE) return "G-localised";
  return "R-roundtrip";
}

/** Grep anchor for the Sprint 3b residual line — distinct from
 *  POSE_RESTORE_MARKER so both series parse out of one result's stdout. */
export const POSE_RESIDUAL_MARKER = "[POSE_RESIDUAL]";

export type ResidualArm =
  | "VOID" // negative control did not discriminate — instrument invalid
  | "C-cycle" // enter+exit with NO camera movement reproduces the residual
  | "T-transient" // two post-exit captures still differ — a live animation
  | "P-precision"; // residual needs displacement and is static — lossy round trip

/** Sprint 3b's §4 decision rule, in evaluation order. Pure; no I/O. Declared
 *  BEFORE its numbers are known: an arm chosen afterwards is not a prediction.
 *  `d1` is deliberately NOT a parameter — the marker records it, the rule must
 *  never key on it (T19c–T19f pin that, and that `threshold` IS read).
 *
 *  EBATT-385 §2.8 — `arm=` is NOT a live recommendation: `dNoWalk` has read
 *  1317-1458 in every run on record (always >> PIXEL_DIFF_MIN = 200), so this
 *  rule returns "C-cycle" unconditionally in practice, and both arms it can
 *  name — "C-cycle" (EBATT-382 Sprint 4, PR #564) and "R-roundtrip" (Sprint 3,
 *  merged) — are refuted by measurement. The rule is left unchanged: it is
 *  pre-committed and unit-pinned (T15-T20), and changing it would break the
 *  diffability of the run series. */
export function classifyResidual(input: {
  /** diffPixels(C0, C1) — enter walk-through then Esc immediately, no KeyW. */
  dNoWalk: number;
  /** diffPixels(F1, F2) — do two post-exit captures agree with each other? */
  d12: number;
  /** diffPixels(F0, F_in) — negative control, unchanged meaning. */
  neg: number;
  /** PIXEL_DIFF_MIN. */
  threshold: number;
}): ResidualArm {
  if (input.neg < input.threshold) return "VOID";
  if (input.dNoWalk >= input.threshold) return "C-cycle";
  if (input.d12 >= input.threshold) return "T-transient";
  return "P-precision";
}

/** One machine-readable line, same field grammar as formatPoseRestoreMarker:
 *  no newline, `key=value` space-separated, `bbox` comma-joined with NO spaces
 *  so whitespace stays a safe separator. */
export function formatResidualMarker(fields: {
  spec: string;
  leg: string;
  arm: ResidualArm;
  dNoWalk: number;
  d12: number;
  d1: number;
  neg: number;
  bboxNoWalk: readonly [number, number, number, number];
}): string {
  return (
    `${POSE_RESIDUAL_MARKER} spec=${fields.spec} leg=${fields.leg} ` +
    `arm=${fields.arm} dNoWalk=${fields.dNoWalk} d12=${fields.d12} ` +
    `d1=${fields.d1} neg=${fields.neg} ` +
    `bboxNoWalk=${fields.bboxNoWalk.join(",")}`
  );
}

/** One machine-readable log line — no newline, `key=value` space-separated,
 *  every numeric field round-trippable (Sprint 2 parses it). `bbox`/`grid` are
 *  comma-joined with NO spaces, so whitespace stays a safe field separator. */
export function formatPoseRestoreMarker(fields: {
  spec: string;
  leg: string;
  arm: PoseRestoreArm;
  d1: number;
  d2: number;
  base: number;
  neg: number;
  brShare: number;
  geometry: DiffGeometry;
}): string {
  const g = fields.geometry;
  return (
    `${POSE_RESTORE_MARKER} spec=${fields.spec} leg=${fields.leg} ` +
    `arm=${fields.arm} d1=${fields.d1} d2=${fields.d2} ` +
    `base=${fields.base} neg=${fields.neg} ` +
    `brShare=${fields.brShare.toFixed(6)} count=${g.count} ` +
    `w=${g.width} h=${g.height} bbox=${g.bbox.join(",")} ` +
    `grid=${g.grid.join(",")}`
  );
}
