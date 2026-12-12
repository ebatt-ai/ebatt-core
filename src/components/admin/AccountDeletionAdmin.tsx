"use client";

import React, { useCallback, useEffect, useState } from "react";
// Type-only: erased at build, so no server module enters the client graph.
import type { ExecuteResult } from "@/lib/account-deletion/execute";
import type { DeletionLogView, DeletionPreview } from "@/lib/account-deletion/types";
import AccountDeletionCounts from "./AccountDeletionCounts";
import AccountDeletionExecute from "./AccountDeletionExecute";
import AccountDeletionFiles from "./AccountDeletionFiles";
import AccountDeletionLog from "./AccountDeletionLog";

const PREVIEW_ENDPOINT = "/api/v1/admin/account-deletions/preview";
const LOG_ENDPOINT = "/api/v1/admin/account-deletions";
const INPUT_CLASSES = "px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100";
const MUTED = "text-sm text-slate-400";
const HEADING = "text-sm font-semibold text-slate-200";

const executeEndpoint = (id: string): string =>
  `/api/v1/admin/account-deletions/${encodeURIComponent(id)}/execute`;
const sweepEndpoint = (id: string): string =>
  `/api/v1/admin/account-deletions/${encodeURIComponent(id)}/sweep`;

interface ApiEnvelope<T> {
  result?: T;
  error?: { type?: string; message?: string; details?: { reason?: string } };
}
interface SweepResult { status: "d1_done" | "complete"; r2Deleted: number; r2Pending: number }
interface LogResult { deletions?: DeletionLogView[] }

