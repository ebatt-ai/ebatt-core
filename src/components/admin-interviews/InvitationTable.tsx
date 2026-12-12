"use client";
/**
 * The interview console's invitation table (EBATT-728 Sprint 8, spec §3 step 5, §4.5, D5, amendments
 * A7, A12, A13). Each row's status word is invitationStatusLabel of the stored status, and Send and
 * Revoke show the response's stored row, never the click. Send is disabled with the reason while the
 * gate is unconfirmed or the cohort closed (the server refuses regardless); a 409 gate_unconfirmed asks
 * the detail to re-read its gate (A7). A stored add re-reads the rows. All copy is draft (A12).
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { InterviewGateState } from "@/lib/interviews/gate-rules";
import type { InterviewCohort, InterviewInvitation } from "@/lib/interviews/types";
import {
  GATE_REASON_TEXT, invitationStatusLabel, invitationsRequest, revokeInvitationRequest,
  sendInvitationRequest, sendOperatorRequest,
  type InvitationListResult, type InvitationResult, type InvitationSendResult, type OperatorRequest,
} from "@/lib/interviews/operator-api";
import { isRegistrationCohortKind, type InterviewInvitationStatus } from "@/lib/interviews/vocab";
import { buttonClassName, toneTextClassName } from "@/components/ui/control-classes";
import InvitationAddForm, { REGISTRATION_NO_INVITATIONS } from "./InvitationAddForm";

/** A7: Send shows for these stored statuses with an address (the claim, invitation-send.ts:79-89). */
const SENDABLE: readonly InterviewInvitationStatus[] = ["draft", "send_failed", "sending"];
/** A7: exactly the revocable statuses (invitation-queries.ts:81). */
const REVOCABLE: readonly InterviewInvitationStatus[] = ["draft", "sending", "send_failed", "sent"];
/** A7 and §4.5 (PROVISIONAL wording, A12). */
export const CONTACT_ERASED = "contact erased";
export const NOT_SENT_NOTE = "Not sent: the email service did not accept it, or none is configured.";
export const COHORT_CLOSED_REASON = "This cohort is closed.";

/** §4.5: why Send is disabled, or null when it is enabled. */
export function sendBlockedReason(cohort: InterviewCohort, gate: InterviewGateState): string | null {
  if (cohort.status !== "open") return COHORT_CLOSED_REASON;
  if (gate.confirmed || gate.reason === null) return null;
  return `${GATE_REASON_TEXT[gate.reason]} Nothing can be sent.`;
}

interface InvitationRead {
  rows: InterviewInvitation[] | null;
  error: string | null;
  reload: () => Promise<void>;
  replace: (row: InterviewInvitation) => void;
}

/** The cohort's invitations; a later read supersedes an earlier one's answer. */
function useInvitationList(cohortId: string): InvitationRead {
  const [rows, setRows] = useState<InterviewInvitation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const requestSeq = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const request = ++requestSeq.current;
    const call = await sendOperatorRequest<InvitationListResult>(invitationsRequest(cohortId));
    if (request !== requestSeq.current) return;
    setError(call.ok ? null : call.message);
    if (call.ok) setRows(call.result.invitations);
  }, [cohortId]);

  useEffect(() => {
    void reload();
    return () => {
      requestSeq.current += 1;
    };
  }, [reload]);

  function replace(row: InterviewInvitation): void {
    setRows((current) => current?.map((existing) => (existing.id === row.id ? row : existing)) ?? null);
  }
  return { rows, error, reload, replace };
}

interface RowWrites {
  busy: boolean;
  refusal: string | null;
  notSentId: string | null;
  send: (id: string) => Promise<void>;
  revoke: (id: string) => Promise<InvitationResult | null>;
}

