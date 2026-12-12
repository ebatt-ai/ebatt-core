/**
 * EBATT-961 (TM_S1) — the feature list (PRD "The feature list (labels and proof)") and the
 * evidence join. A tick is shown only when the account has a usage event of one of its kinds;
 * assistant and search have none, so they are private ticks (C2, C3).
 */
import type { TestimonialFeature, TestimonialFeatureId } from "./types";

export const TESTIMONIAL_FEATURES: readonly TestimonialFeature[] = [
  { id: "ieee485", label: "IEEE 485 battery sizing", kinds: ["calc.ieee485"] },
  { id: "h2venting", label: "Hydrogen venting (EN 50272-2)", kinds: ["calc.h2venting"] },
  { id: "ups", label: "UPS battery sizing", kinds: ["calc.ups"] },
  { id: "raps", label: "Off-grid (RAPS) sizing", kinds: ["calc.raps"] },
  { id: "spatial", label: "Battery room layout", kinds: ["calc.spatial"] },
  { id: "equipmentrack", label: "Equipment rack layout", kinds: ["calc.equipmentrack"] },
  { id: "pdf", label: "PDF report", kinds: ["report.draft", "report.submission"] },
  { id: "assistant", label: "AI assistant", kinds: [] },
  { id: "search", label: "Battery search", kinds: [] },
];

/** Ticked ids the account proves, in feature-list order; an unknown or unproven tick drops. */
export function provenFeatures(
  ticked: readonly string[],
  kindsSeen: readonly string[],
): TestimonialFeatureId[] {
  const tickedSet = new Set(ticked);
  const kinds = new Set(kindsSeen);
  return TESTIMONIAL_FEATURES
    .filter((feature) => tickedSet.has(feature.id) && feature.kinds.some((kind) => kinds.has(kind)))
    .map((feature) => feature.id);
}
