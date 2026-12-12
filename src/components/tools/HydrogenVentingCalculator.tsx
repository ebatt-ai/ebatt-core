"use client";

import dynamic from "next/dynamic";
import type { UiFlag } from "@/lib/flags/ui-flag";

// FR-calc-9: per-variant dynamic import with ssr:false (NFR-perf-2 chunk-split gate)
const LegacyHydrogenVentingCalculator = dynamic(
  () =>
    import("@/components/tools/LegacyHydrogenVentingCalculator").then(
      (m) => m.LegacyHydrogenVentingCalculator,
    ),
  { ssr: false, loading: () => null },
);
const CosmicHydrogenVentingCalculator = dynamic(
  () =>
    import("@/components/tools/CosmicHydrogenVentingCalculator").then(
      (m) => m.CosmicHydrogenVentingCalculator,
    ),
  { ssr: false, loading: () => null },
);

export interface HydrogenVentingCalculatorProps {
  ui?: UiFlag;
}

export function HydrogenVentingCalculator({
  ui = "legacy",
}: HydrogenVentingCalculatorProps) {
  if (ui === "cosmic") return <CosmicHydrogenVentingCalculator />;
  return <LegacyHydrogenVentingCalculator />;
}

export default HydrogenVentingCalculator;
