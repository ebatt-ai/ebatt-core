import React, { ReactNode } from "react";
import Link from "next/link";
import { Plate } from "@/components/ui/Plate";
import { Kicker } from "@/components/ui/Kicker";

interface EmptyStateProps {
  headline: string;
  kicker?: string;
  description?: string;
  cta?: { label: string; href: string };
  glyph?: ReactNode;
  className?: string;
}

export function EmptyState({
  headline,
  kicker,
  description,
  cta,
  glyph,
  className = "",
}: EmptyStateProps) {
  return (
    <Plate
      level={1}
      className={[
        "border-dashed border-rim-hair text-center py-12",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {glyph}
      {kicker ? <Kicker>{kicker}</Kicker> : null}
      <h3 className="font-display text-lg text-ink-bright mt-2">{headline}</h3>
      {description ? (
        <p className="text-ink-2 mt-1">{description}</p>
      ) : null}
      {cta ? (
        <Link
          href={cta.href}
          className="inline-flex items-center justify-center rounded-sm font-sans transition-colors min-h-[44px] bg-rim text-ink-bright hover:bg-rim-deep focus-visible:bg-rim-deep px-4 py-2 text-base cursor-pointer focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 mt-4"
        >
          {cta.label}
        </Link>
      ) : null}
    </Plate>
  );
}
