/**
 * EBATT-242 Sprint 3 — presentation helpers for the Atlas review UI.
 * Pure formatting / class-map helpers only (no fetch, no state).
 */
import type { AtlasDataQualityFlag } from "@/lib/atlas/review-types";

/** Tailwind classes for a data-quality flag chip by severity. */
export function flagChipClass(severity: AtlasDataQualityFlag["severity"]): string {
  return severity === "warn"
    ? "bg-amber-900/30 border-amber-600/40 text-amber-200"
    : "bg-slate-800 border-slate-600 text-slate-300";
}

/** Tailwind classes for the atlas_stage badge. */
export function stageBadgeClass(stage: string): string {
  switch (stage) {
    case "approved":
      return "bg-emerald-900/30 border-emerald-600/40 text-emerald-200";
    case "under_review":
      return "bg-cyan-900/30 border-cyan-600/40 text-cyan-200";
    case "rejected":
      return "bg-red-900/30 border-red-600/40 text-red-200";
    default:
      return "bg-slate-800 border-slate-600 text-slate-300";
  }
}

/** Format an ISO date string as YYYY-MM-DD; em-dash for null/empty. */
export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toISOString().slice(0, 10);
}

/** Whole-day age between an ISO date and now. */
export function ageDays(value: string | null | undefined): string {
  if (!value) return "—";
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return "—";
  const days = Math.max(0, Math.floor((Date.now() - then) / 86_400_000));
  return `${days}d`;
}

/**
 * EBATT-318 Sprint 4 — label + Tailwind classes for the per-manufacturer
 * promotion-progress badge shown on the review list ("N/M promoted").
 * 0 promoted → neutral (slate); N>0 → count badge (emerald). Pure/deterministic
 * (unit-tested directly); reuses the exact class strings used elsewhere in this
 * file (stageBadgeClass) so the visual system stays consistent.
 */
export function promotedBadge(
  promotedCount: number,
  productCount: number,
): { label: string; className: string } {
  const label = `${promotedCount}/${productCount} promoted`;
  const className =
    promotedCount > 0
      ? "bg-emerald-900/30 border-emerald-600/40 text-emerald-200"
      : "bg-slate-800 border-slate-600 text-slate-300";
  return { label, className };
}
