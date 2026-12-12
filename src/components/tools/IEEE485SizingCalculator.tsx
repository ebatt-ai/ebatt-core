"use client";

import dynamic from "next/dynamic";
import type { UiFlag } from "@/lib/flags/ui-flag";

// FR-calc-9: per-variant dynamic import with ssr:false (NFR-perf-2 chunk-split gate)
const LegacyIEEE485SizingCalculator = dynamic(
  () =>
    import("@/components/tools/LegacyIEEE485SizingCalculator").then(
      (m) => m.LegacyIEEE485SizingCalculator,
    ),
  { ssr: false, loading: () => null },
);
const CosmicIEEE485SizingCalculator = dynamic(
  () =>
    import("@/components/tools/CosmicIEEE485SizingCalculator").then(
      (m) => m.CosmicIEEE485SizingCalculator,
    ),
  { ssr: false, loading: () => null },
);

export interface IEEE485SizingCalculatorProps {
  ui?: UiFlag;
}

// Default mirrors DEFAULT_FLAG ("cosmic") so an omitted prop does not silently
// fall back to Legacy (FR-cutover-2). DEFAULT_FLAG itself is not imported here
// because ui-flag.ts imports next/headers at module top, which would pull a
// server-only module into this "use client" bundle and break the build — every
// client importer of ui-flag uses a type-only import for the same reason.
export function IEEE485SizingCalculator({
  ui = "cosmic",
}: IEEE485SizingCalculatorProps) {
  if (ui === "cosmic") return <CosmicIEEE485SizingCalculator />;
  return <LegacyIEEE485SizingCalculator />;
}

export default IEEE485SizingCalculator;
