"use client";

import dynamic from "next/dynamic";
import type { UiFlag } from "@/lib/flags/ui-flag";

// FR-calc-9: per-variant dynamic import with ssr:false (NFR-perf-2 chunk-split gate)
const LegacyHybridClient = dynamic(
  () =>
    import("@/app/hybrid-calculator/LegacyHybridClient").then(
      (m) => m.default,  // Legacy keeps the original default-export shape (R-A12-4)
    ),
  { ssr: false, loading: () => null },
);
const CosmicHybridClient = dynamic(
  () =>
    import("@/app/hybrid-calculator/CosmicHybridClient").then(
      (m) => m.CosmicHybridClient,  // Cosmic uses named export per scaffold STEP 3
    ),
  { ssr: false, loading: () => null },
);

export interface HybridCalculatorClientProps {
  ui?: UiFlag;
}

export default function HybridCalculatorClient({
  ui = "legacy",
}: HybridCalculatorClientProps): React.ReactElement {
  if (ui === "cosmic") return <CosmicHybridClient />;
  return <LegacyHybridClient />;
}
