/** A period is one UTC calendar month, "YYYY-MM". */
export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isPeriod(value: string): boolean {
  return PERIOD_PATTERN.test(value);
}

/** The last complete UTC month at `now`, e.g. 2026-12-04 → "2026-11"; 2026-01-15 → "2025-12". */
export function lastCompleteMonth(now: Date = new Date()): string {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return d.toISOString().slice(0, 7);
}

/** "2026-11" → "November 2026", in UTC. */
export function periodLabel(period: string): string {
  const d = new Date(`${period}-01T00:00:00.000Z`);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
}

/** Normalise `quotes.updated_at` ("YYYY-MM-DD HH:MM:SS" or ISO) or unix seconds to ISO-8601 UTC. */
export function toIsoUtc(value: string | number): string {
  if (typeof value === "number") return new Date(value * 1000).toISOString();
  const iso = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(value) : d.toISOString();
}

/** True when `value` is a finite number. Used so an unknown legacy value is null, not 0. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}
