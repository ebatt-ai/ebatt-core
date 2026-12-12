/**
 * DISTSWUI (EBATT-631, amendment A1, fallback F-4.1): the pieces of topology-edit.ts the eager studio graph needs,
 * so the editor operations and the tab copy stay in the lazy Distribution tab chunk. Moved verbatim; topology-edit.ts
 * re-exports them, so its importers are unchanged. Relative imports only (the topology-schema.ts rule).
 */
import { distributionTopologySchema, type DistributionTopology } from "./topology-schema";

export const STARTER_TOPOLOGY: DistributionTopology = {
  buses: [{ id: "B1" }], strings: [{ id: "S1", bus: "B1" }], changeovers: [], feeders: [],
};

/** zod issues keyed by dotted path ("" for the root); {} when `t` parses. */
export function topologyIssues(t: DistributionTopology): Readonly<Record<string, string[]>> {
  const parsed = distributionTopologySchema.safeParse(t);
  if (parsed.success) return {};
  const out: Record<string, string[]> = {};
  for (const i of parsed.error.issues) (out[i.path.join(".")] ??= []).push(i.message);
  return out;
}

/** The tab's heading and the rail button's title (the rail label is "Distribution", decision F1 (a)). */
export const DISTRIBUTION_TAB_TITLE = "Distribution & Switching";
