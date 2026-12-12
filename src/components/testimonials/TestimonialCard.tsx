/**
 * EBATT-961 (TM_S1) — the testimonial card (PRD T1 and "Source texts"). It renders the words,
 * the chosen byline and the "Happy with:" line of features that are BOTH ticked and proven;
 * no date and no star, per the selection rules. Shared by the panel preview (T3) and the home
 * section (T5); no hooks and no data access, so it renders in either tree.
 */
import type { ReactElement } from "react";
import { TESTIMONIAL_FEATURES } from "@/lib/testimonials/features";

export interface TestimonialCardProps {
  body: string;
  byline: string;
  featuresTicked: readonly string[];
  featuresProven: readonly string[];
}

export function TestimonialCard({
  body,
  byline,
  featuresTicked,
  featuresProven,
}: TestimonialCardProps): ReactElement {
  const shown = TESTIMONIAL_FEATURES.filter(
    (feature) => featuresTicked.includes(feature.id) && featuresProven.includes(feature.id),
  );
  return (
    <figure className="rounded-lg border border-slate-200 bg-white p-5">
      <blockquote className="text-slate-800">
        <p>{body}</p>
      </blockquote>
      <figcaption className="mt-3 text-sm font-medium text-slate-600">{byline}</figcaption>
      {shown.length > 0 && (
        <p className="mt-2 text-sm text-slate-500">
          Happy with: {shown.map((feature) => feature.label).join(" · ")}
        </p>
      )}
    </figure>
  );
}