/** Send and Revoke: a 2xx shows the response's stored row; a refusal shows the server's message. */
function useRowWrites(replace: (row: InterviewInvitation) => void, onGateRefused: () => void): RowWrites {
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [notSentId, setNotSentId] = useState<string | null>(null);

  async function write<T extends InvitationResult>(request: OperatorRequest): Promise<T | null> {
    setBusy(true);
    setRefusal(null);
    const call = await sendOperatorRequest<T>(request);
    setBusy(false);
    if (!call.ok) {
      setRefusal(call.message);
      if (call.code === "gate_unconfirmed") onGateRefused();
      return null;
    }
    replace(call.result.invitation);
    return call.result;
  }

  async function send(id: string): Promise<void> {
    const result = await write<InvitationSendResult>(sendInvitationRequest(id));
    if (result !== null) setNotSentId(result.emailSent ? null : id);
  }
  return { busy, refusal, notSentId, send, revoke: (id) => write<InvitationResult>(revokeInvitationRequest(id)) };
}

export interface InvitationTableProps {
  cohort: InterviewCohort;
  gate: InterviewGateState;
  onGateRefused: () => void;
}

/** The rows, their writes and the add form, for an invited cohort. */
function InvitationRows({ cohort, gate, onGateRefused }: InvitationTableProps): React.ReactElement {
  const { rows, error, reload, replace } = useInvitationList(cohort.id);
  const { busy, refusal, notSentId, send, revoke } = useRowWrites(replace, onGateRefused);
  const blocked = sendBlockedReason(cohort, gate);
  const alertText = refusal ?? error;
  return (
    <section aria-labelledby="interview-console-invitations" className="space-y-2 text-sm text-ink">
      <h3 id="interview-console-invitations" className="font-semibold text-ink-bright">Invitations</h3>
      {blocked === null ? null : <p className={toneTextClassName("muted")}>{blocked}</p>}
      {rows === null && error === null ? <p className={toneTextClassName("muted")}>Reading invitations…</p> : null}
      {rows !== null && rows.length === 0 ? <p className={toneTextClassName("muted")}>No invitations yet.</p> : null}
      {rows === null || rows.length === 0 ? null : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                <th className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Email</th>
                <th className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Name</th>
                <th className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Organisation</th>
                <th className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Role</th>
                <th className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Status</th>
                <th className="border-b border-rim-hair py-2 pr-3 text-left font-medium text-ink-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-rim-hair">
                  <td className="py-2 pr-3 text-ink">{row.email ?? CONTACT_ERASED}</td>
                  <td className="py-2 pr-3 text-ink">{row.personName ?? ""}</td>
                  <td className="py-2 pr-3 text-ink">{row.organisationName ?? ""}</td>
                  <td className="py-2 pr-3 text-ink">{row.channelRole}</td>
                  <td className="py-2 pr-3 text-ink">
                    {invitationStatusLabel(row.status)}
                    {row.id === notSentId ? <p className={toneTextClassName("warn")}>{NOT_SENT_NOTE}</p> : null}
                  </td>
                  <td className="py-2 pr-3 text-ink">
                    {SENDABLE.includes(row.status) && row.email !== null ? (
                      <button
                        type="button"
                        className={buttonClassName({ variant: "secondary", size: "sm", disabled: busy || blocked !== null })}
                        disabled={busy || blocked !== null}
                        onClick={() => void send(row.id)}
                      >
                        Send
                      </button>
                    ) : null}{" "}
                    {REVOCABLE.includes(row.status) ? (
                      <button
                        type="button"
                        className={buttonClassName({ variant: "danger", size: "sm", disabled: busy })}
                        disabled={busy}
                        onClick={() => void revoke(row.id)}
                      >
                        Revoke
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {alertText === null ? null : (
        <p role="alert" className={`${toneTextClassName("error")} rounded-sm bg-surface px-2 py-1`}>{alertText}</p>
      )}
      <InvitationAddForm cohort={cohort} onAdded={() => void reload()} />
    </section>
  );
}

export default function InvitationTable({ cohort, gate, onGateRefused }: InvitationTableProps): React.ReactElement {
  if (isRegistrationCohortKind(cohort.kind)) {
    return <p className={`text-sm ${toneTextClassName("muted")}`}>{REGISTRATION_NO_INVITATIONS}</p>;
  }
  return <InvitationRows key={cohort.id} cohort={cohort} gate={gate} onGateRefused={onGateRefused} />;
}
