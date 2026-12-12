/**
 * DISTSWMODEL (EBATT-627): the DC distribution topology in a studio selection. storedDistribution is the
 * write side that buildStudioSelection spreads in; storedDistributionOf is the reopen side. Pure and
 * FormState-free: the topology is not a form field (DesignFormPanel.tsx must not grow).
 */
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import { distributionTopologySchema, type DistributionTopology } from "@/lib/distribution/topology-schema";
import type { ProjectContextPatch } from "@/lib/project-context/types";

/** The topology a selection is built with; null and absent both mean none. EBATT-631 (DISTSWUI, DP-B (a)):
 *  the studio passes none at buildStudioSelection (`{}`, so FormState never holds it); carryDistribution adds
 *  the effective topology at the two send points, patchLayout and onSaveClick, before each whole-selection
 *  PATCH. An invalid draft is never carried: the last valid topology is (J5). */
export interface StudioDistributionSource {
  distribution?: DistributionTopology | null;
}

/** {} when there is no topology (never null), so such a selection keeps its pre-EBATT-627 bytes. A valid
 *  topology is stored as the schema's parse output, so its key order is the stored order (RA-1530a rule).
 *  An invalid one passes through unchanged: buildStudioSelection's parse then fails and the selection is
 *  null, as for an out-of-range clearance (studio-selection.ts:74-80). The studio never reaches that path:
 *  it carries only the last valid topology (carryDistribution below), so the null-selection outcome is not
 *  user-facing. */
export function storedDistribution(source: StudioDistributionSource): { distribution?: DistributionTopology } {
  if (source.distribution == null) return {};
  const parsed = distributionTopologySchema.safeParse(source.distribution);
  return { distribution: parsed.success ? parsed.data : source.distribution };
}

/** The topology a stored selection carries, for reopen. undefined when the selection fails the schema or has
 *  none: the studio then shows today's single-path system. */
export function storedDistributionOf(stored: unknown): DistributionTopology | undefined {
  const parsed = studioSelectionSchema.safeParse(stored);
  return parsed.success ? parsed.data.distribution : undefined;
}

/** `patch` with its studio selection carrying `topology` as the selection's LAST key (the buildStudioSelection
 *  position, studio-selection.ts:114), stored as the schema's parse output via storedDistribution. `null` removes
 *  the key (omit, never null). A patch whose selection is absent or null, or a null topology on a selection without
 *  the key, is returned unchanged: the same object, so its bytes cannot move. The caller passes a schema-valid
 *  topology: as with storedDistribution, an invalid one is carried unparsed. */
export function carryDistribution(
  patch: ProjectContextPatch, topology: DistributionTopology | null,
): ProjectContextPatch {
  const selection = patch.studioSelection;
  if (selection === null || typeof selection !== "object") return patch;
  if (topology === null && !("distribution" in selection)) return patch;
  const { distribution: _replaced, ...rest } = selection as Record<string, unknown>;
  return { ...patch, studioSelection: { ...rest, ...storedDistribution({ distribution: topology }) } };
}

/** Save topology's patch: `base` (the newest queued or the stored selection) kept byte for byte, only its
 *  topology replaced. null when `base` fails studioSelectionSchema (none stored yet, or an unreadable one). */
export function topologySavePatch(base: unknown, topology: DistributionTopology | null): ProjectContextPatch | null {
  if (!studioSelectionSchema.safeParse(base).success) return null;
  return carryDistribution({ studioSelection: base }, topology);
}

/** Save topology's states. Kept here, beside the patch builders, so the probe imports the texts under `npx tsx`. */
export type TopologySaveState = "idle" | "saving" | "saved" | "failed" | "no-project" | "no-selection";
/** Claim ↔ Effect: "saved" only after a 2xx (the EBATT-549 onSettled contract). No digits, no rating claim. */
export const TOPOLOGY_SAVE_TEXT: Readonly<Record<Exclude<TopologySaveState, "idle">, string>> = {
  saving: "Saving topology…",
  saved: "Topology saved to the project",
  failed: "The topology was not saved. Try again.",
  "no-project": "Open or save a project first: the topology is saved with the project.",
  "no-selection": "Generate or save a layout first: the topology is saved with the project's studio layout.",
};
