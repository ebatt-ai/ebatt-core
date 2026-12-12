/**
 * EBATT-919 Sprint 2 — the nine `/features` sections in COPY §2 order.
 *
 * The entries themselves are literals in the nine section files, transcribed byte for byte from
 * `docs/features-page/COPY.md` §3. This module only registers them in page order and carries the
 * F07 issue-log flag, so nothing links to a route that does not exist yet.
 */
import type { FeatureEntry, FeatureSectionId } from "./types";
import { SIZE_AND_CHECK } from "./size-and-check";
import { LAY_OUT_DRAW } from "./lay-out-draw";
import { QUOTE } from "./quote";
import { TEAM } from "./team";
import { SITE } from "./site";
import { SELF_HOST } from "./self-host";
import { BUILT_OFF } from "./built-off";
import { BEING_BUILT } from "./being-built";
import { NOT_BUILT } from "./not-built";

export interface FeatureSection {
  id: FeatureSectionId;
  heading: string;
  /** COPY §2's line under the heading, or null. */
  note: string | null;
  entries: readonly FeatureEntry[];
}

export const FEATURE_SECTIONS: readonly FeatureSection[] = [
  { id: "size", heading: "Size and check", note: null, entries: SIZE_AND_CHECK },
  { id: "layout", heading: "Lay out and draw", note: null, entries: LAY_OUT_DRAW },
  { id: "quote", heading: "Quote and order", note: null, entries: QUOTE },
  { id: "team", heading: "Work as a team", note: null, entries: TEAM },
  { id: "site", heading: "Run a branded site", note: null, entries: SITE },
  { id: "self-host", heading: "Host it yourself", note: null, entries: SELF_HOST },
  { id: "built-off", heading: "Built, switched off", note: "These work in test. Each is off for the reason given.", entries: BUILT_OFF },
  { id: "being-built", heading: "Being built", note: "No dates. It is done when it is on this page as Live.", entries: BEING_BUILT },
  { id: "not-built", heading: "Not built", note: "If you need one of these, say so. That is how the order gets set.", entries: NOT_BUILT },
];

export const FEATURE_ENTRIES: readonly FeatureEntry[] = FEATURE_SECTIONS.flatMap((section) => section.entries);

/** F07 shipped /features/issues; the tab and the closing link now point at the live route. */
export const ISSUE_LOG_TAB_ENABLED = true;
