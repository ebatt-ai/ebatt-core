import type { DimLine, Point2 } from './sheet-model';

/**
 * Tiered dimension-chain builder (EBATT-250 Sprint 2).
 *
 * Pure model-space math: builds `DimLine`s from feature tick positions,
 * promoting a span to the next tier when its text would collide with a
 * neighbour's. The model stores `tier` only. `layoutViewDimensions`
 * (`dimension-layout.ts`, EBATT-751) turns a tier into a fixed paper-space
 * offset, `8 + 10 × tier` pt, stacked outward from the view's bounding box
 * (`extentsMm`), never from the line's own coordinate (operator ruling
 * 2026-11-20); identical at every sheet scale. No pre-baked offsets live here.
 *
 * Promotion is a SINGLE forward pass over adjacent same-tier pairs:
 * promoted spans are NOT re-checked against their new tier (no fixed-point
 * iteration), and tiers are capped at 3 — a span already at tier 3 stays
 * put. This v1 simplification is intentional and pinned by tests.
 * When `startTier === 1` and the axis has ≥ 2 feature spans after coincident ticks merge, the overall
 * span goes one tier above the highest feature tier on its axis (tier 2, or 3 after a promotion). A
 * one-span axis gets no overall: it would repeat its only span with the same end points and value
 * (DL-2, EBATT-756).
 * A figure is `Math.round(hi) − Math.round(lo)`, the difference of its ticks' rounded positions, so the feature
 * figures on an axis sum to its overall figure (DL-6, OD-5, EBATT-757).
 */

export interface DimTick { posMm: number; label?: string }

export interface DimAxisSpec {
  axis: 'horizontal' | 'vertical';
  baselineMm: number;     // bbox edge the chain stacks outward from
  alongMm: number;        // fixed model coord on the perpendicular axis
  ticks: DimTick[];       // feature positions; producer supplies sorted
  startTier: number;      // 1 = feature dims (overall span appended above them)
}

/**
 * v1 model-space text-width heuristic: estimated text width of a dimension
 * is `digit count of valueMm × this constant` (mm). Exported so tests derive
 * collision tick positions from it instead of hard-coding magic numbers.
 * Known limitation: model-space width does not track paper-space text at
 * different scales; the heuristic only fires for genuinely tight clusters.
 */
export const DIM_TEXT_DIGIT_WIDTH_MM = 6;

interface Span { lo: number; hi: number; tier: number }

const MAX_TIER = 3;

/** Fewest feature spans an axis needs before an overall span is added: one span is its own overall (EBATT-756). */
const MIN_SPANS_FOR_OVERALL = 2;

/** The printed figure: the difference of the span's rounded end positions, not the rounded difference, so a
 *  chain's feature figures always sum to its overall figure (DL-6, OD-5, EBATT-757). A 44.45 mm RU prints 44 or 45. */
const valueMmOf = (s: Span): number => Math.round(s.hi) - Math.round(s.lo);

/** Drops every tick whose rounded millimetre equals the previous kept tick's, keeping the first. Ticks that
 *  round to the same millimetre would print a 0 span, and on a one-span axis would also add a repeated
 *  overall (#2360). `ticks` must already be sorted ascending. `!==` (not `Object.is`) so -0 equals 0. */
function mergeCoincidentTicks(ticks: DimTick[]): DimTick[] {
  const kept: DimTick[] = [];
  for (const t of ticks) {
    const last = kept[kept.length - 1];
    if (last === undefined || Math.round(t.posMm) !== Math.round(last.posMm)) kept.push(t);
  }
  return kept;
}

const textHalfWidthMm = (s: Span): number =>
  (String(valueMmOf(s)).length * DIM_TEXT_DIGIT_WIDTH_MM) / 2;

const midMm = (s: Span): number => (s.lo + s.hi) / 2;

/** Texts collide when midpoints sit closer than the sum of half-widths. */
const overlaps = (prev: Span, cur: Span): boolean =>
  midMm(cur) - midMm(prev) < textHalfWidthMm(prev) + textHalfWidthMm(cur);

/**
 * `from`/`to` carry pure baseline geometry in model mm: the moving
 * coordinate runs lo→hi on the spec's axis; the fixed perpendicular
 * coordinate is `alongMm` (per its doc-comment). `baselineMm` maps to no
 * DimLine field: renderers stack tiers from the view's `extentsMm`
 * (`dimension-layout.ts`, EBATT-751), so `from`/`to` only fix the span
 * along its axis.
 */
function toDimLine(spec: DimAxisSpec, s: Span): DimLine {
  const from: Point2 =
    spec.axis === 'horizontal'
      ? { x: s.lo, y: spec.alongMm }
      : { x: spec.alongMm, y: s.lo };
  const to: Point2 =
    spec.axis === 'horizontal'
      ? { x: s.hi, y: spec.alongMm }
      : { x: spec.alongMm, y: s.hi };
  return { from, to, valueMm: valueMmOf(s), tier: s.tier, axis: spec.axis };
}

/**
 * Builds tiered dimension chains. Ticks are sorted, then coincident ticks (the
 * same rounded millimetre, `Math.round(posMm)`) merge, keeping the first
 * (#2360). Promotes a span to the next tier on collision (shorter span
 * promotes; on equal lengths the later/higher-lo span promotes). Output order
 * is deterministic: input spec order, feature spans ascending by `lo`, then —
 * when `startTier === 1` and the spec has ≥ 3 ticks after merging (≥ 2
 * feature spans) — one overall span (first→last tick) one tier above the
 * highest feature tier (EBATT-751 Decision point 5), appended after the
 * promotion pass and exempt from collision checks. A spec with fewer than 2
 * ticks after merging contributes no DimLines. `DimTick.label` is accepted
 * per the model but unused in v1 (renderer text is `valueMm`).
 */
export function buildDimensionChains(specs: DimAxisSpec[]): DimLine[] {
  const out: DimLine[] = [];
  for (const spec of specs) {
    const ticks = mergeCoincidentTicks([...spec.ticks].sort((a, b) => a.posMm - b.posMm));
    if (ticks.length < 2) continue;
    const spans: Span[] = ticks.slice(1).map((t, i) => ({
      lo: ticks[i].posMm, hi: t.posMm, tier: spec.startTier,
    }));
    // promote shorter span on overlap; stable by lo
    for (let i = 1; i < spans.length; i++) {
      const prev = spans[i - 1], cur = spans[i];
      if (cur.tier === prev.tier && overlaps(prev, cur)) {
        const promoted = cur.hi - cur.lo <= prev.hi - prev.lo ? cur : prev;
        if (promoted.tier < MAX_TIER) promoted.tier += 1;
      }
    }
    for (const s of spans) out.push(toDimLine(spec, s));
    if (spec.startTier === 1 && spans.length >= MIN_SPANS_FOR_OVERALL) {
      // Decision point 5 (EBATT-751): the overall span sits one tier above the highest feature tier on
      // this axis, so it never shares an offset with a promoted span. A single pass promotes a span to
      // tier 2 at most, so the overall span lands on tier 2 or 3 (MAX_TIER). A one-span axis has no
      // overall: it would repeat that span (EBATT-756).
      const highest = spans.reduce((m, s) => Math.max(m, s.tier), spec.startTier);
      out.push(toDimLine(spec, {
        lo: ticks[0].posMm,
        hi: ticks[ticks.length - 1].posMm,
        tier: highest + 1,
      }));
    }
  }
  return out;
}
