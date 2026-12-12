"use client";

import type { ReactElement } from "react";
import { useFeedback } from "@/components/feedback/FeedbackProvider";

/** COPY §4: "Report a fault or ask for a feature" opens the site-wide feedback panel. */
export function ReportLink({ label, className }: { label: string; className?: string }): ReactElement {
  const { open } = useFeedback();
  return (
    <button type="button" onClick={() => open("bug")} className={className}>
      {label}
    </button>
  );
}
