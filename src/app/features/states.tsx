import type { ReactElement } from "react";
import { FEATURE_STATE_LABELS, FEATURE_STATES, type FeatureState } from "@/lib/marketing/features/types";

/** COPY §2's one-line meanings (docs/features-page/COPY.md:24-32), in FEATURE_STATES order. */
export const FEATURE_STATE_MEANINGS: Record<FeatureState, string> = {
  live: "Running on ebatt.ai now.",
  role: "Running, for a supplier or an administrator.",
  request: "Built. Turned on for one branded site at a time.",
  off: "Built. Switched off on every site.",
  building: "Work has started. No date.",
  "not-built": "Not started.",
};

/**
 * Tag glyph, border style and fill: docs/features-page/frames/Main.dc.html:79-84; operator amendment 2.
 * The theme colours are raw `var(--x)` values without an `<alpha-value>` placeholder, so Tailwind
 * emits no CSS for `bg-ok/15`-style opacity modifiers; the fill is a `color-mix` instead (plan
 * Fallback 5). `background` null means an unfilled (outline-only) tag.
 */
export const FEATURE_STATE_TAGS: Record<
  FeatureState,
  { glyph: string; className: string; background: string | null }
> = {
  live: {
    glyph: "●",
    className: "border-solid border-ok",
    background: "color-mix(in srgb, var(--ok) 15%, transparent)",
  },
  role: {
    glyph: "◆",
    className: "border-solid border-rim",
    background: "color-mix(in srgb, var(--rim) 10%, transparent)",
  },
  request: { glyph: "◇", className: "border-solid border-rim", background: null },
  off: {
    glyph: "■",
    className: "border-dashed border-warn",
    background: "color-mix(in srgb, var(--warn) 10%, transparent)",
  },
  building: {
    glyph: "◐",
    className: "border-dotted border-warm",
    background: "color-mix(in srgb, var(--warm) 10%, transparent)",
  },
  "not-built": { glyph: "○", className: "border-solid border-idle", background: null },
};

const TAG = "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold text-foreground";

export function FeatureStateTag({ state }: { state: FeatureState }): ReactElement {
  const tag = FEATURE_STATE_TAGS[state];
  return (
    <span
      data-state={state}
      className={`${TAG} ${tag.className}`}
      style={tag.background ? { backgroundColor: tag.background } : undefined}
    >
      <span aria-hidden="true">{tag.glyph}</span>
      <span>{FEATURE_STATE_LABELS[state]}</span>
    </span>
  );
}

/** The six-line legend, in COPY §2 order. The heading is the frame's (Main.dc.html:32). */
export function StateLegend(): ReactElement {
  return (
    <section aria-labelledby="legend" className="mb-10 rounded-sm border border-rim-hair bg-surface px-5 py-4">
      <h2 id="legend" className="mb-3 font-display text-lg text-foreground">What the states mean</h2>
      <dl className="m-0 grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {FEATURE_STATES.map((state) => (
          <div key={state} className="flex items-baseline gap-2">
            <dt className="m-0"><FeatureStateTag state={state} /></dt>
            <dd className="m-0 text-sm text-[color:var(--foreground-muted)]">{FEATURE_STATE_MEANINGS[state]}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
