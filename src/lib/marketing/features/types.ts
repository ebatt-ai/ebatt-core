/**
 * EBATT-919 Sprint 1 — the `/features` entry contract.
 *
 * The copy is data: the 40 entries are literals in the nine section files (Sprint 2), never
 * prose assembled here. This module owns only the vocabulary and the shapes. It is pure: no
 * imports, no `"use client"`, no `server-only`, no environment read. The schema definition in
 * `schema/definitions.json` documents the same contract and a parity test pins both.
 */

/** COPY §2 section order; each is an <h2> id and an area anchor. */
export const FEATURE_SECTION_IDS = [
  "size", "layout", "quote", "team", "site", "self-host", "built-off", "being-built", "not-built",
] as const;
export type FeatureSectionId = (typeof FEATURE_SECTION_IDS)[number];

/** The six state tags, COPY §2. */
export const FEATURE_STATES = ["live", "role", "request", "off", "building", "not-built"] as const;
export type FeatureState = (typeof FEATURE_STATES)[number];

export const FEATURE_ACCESSES = ["open", "account", "role", "none"] as const;
export type FeatureAccess = (typeof FEATURE_ACCESSES)[number];

export const FEATURE_ACTION_KINDS = ["try", "demo", "ask", "none"] as const;
export type FeatureActionKind = (typeof FEATURE_ACTION_KINDS)[number];

export type FeatureGate =
  | { kind: "siteSetting"; key: "engineeringCharge" }
  | { kind: "env"; fn: "isLetterOfIntentEnabled" | "isVendorStatementsEnabled" | "getDesignReviewOffer" }
  | { kind: "manual"; state: "request" | "building" | "not-built" };

export interface FeatureEntry {
  /** COPY §3 id; unique on the page. */
  id: string;
  name: string;
  what: string;
  limit: string;
  /** The limit used once a gated entry is on. */
  limitWhenOn?: string;
  section: FeatureSectionId;
  /** The access the entry has when it is live; "none" for every non-live entry. */
  access: FeatureAccess;
  /** The "Try it" target, or null. */
  tryIt: { href: string } | null;
  action: FeatureActionKind;
  /** Where "Ask for a demo" goes; /contact when absent. */
  actionHref?: string;
  /** null for a fixed live entry; a switch for the four gated entries; a manual state otherwise. */
  gate: FeatureGate | null;
  /** ISO date (YYYY-MM-DD) this entry was last checked against the code. */
  checkedOn: string;
}

export interface FeatureSwitchValues {
  engineeringCharge: boolean;
  letterOfIntent: boolean;
  vendorStatements: boolean;
  reviewedDesign: boolean;
}

export type FeatureAction =
  | { kind: "try"; href: string }
  | { kind: "demo"; href: string }
  | { kind: "ask" };

export interface ResolvedFeature {
  entry: FeatureEntry;
  state: FeatureState;
  /** limitWhenOn for a gated entry that is on; the entry's limit otherwise. */
  limit: string;
  /** The tag beside "Try it": "No account" or "Free account", else null. */
  accessLabel: "No account" | "Free account" | null;
  /** null for a gated entry that is off; the action otherwise. */
  action: FeatureAction | null;
}

/** COPY §2 tag words. */
export const FEATURE_STATE_LABELS: Record<FeatureState, string> = {
  live: "Live",
  role: "Live, by role",
  request: "On request",
  off: "Built, off",
  building: "Being built",
  "not-built": "Not built",
};
