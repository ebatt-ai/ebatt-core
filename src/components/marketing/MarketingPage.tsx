import type { ReactNode } from "react";

/**
 * The page frame the marketing routes share (programme eboss-site-2026-10, EBATT-573).
 *
 * Server component, with no "use client", so the copy it wraps ships as HTML. It renders no
 * <main>: src/app/layout.tsx wraps every page in one. `title` is the page's only <h1> and each
 * MarketingSection is an <h2>, so headings never skip a level. Colours are the variant aliases
 * in src/app/globals.css; nothing here paints a background.
 *
 * P03 to P06 and P09 import from this path. Extend it; never rename or move it.
 */

export interface MarketingPageProps {
  /** Text of the page's single <h1>. */
  title: string;
  /** Short-form line under the <h1> (plan appendix §2.3). */
  lede?: ReactNode;
  children: ReactNode;
}

export function MarketingPage({ title, lede, children }: MarketingPageProps) {
  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="mb-12">
        <h1 className="mb-4 font-display text-3xl text-foreground sm:text-4xl">{title}</h1>
        {lede ? (
          <p className="text-lg leading-relaxed text-[color:var(--foreground-muted)]">{lede}</p>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export interface MarketingSectionProps {
  /** Unique on the page. The <h2> carries it, and the <section> is labelled by it. */
  id: string;
  /** Text of the section's <h2>. */
  heading: string;
  children: ReactNode;
}

export function MarketingSection({ id, heading, children }: MarketingSectionProps) {
  return (
    <section aria-labelledby={id} className="mb-12">
      <h2 id={id} className="mb-4 font-display text-2xl text-foreground">
        {heading}
      </h2>
      {children}
    </section>
  );
}
