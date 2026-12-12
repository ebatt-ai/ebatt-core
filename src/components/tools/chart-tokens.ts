// Cosmic-tokenised recharts colour scales (FR-chart-2).
// Consumed by CosmicIEEE485SizingCalculator + CosmicHydrogenVentingCalculator
// + cosmic Hybrid chart panels (Sprint 1c / Sprint 2).
// Legacy variants use hard-coded palettes and do NOT import from this file.

export const CHART_COLORS = {
  primary: "var(--rim)",
  secondary: "var(--warm)",
  grid: "var(--rim-hair)",
  text: "var(--ink-2)",
  fault: "var(--fault)",
  ok: "var(--ok)",
  multiLine: [
    "var(--rim)",
    "var(--warm)",
    "var(--ok)",
    "var(--fault)",
    "var(--ink-2)",
  ] as const satisfies readonly string[],
} as const;

export type ChartColorToken = keyof Omit<typeof CHART_COLORS, "multiLine">;
