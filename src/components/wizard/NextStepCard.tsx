"use client";

/**
 * EBATT-223 Sprint 1: NextStepCard — wizard CTA banner per spec §2.2 + §4.1.
 *
 * Pure presentational. No useProjectContext / module client imports — all
 * inputs flow through props. Dismissal is sessionStorage-scoped per
 * (projectId, fromStage) so the user re-sees the card on a fresh session
 * but not on remounts within the same tab (FR-prop-3, spec §2.2 final paragraph).
 */
import * as React from "react";
import type { NextStepRecommendation } from "@/lib/wizard/recommendations";

export type { NextStepRecommendation };

export interface NextStepCardProps {
  projectId: string;
  fromStage: number;
  recommendedNext: NextStepRecommendation;
  alsoOption?: NextStepRecommendation;
  onDismiss?: () => void;
}

function dismissKey(projectId: string, fromStage: number): string {
  return `ebatt.nextstep.dismissed.${projectId}.${fromStage}`;
}

function readDismissed(projectId: string, fromStage: number): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(dismissKey(projectId, fromStage)) === "1";
  } catch {
    return false;
  }
}

function writeDismissed(projectId: string, fromStage: number): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(dismissKey(projectId, fromStage), "1");
  } catch {
    /* sessionStorage unavailable — silently no-op */
  }
}

function aiHref(projectId: string, intent: string | undefined): string {
  const base = `/ai-assistant?projectId=${encodeURIComponent(projectId)}`;
  return intent ? `${base}&intent=${encodeURIComponent(intent)}` : base;
}

export default function NextStepCard({
  projectId,
  fromStage,
  recommendedNext,
  alsoOption,
  onDismiss,
}: NextStepCardProps): React.ReactElement | null {
  const [dismissed, setDismissed] = React.useState<boolean>(() =>
    readDismissed(projectId, fromStage),
  );

  if (dismissed) return null;

  const handleDismiss = (): void => {
    writeDismissed(projectId, fromStage);
    setDismissed(true);
    onDismiss?.();
  };

  return (
    <div
      data-testid="next-step-card"
      data-from-stage={fromStage}
      role="region"
      aria-label="Next step recommendation"
      className="mt-6 rounded-xl border border-blue-200 bg-blue-50 p-4 shadow-sm"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex-1">
          <p className="text-sm font-semibold text-blue-900">
            Next: {recommendedNext.title}
          </p>
          <p className="mt-1 text-sm text-blue-800/90">{recommendedNext.description}</p>
          {alsoOption ? (
            <p className="mt-1 text-xs text-blue-700">
              or also try{" "}
              <a
                data-testid="next-step-also"
                href={alsoOption.href}
                className="underline underline-offset-2"
              >
                {alsoOption.title}
              </a>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            data-testid="next-step-primary"
            href={recommendedNext.href}
            className="inline-flex items-center justify-center rounded-md bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
          >
            Go to {recommendedNext.title}
          </a>
          <a
            data-testid="next-step-ai"
            href={aiHref(projectId, recommendedNext.intent)}
            className="inline-flex items-center justify-center rounded-md border border-blue-300 bg-white px-3 py-1.5 text-sm font-medium text-blue-700 hover:bg-blue-100"
          >
            Continue with AI
          </a>
          <button
            type="button"
            data-testid="next-step-dismiss"
            onClick={handleDismiss}
            className="text-sm text-blue-700 underline-offset-2 hover:underline"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
