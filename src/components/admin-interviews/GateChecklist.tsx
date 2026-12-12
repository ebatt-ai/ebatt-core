"use client";
/**
 * The interview console's launch-gate panel (EBATT-728 Sprints 5 and 6, spec §3 step 4, §4.3,
 * amendments A6, A12, A13). Reads the cohort's gate view through gateRequest and shows the guide's
 * checklist items with their precondition and reason, both draft banners in every gate state (A6),
 * the G-2 note while the consent text is a draft, and the stored confirmation and revocation record.
 * It shows only a view a 2xx returned. The derived state and its reason sentence stay in the detail's
 * gate line, so the screen never shows that sentence twice. All copy is draft (A12).
 * From Sprint 6 it mounts GateActions below the record: a stored write shows the response's view and
 * hands its gate to the detail, and so does the re-read GateActions sends after a stale-view 409.
 * From Sprint 7 the record names the viewer or another operator beside the stored user id (A10).
 */
import { useEffect, useState } from "react";
import type { InterviewGateItemId } from "@/lib/interviews/content/gate-checklists";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import type { InterviewGateConfirmation } from "@/lib/interviews/types";
import { gateRequest, sendOperatorRequest, type GateView } from "@/lib/interviews/operator-api";
import { localDateTimeText } from "@/lib/interviews/local-time";
import GateActions from "./GateActions";
import { toneTextClassName } from "@/components/ui/control-classes";

/** A6 draft wording (PROVISIONAL, A12). */
export const CHECKLIST_DRAFT_BANNER = "This checklist's wording is a draft awaiting the owner's approval.";
export const CONSENT_DRAFT_ITEM_NOTE = "The consent text in the code is still marked draft.";
export function consentDraftBanner(version: string): string {
  return `Consent text ${version} is a draft until legal review.`;
}
/** A6: the item whose subject is the consent wording's legal review (gate-checklists.ts G-2). */
const CONSENT_ITEM_ID: InterviewGateItemId = "G-2";

/** A6: both banners in every gate state, including after a confirmation. */
function DraftBanners({ view }: { view: GateView }): React.ReactElement {
  return (
    <div className={`text-sm ${toneTextClassName("warn")}`}>
      {view.checklist.contentStatus === "draft" ? <p>{CHECKLIST_DRAFT_BANNER}</p> : null}
      {view.consentText.legalStatus === "draft" ? <p>{consentDraftBanner(view.consentText.version)}</p> : null}
    </div>
  );
}

/** One entry per item in checklist order: id, precondition, reason, and the G-2 note (A6). */
function ItemList({ view }: { view: GateView }): React.ReactElement {
  const consentDraft = view.consentText.legalStatus === "draft";
  return (
    <ul className="space-y-2 text-sm">
      {view.checklist.items.map((item) => (
        <li key={item.id}>
          <p>{`${item.id}: ${item.precondition}`}</p>
          <p className={toneTextClassName("muted")}>{item.reason}</p>
          {consentDraft && item.id === CONSENT_ITEM_ID ? (
            <p className={toneTextClassName("warn")}>{CONSENT_DRAFT_ITEM_NOTE}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** A10 (PROVISIONAL wording, A12): the viewer or another operator, with the stored user id (D4). */
export function actorText(userId: string, viewerUserId: string): string {
  return userId === viewerUserId ? `you (user id ${userId})` : `another operator (user id ${userId})`;
}

function confirmationText(
  row: InterviewGateConfirmation,
  confirmed: boolean,
  viewerUserId: string,
): React.ReactElement {
  const lead = confirmed ? "Confirmed by" : "Last confirmed by";
  return (
    <p>
      {`${lead} ${actorText(row.confirmedBy, viewerUserId)} at `}
      <time dateTime={row.confirmedAt}>{localDateTimeText(row.confirmedAt)}</time>
      {`, against checklist ${row.checklistVersion} and consent text ${row.consentTextVersion}.`}
    </p>
  );
}

interface ConfirmationRecordProps {
  view: GateView;
  viewerUserId: string;
}

/** The current confirmation; while unconfirmed, the newest row and its revocation (gate-rules.ts:26). */
function ConfirmationRecord({ view, viewerUserId }: ConfirmationRecordProps): React.ReactElement | null {
  const row = view.gate.confirmation;
  if (row === null) return null;
  return (
    <div className="text-sm text-ink">
      {confirmationText(row, view.gate.confirmed, viewerUserId)}
      {row.revokedAt === null || row.revokedBy === null ? null : (
        <p>
          {`Revoked by ${actorText(row.revokedBy, viewerUserId)} at `}
          <time dateTime={row.revokedAt}>{localDateTimeText(row.revokedAt)}</time>
          {`. Reason: ${row.revokeReason ?? ""}`}
        </p>
      )}
    </div>
  );
}

export interface GateChecklistProps {
  cohortId: string;
  canWriteGate: boolean;
  viewerUserId: string;
  onGateChanged: (gate: InterviewGateState) => void;
}

export default function GateChecklist({
  cohortId, canWriteGate, viewerUserId, onGateChanged,
}: GateChecklistProps): React.ReactElement {
  const [view, setView] = useState<GateView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    void sendOperatorRequest<GateView>(gateRequest(cohortId)).then((call) => {
      if (!current) return;
      if (call.ok) setView(call.result);
      else setError(call.message);
    });
    return () => {
      current = false;
    };
  }, [cohortId]);

  /** A view a 2xx returned after a write or a re-read; the detail's gate line follows its gate. */
  function show(next: GateView): void {
    setView(next);
    onGateChanged(next.gate);
  }

  if (error !== null) return <p role="alert" className={`text-sm ${toneTextClassName("error")}`}>{error}</p>;
  if (view === null) return <p className={`text-sm ${toneTextClassName("muted")}`}>Reading the launch gate…</p>;
  return (
    <section aria-labelledby="interview-console-gate" className="space-y-2 rounded-sm border border-rim-hair bg-surface-raised p-4">
      <h3 id="interview-console-gate" className="font-semibold text-ink-bright">Launch gate checklist</h3>
      <DraftBanners view={view} />
      <ItemList view={view} />
      <ConfirmationRecord view={view} viewerUserId={viewerUserId} />
      <GateActions cohortId={cohortId} view={view} canWriteGate={canWriteGate} onView={show} />
    </section>
  );
}
