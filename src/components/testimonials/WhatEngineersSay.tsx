/**
 * EBATT-968 (TM_S5) — the home page's "What engineers say" section (PRD C5, C6). Server-rendered
 * from the request's D1; it renders nothing below three approved. Strings are the PRD's.
 */
import type { ReactElement } from "react";
import { TestimonialCard } from "./TestimonialCard";
import { getHomeTestimonials } from "@/lib/testimonials/public";

export default async function WhatEngineersSay(): Promise<ReactElement | null> {
  const testimonials = await getHomeTestimonials();
  if (testimonials.length === 0) return null;
  return (
    <section aria-labelledby="what-engineers-say" className="mb-20">
      <div className="mb-8 text-center">
        <h2 id="what-engineers-say" className="font-display mb-3 text-3xl text-slate-100 md:text-4xl">
          What engineers say
        </h2>
        <p className="text-lg text-slate-300">
          A selection of what people using eBatt.ai have told us.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
        {testimonials.map((testimonial) => (
          <TestimonialCard
            key={testimonial.id}
            body={testimonial.body}
            byline={testimonial.byline}
            featuresTicked={testimonial.featuresTicked}
            featuresProven={testimonial.featuresProven}
          />
        ))}
      </div>
    </section>
  );
}
