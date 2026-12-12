/**
 * EBATT-919 Sprint 1 — the pure `/features` state resolver.
 *
 * The page reads the four request-time switches and passes them in (Sprint 3); this module
 * performs no I/O and reads no environment variable. A gated entry that is off keeps its normal
 * limit and gets no action, whatever its `action` field says (SPEC §4.1's "Built, off" rule).
 */
import type {
  FeatureAction, FeatureEntry, FeatureGate, FeatureState, FeatureSwitchValues, ResolvedFeature,
} from "./types";

export const FEATURE_STATE_FILTERS = [
  { value: "all", label: "All" },
  { value: "live", label: "Live" },
  { value: "request", label: "On request" },
  { value: "off", label: "Built, off" },
  { value: "building", label: "Being built" },
  { value: "not-built", label: "Not built" },
] as const;
export type FeatureStateFilter = (typeof FEATURE_STATE_FILTERS)[number]["value"];

const ACCESS_LABEL = { open: "No account", account: "Free account", role: null, none: null } as const;

function gateValue(gate: Exclude<FeatureGate, { kind: "manual" }>, values: FeatureSwitchValues): boolean {
  if (gate.kind === "siteSetting") return values.engineeringCharge;
  if (gate.fn === "isLetterOfIntentEnabled") return values.letterOfIntent;
  if (gate.fn === "isVendorStatementsEnabled") return values.vendorStatements;
  return values.reviewedDesign;
}

function actionOf(entry: FeatureEntry): FeatureAction | null {
  if (entry.action === "try") return entry.tryIt === null ? null : { kind: "try", href: entry.tryIt.href };
  if (entry.action === "demo") return { kind: "demo", href: entry.actionHref ?? "/contact" };
  if (entry.action === "ask") return { kind: "ask" };
  return null;
}

/** Pure: the same entry and switch values always give the same public state. */
export function resolveFeature(entry: FeatureEntry, values: FeatureSwitchValues): ResolvedFeature {
  const liveState: FeatureState = entry.access === "role" ? "role" : "live";
  const state: FeatureState =
    entry.gate === null
      ? liveState
      : entry.gate.kind === "manual"
        ? entry.gate.state
        : gateValue(entry.gate, values)
          ? liveState
          : "off";
  const limit = state !== "off" && entry.limitWhenOn !== undefined ? entry.limitWhenOn : entry.limit;
  return {
    entry,
    state,
    limit,
    accessLabel: entry.action === "try" ? ACCESS_LABEL[entry.access] : null,
    action: state === "off" ? null : actionOf(entry),
  };
}

/** "live" filter includes both Live and Live, by role. */
export function matchesStateFilter(state: FeatureState, filter: FeatureStateFilter): boolean {
  if (filter === "all") return true;
  if (filter === "live") return state === "live" || state === "role";
  return state === filter;
}
