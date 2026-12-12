import type { ReactElement, ReactNode } from "react";

/**
 * A captioned image for the marketing routes (first used by /open-source).
 *
 * Server component, with no "use client". The image is a static file under public/, sized by its
 * own width and height so the page does not move while it loads, and wrapped in a link to the
 * full-size file because the text inside a screenshot is too small to read on a phone. `narrow`
 * names a second drawing for screens under 720 px. A plain <img> inside <picture>: next/image
 * would route a static file through an optimiser this deployment does not configure.
 */
export interface MarketingFigureProps {
  /** Path under public/, from the site root. */
  src: string;
  width: number;
  height: number;
  /** What the picture shows, for a reader who cannot see it. */
  alt: string;
  /** Omit when the text beside the picture already explains it. */
  caption?: ReactNode;
  /** A drawing laid out for screens under 720 px; its own size, since the shape differs. */
  narrow?: { src: string; width: number; height: number };
}

const FIGURE_CLASS = "mb-8 mt-6";
const IMAGE_CLASS =
  "h-auto w-full rounded-lg border border-[color:var(--border)]";
const LINK_CLASS =
  "block focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--accent-light)]";
const CAPTION_CLASS =
  "mt-3 max-w-[68ch] text-sm leading-relaxed text-[color:var(--foreground-muted)] [&_strong]:text-foreground";

export function MarketingFigure({
  src,
  width,
  height,
  alt,
  caption,
  narrow,
}: MarketingFigureProps): ReactElement {
  return (
    <figure className={FIGURE_CLASS}>
      <a href={src} className={LINK_CLASS}>
        <picture>
          {narrow ? (
            <source
              media="(max-width: 719px)"
              srcSet={narrow.src}
              width={narrow.width}
              height={narrow.height}
            />
          ) : null}
          <img
            src={src}
            width={width}
            height={height}
            alt={alt}
            loading="lazy"
            decoding="async"
            className={IMAGE_CLASS}
          />
        </picture>
      </a>
      {caption ? <figcaption className={CAPTION_CLASS}>{caption}</figcaption> : null}
    </figure>
  );
}
