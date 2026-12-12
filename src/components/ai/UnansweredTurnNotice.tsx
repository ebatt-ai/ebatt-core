"use client";

/**
 * EBATT-789 (PRD A3): marks a rehydrated conversation that ends on the user's turn with no stored
 * reply (a tab closed mid-reply) and offers Retry. The caller decides `show`
 * (isUnansweredRehydratedTail): nothing renders while a turn is in flight, after an error, or for a
 * live turn the user stopped.
 */
// Type-only: ui-flag.ts imports next/headers, which must not reach the client bundle.
import type { UiFlag } from "@/lib/flags/ui-flag";
import { UNANSWERED_TURN_TEXT } from "@/lib/ai/unanswered-turn";

interface UnansweredTurnNoticeProps {
  show: boolean;
  onRetry: () => void;
  ui?: UiFlag;
}

const COSMIC_BOX = "mb-4 flex items-center gap-3 rounded-sm border border-rim-hair p-3 text-sm text-ink-2";
const LEGACY_BOX = "mb-4 flex items-center gap-3 rounded-lg border border-slate-600 bg-slate-800/60 p-3 text-sm text-slate-300";
const COSMIC_BUTTON = "min-h-[44px] text-rim underline hover:text-rim-deep";
const LEGACY_BUTTON = "min-h-[44px] text-cyan-400 underline hover:text-cyan-300";

/** The "no reply was saved" line with a Retry button, or nothing when `show` is false. */
export default function UnansweredTurnNotice({ show, onRetry, ui = "legacy" }: UnansweredTurnNoticeProps): React.ReactElement | null {
  if (!show) return null;
  const cosmic = ui === "cosmic";
  return (
    <div role="status" data-testid="unanswered-turn" className={cosmic ? COSMIC_BOX : LEGACY_BOX}>
      <span>{UNANSWERED_TURN_TEXT}</span>
      <button type="button" onClick={onRetry} className={cosmic ? COSMIC_BUTTON : LEGACY_BUTTON}>Retry</button>
    </div>
  );
}
