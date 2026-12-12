"use client";
/**
 * The launch gate's write controls (EBATT-728 Sprint 6, spec §3 step 4, §4.5, amendments A6, A12,
 * A13). Unconfirmed: one tick box per checklist item, the versions a confirmation cites, and Confirm,
 * enabled only when every box is ticked and the viewer holds super_admin. Confirmed: Revoke, which
 * needs a reason. Confirm sends gateConfirmBody of the view the operator was shown. A 2xx hands the
 * response's view up; a 409 means the shown view is stale, so the server's message shows and a re-read
 * view is handed up. The draft banners warn but never disable Confirm (A6). The server refuses either
 * write without super_admin, whatever canWriteGate says. All copy is draft (A12).
 */
import { useState } from "react";
import type { InterviewGateItemId } from "@/lib/interviews/content/gate-checklists";
import {
  confirmGateRequest, gateConfirmBody, gateRequest, revokeGateRequest, sendOperatorRequest,
  type GateView, type OperatorRequest,
} from "@/lib/interviews/operator-api";
import {
  buttonClassName, choiceClassName, choiceControlClassName, fieldClassName, toneTextClassName,
} from "@/components/ui/control-classes";

/** §4.5 disabled-control reasons (PROVISIONAL wording, A12). */
export const TICK_EVERY_ITEM = "Tick every item to confirm.";
export const GATE_WRITE_ROLE_REASON = "Confirming or revoking a launch gate needs the super_admin role.";
export const REVOKE_REASON_REQUIRED = "Give a reason to revoke.";
/** The revoke route's REASON_MAX (gate/route.ts:27). */
const REVOKE_REASON_MAX = 500;
/** A gate-route 409 always means the shown view is stale (gate/route.ts:93-98, :134-137, :154-157). */
const HTTP_CONFLICT = 409;

/** The ticked set with one item turned on or off; a new Set, so React sees the change. */
function toggled(
  ticked: ReadonlySet<InterviewGateItemId>,
  id: InterviewGateItemId,
  on: boolean,
): Set<InterviewGateItemId> {
  const next = new Set(ticked);
  if (on) next.add(id);
  else next.delete(id);
  return next;
}

interface ConfirmControlProps {
  view: GateView;
  canWriteGate: boolean;
  busy: boolean;
  onConfirm: (ticked: ReadonlySet<InterviewGateItemId>) => void;
}

/** §4.5: one box per item; Confirm needs every box and the role. The ticks reset on remount. */
function ConfirmControl({ view, canWriteGate, busy, onConfirm }: ConfirmControlProps): React.ReactElement {
  const [ticked, setTicked] = useState<ReadonlySet<InterviewGateItemId>>(new Set());
  const allTicked = view.checklist.items.every((item) => ticked.has(item.id));
  return (
    <fieldset className="space-y-1 rounded-sm border border-rim-hair bg-surface p-3 text-sm">
      <legend className="font-semibold text-ink-bright">Confirm the launch gate</legend>
      {view.checklist.items.map((item) => (
        <div key={item.id}>
          <label className={choiceClassName()}>
            <input
              type="checkbox"
              className={choiceControlClassName()}
              checked={ticked.has(item.id)}
              disabled={busy}
              onChange={(event) => setTicked((current) => toggled(current, item.id, event.target.checked))}
            />
            {` ${item.id} is met`}
          </label>
        </div>
      ))}
      <p className="text-ink-2">{`A confirmation cites checklist ${view.checklist.version} and consent text ${view.consentText.version}.`}</p>
      <button type="button" className={buttonClassName({ disabled: busy || !allTicked || !canWriteGate })} disabled={busy || !allTicked || !canWriteGate} onClick={() => onConfirm(ticked)}>
        Confirm gate
      </button>
      {allTicked ? null : <p className={toneTextClassName("muted")}>{TICK_EVERY_ITEM}</p>}
    </fieldset>
  );
}

interface RevokeControlProps {
  canWriteGate: boolean;
  busy: boolean;
  onRevoke: (reason: string) => void;
}

/** §4.5: Revoke needs a non-blank reason; the route trims and stores it (gate/route.ts:37). */
function RevokeControl({ canWriteGate, busy, onRevoke }: RevokeControlProps): React.ReactElement {
  const [reason, setReason] = useState("");
  const blank = reason.trim() === "";
  return (
    <div className="space-y-1 text-sm">
      <label className="text-ink-2">
        Reason for revoking{" "}
        <input
          type="text"
          className={fieldClassName()}
          value={reason}
          maxLength={REVOKE_REASON_MAX}
          disabled={busy}
          onChange={(event) => setReason(event.target.value)}
        />
      </label>{" "}
      <button type="button" className={buttonClassName({ variant: "danger", size: "sm", disabled: busy || blank || !canWriteGate })} disabled={busy || blank || !canWriteGate} onClick={() => onRevoke(reason.trim())}>
        Revoke gate
      </button>
      {blank ? <p className={toneTextClassName("muted")}>{REVOKE_REASON_REQUIRED}</p> : null}
    </div>
  );
}

export interface GateActionsProps {
  cohortId: string;
  view: GateView;
  canWriteGate: boolean;
  onView: (view: GateView) => void;
}

export default function GateActions({ cohortId, view, canWriteGate, onView }: GateActionsProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Spec S4 key function: a 2xx hands up the response's view; after a 409, a re-read view. */
  async function write(request: OperatorRequest): Promise<void> {
    setBusy(true);
    setError(null);
    const call = await sendOperatorRequest<GateView>(request);
    if (call.ok) onView(call.result);
    else setError(call.message);
    if (!call.ok && call.status === HTTP_CONFLICT) {
      const fresh = await sendOperatorRequest<GateView>(gateRequest(cohortId));
      if (fresh.ok) onView(fresh.result);
    }
    setBusy(false);
  }

  return (
    <div className="space-y-2">
      {canWriteGate ? null : <p className={`text-sm ${toneTextClassName("warn")}`}>{GATE_WRITE_ROLE_REASON}</p>}
      {view.gate.confirmed ? (
        <RevokeControl
          canWriteGate={canWriteGate}
          busy={busy}
          onRevoke={(reason) => void write(revokeGateRequest(cohortId, reason))}
        />
      ) : (
        <ConfirmControl
          key={`${view.checklist.version} ${view.consentText.version}`}
          view={view}
          canWriteGate={canWriteGate}
          busy={busy}
          onConfirm={(ticked) => void write(confirmGateRequest(cohortId, gateConfirmBody(view, ticked)))}
        />
      )}
      {error === null ? null : <p role="alert" className={`text-sm ${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>{error}</p>}
    </div>
  );
}
