/**
 * EBATT-223 Sprint 1: pure recommendation engine for the wizard NextStepCard.
 *
 * Spec §2.3 mapping table. Pure function — same inputs → same outputs.
 * `intent` is typed as `string | undefined` because @/lib/ai/intents has not
 * yet merged to main as of this sprint (EBATT-222 still on a feature branch).
 * Spec §4.1 + planner risk note: leave the field optional + string-typed; a
 * follow-up sprint can tighten it to `import('@/lib/ai/intents').Intent`.
 */

export interface NextStepRecommendation {
  stage: number;
  title: string;
  href: string;
  description: string;
  intent?: string;
}

export interface NextStepResult {
  recommendedNext: NextStepRecommendation;
  alsoOption?: NextStepRecommendation;
}

const batterySearch = (projectId: string): NextStepRecommendation => ({
  stage: 5,
  title: "Battery Search",
  href: `/battery-search?projectId=${encodeURIComponent(projectId)}&from=ieee485`,
  description: "Lock in a battery model that matches your sizing.",
  intent: "pick-battery",
});

const roomLayout2d = (projectId: string): NextStepRecommendation => ({
  stage: 9,
  title: "Room Layout 2D",
  href: `/design-studio?projectId=${encodeURIComponent(projectId)}&view=plan`,
  description: "Place cabinets in the room and lock dimensions.",
});

const roomLayout3d = (projectId: string): NextStepRecommendation => ({
  stage: 9,
  title: "Room Layout 3D",
  href: `/design-studio?projectId=${encodeURIComponent(projectId)}`,
  description: "Visualize the layout in 3D for a final check.",
});

const h2Zones = (projectId: string): NextStepRecommendation => ({
  stage: 9,
  title: "H₂ Zones",
  href: `/design-studio?projectId=${encodeURIComponent(projectId)}&panel=safety`,
  description: "Map ventilation zones for hydrogen compliance.",
});

const proPackage = (projectId: string): NextStepRecommendation => ({
  stage: 10,
  title: "Generate Pro Package",
  href: `/projects/${encodeURIComponent(projectId)}?focus=design-packages`,
  description: "Bundle all design artifacts into a Pro deliverable.",
  // EBATT-551 (D4): no `intent`. The design-package intent is withdrawn, so NextStepCard's
  // "Continue with AI" (aiHref, NextStepCard.tsx:46-49) opens a plain project chat.
});

export function getNextStepFor(
  projectId: string,
  stage: number,
  hasIeee485: boolean,
  hasH2Vent: boolean,
  hasBattery: boolean,
  _hasRoom: boolean,
  _hasH2Zone: boolean,
): NextStepResult | null {
  if (stage >= 10) return null;
  if (stage >= 9) {
    return { recommendedNext: proPackage(projectId) };
  }
  if (stage === 5 || hasBattery) {
    return {
      recommendedNext: roomLayout2d(projectId),
      alsoOption: roomLayout3d(projectId),
    };
  }
  // Stage 4 / post-IEEE485 / post-H2Vent. Spec §2.3 tiebreaker: when both are
  // saved, prefer H₂ Zones (more cohesive flow; vent room dim feeds zones).
  if (stage === 4 || hasIeee485 || hasH2Vent) {
    if (hasH2Vent) {
      return {
        recommendedNext: h2Zones(projectId),
        alsoOption: roomLayout2d(projectId),
      };
    }
    return { recommendedNext: batterySearch(projectId) };
  }
  return null;
}
