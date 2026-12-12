"use client";

import type { ReactElement } from "react";
import Link from "next/link";
import { useFeedback } from "@/components/feedback/FeedbackProvider";
import type { ResolvedFeature } from "@/lib/marketing/features/types";

const LINK = "font-semibold text-[color:var(--accent-light)] underline underline-offset-2";

export function FeatureActions({ feature }: { feature: ResolvedFeature }): ReactElement | null {
  const { open } = useFeedback();
  const { action, accessLabel } = feature;
  if (action === null) return null;
  if (action.kind === "try") {
    return (
      <span className="inline-flex flex-col items-start gap-1">
        <Link href={action.href} className={LINK}>Try it</Link>
        {accessLabel ? (
          <span className="text-xs text-[color:var(--foreground-muted)]">{accessLabel}</span>
        ) : null}
      </span>
    );
  }
  if (action.kind === "demo") {
    return <Link href={action.href} className={LINK}>Ask for a demo</Link>;
  }
  return (
    <button type="button" onClick={() => open("suggestion", `Build: ${feature.entry.name}`)} className={LINK}>
      Ask for it
    </button>
  );
}