async function postJson<T>(
  path: string,
  body: unknown,
): Promise<{ ok: boolean; status: number; envelope: ApiEnvelope<T> | null }> {
  const res = await fetch(path, {
    method: "POST",
    credentials: "include",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    ok: res.ok,
    status: res.status,
    envelope: (await res.json().catch(() => null)) as ApiEnvelope<T> | null,
  };
}

const normalise = (value: string): string => value.trim().toLowerCase();

/** Operator console for account deletion: preview, execute, bounded sweep and the log. */
export default function AccountDeletionAdmin(): React.ReactElement {
  const [email, setEmail] = useState("");
  const [subjectKind, setSubjectKind] = useState<"user" | "manufacturer_user">("user");
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [typedEmail, setTypedEmail] = useState("");
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const [override, setOverride] = useState({ openOrder: false, unspentCredits: false });
  const [executeResult, setExecuteResult] = useState<ExecuteResult | null>(null);
  const [deletions, setDeletions] = useState<DeletionLogView[]>([]);
  const [logLoading, setLogLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [sweeping, setSweeping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLog = useCallback(async (): Promise<void> => {
    setLogLoading(true);
    try {
      const res = await fetch(LOG_ENDPOINT, { credentials: "include", cache: "no-store" });
      const body = (await res.json().catch(() => null)) as ApiEnvelope<LogResult> | null;
      if (!res.ok) {
        setError(body?.error?.message ?? `Error ${res.status}`);
        return;
      }
      const rows = body?.result?.deletions;
      setDeletions(Array.isArray(rows) ? rows : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Log fetch failed");
    } finally {
      setLogLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLog();
  }, [loadLog]);

  const previewAccount = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    setPreview(null);
    setChecked({});
    setExecuteResult(null);
    setTypedEmail("");
    setOverride({ openOrder: false, unspentCredits: false });
    try {
      const res = await postJson<DeletionPreview>(PREVIEW_ENDPOINT, { email, subjectKind });
      if (!res.ok || !res.envelope?.result) {
        setError(res.envelope?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setPreview(res.envelope.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Preview failed");
    } finally {
      setLoading(false);
    }
  }, [email, subjectKind]);

  const executeDeletion = useCallback(async (): Promise<void> => {
    if (!preview?.token) return;
    setExecuting(true);
    setError(null);
    try {
      const res = await postJson<ExecuteResult>(executeEndpoint(preview.deletionId), {
        token: preview.token,
        emailTyped: typedEmail,
        override,
      });
      if (!res.ok || !res.envelope?.result) {
        setError(res.envelope?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setExecuteResult(res.envelope.result);
      await loadLog();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Execute failed");
    } finally {
      setExecuting(false);
    }
  }, [preview, typedEmail, override, loadLog]);

  const sweepR2 = useCallback(async (): Promise<void> => {
    if (preview === null || executeResult === null) return;
    setSweeping(true);
    setError(null);
    try {
      const res = await postJson<SweepResult>(sweepEndpoint(preview.deletionId), {});
      const result = res.envelope?.result;
      if (!res.ok || !result) {
        setError(res.envelope?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setExecuteResult((prev) =>
        prev === null ? prev : { ...prev, status: result.status, r2Pending: result.r2Pending },
      );
      await loadLog();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sweep failed");
    } finally {
      setSweeping(false);
    }
  }, [preview, executeResult, loadLog]);

  const resetConfirmation = (): void => {
    setTypedEmail("");
    setOverride({ openOrder: false, unspentCredits: false });
    setExecuteResult(null);
  };

  const onEmailChange = (value: string): void => {
    setEmail(value);
    setPreview(null);
    setChecked({});
    resetConfirmation();
  };

  const onSubjectKindChange = (value: "user" | "manufacturer_user"): void => {
    setSubjectKind(value);
    onEmailChange(email); // clears the preview, the ticks and the confirmation
  };

  const toggle = (key: string): void => {
    setChecked((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const canExecute =
    preview !== null && preview.token !== null && !executing &&
    normalise(typedEmail) === normalise(email);

  const refusals = preview?.refusals ?? [];
  const showOpenOrderOverride = refusals.some(
    (refusal) => refusal.code === "open_paid_order" && refusal.overridable,
  );
  const showUnspentCreditsOverride = refusals.some(
    (refusal) => refusal.code === "unspent_credits" && refusal.overridable,
  );

  return (
    <div className="space-y-4" data-testid="account-deletion-panel">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-slate-400">
          Account email
          <input
            type="email"
            aria-label="Account email"
            value={email}
            onChange={(event) => onEmailChange(event.target.value)}
            className={`block mt-1 ${INPUT_CLASSES}`}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-400">
          <input type="checkbox" aria-label="Vendor portal account"
            checked={subjectKind === "manufacturer_user"}
            onChange={(event) => onSubjectKindChange(event.target.checked ? "manufacturer_user" : "user")} />
          Vendor portal account
        </label>
        <button
          type="button"
          disabled={loading || email.trim() === ""}
          onClick={() => void previewAccount()}
          className="px-3 min-h-[44px] rounded bg-cyan-600 text-white text-sm disabled:opacity-50"
        >
          Preview
        </button>
      </div>
      {error !== null ? (
        <div
          role="alert"
          className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm"
        >
          {error}
        </div>
      ) : null}
      {preview !== null ? (
        <>
          <div data-testid="deletion-account" className="text-sm text-slate-300">
            Role: {preview.account.role} · Status: {preview.account.status}
            {preview.account.createdAt !== null ? ` · Created: ${preview.account.createdAt}` : null}
          </div>
          <div className="text-sm text-slate-300">
            Deletion id: <span data-testid="deletion-id">{preview.deletionId}</span>
          </div>
          <AccountDeletionCounts counts={preview.counts} tables={preview.tables} />
          <AccountDeletionFiles r2={preview.r2} />
          {preview.token === null ? (
            <p className="text-sm text-amber-300">
              This account cannot be deleted; resolve the refusals and preview again.
            </p>
          ) : null}
          <h3 className={HEADING}>Refusals</h3>
          {preview.refusals.length === 0 ? (
            <p className={MUTED}>None</p>
          ) : (
            <ul className="list-disc ml-5 text-sm text-slate-300">
              {preview.refusals.map((refusal) => (
                <li key={refusal.code}>
                  {refusal.code}: {refusal.detail}
                  {refusal.overridable ? " (overridable)" : null}
                </li>
              ))}
            </ul>
          )}
          <h3 className={HEADING}>External systems</h3>
          <p className={MUTED}>
            Ticks are a reminder only; they are not saved and do not gate the deletion.
          </p>
          <ul className="space-y-1 text-sm text-slate-300">
            {preview.checklist.map((item) => (
              <li key={item.key}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={item.label}
                    checked={checked[item.key] ?? false}
                    onChange={() => toggle(item.key)}
                  />{" "}
                  {item.label}: {item.action}
                </label>
              </li>
            ))}
          </ul>
          {preview.token !== null ? (
            <AccountDeletionExecute
              typedEmail={typedEmail}
              onTypedEmailChange={setTypedEmail}
              override={override}
              onOverrideChange={(field, value) =>
                setOverride((prev) => ({ ...prev, [field]: value }))
              }
              showOpenOrderOverride={showOpenOrderOverride}
              showUnspentCreditsOverride={showUnspentCreditsOverride}
              canExecute={canExecute}
              executeResult={executeResult}
              sweeping={sweeping}
              onExecute={() => void executeDeletion()}
              onSweep={() => void sweepR2()}
            />
          ) : null}
        </>
      ) : null}
      <h3 className={HEADING}>Deletion log</h3>
      <AccountDeletionLog deletions={deletions} loading={logLoading} />
    </div>
  );
}
