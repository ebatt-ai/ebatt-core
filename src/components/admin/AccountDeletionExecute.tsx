"use client";

import React from "react";
import type { ExecuteResult } from "@/lib/account-deletion/execute";

const INPUT_CLASSES = "px-2 py-1.5 rounded bg-slate-800 border border-slate-600 text-slate-100";
const EXECUTE_BUTTON =
  "px-3 min-h-[44px] rounded bg-red-700 text-white text-sm disabled:opacity-50";
const SWEEP_BUTTON =
  "px-3 min-h-[44px] rounded bg-cyan-700 text-white text-sm disabled:opacity-50";

export interface AccountDeletionExecuteProps {
  typedEmail: string;
  onTypedEmailChange: (value: string) => void;
  override: { openOrder: boolean; unspentCredits: boolean };
  onOverrideChange: (field: "openOrder" | "unspentCredits", value: boolean) => void;
  showOpenOrderOverride: boolean;
  showUnspentCreditsOverride: boolean;
  canExecute: boolean;
  executeResult: ExecuteResult | null;
  sweeping: boolean;
  onExecute: () => void;
  onSweep: () => void;
}

/** The confirmation field, overridable refusals, execute button, status line and sweep button. */
export default function AccountDeletionExecute({
  typedEmail,
  onTypedEmailChange,
  override,
  onOverrideChange,
  showOpenOrderOverride,
  showUnspentCreditsOverride,
  canExecute,
  executeResult,
  sweeping,
  onExecute,
  onSweep,
}: AccountDeletionExecuteProps): React.ReactElement {
  return (
    <div className="space-y-2">
      <label className="block text-sm text-slate-400">
        Type the account email to confirm
        <input
          type="email"
          aria-label="Type the account email to confirm"
          value={typedEmail}
          onChange={(event) => onTypedEmailChange(event.target.value)}
          className={`block mt-1 ${INPUT_CLASSES}`}
        />
      </label>
      {showOpenOrderOverride ? (
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input
            type="checkbox"
            aria-label="Override the open paid order refusal"
            checked={override.openOrder}
            onChange={(event) => onOverrideChange("openOrder", event.target.checked)}
          />
          Override the open paid order refusal
        </label>
      ) : null}
      {showUnspentCreditsOverride ? (
        <label className="flex items-center gap-2 text-sm text-slate-300">
          <input
            type="checkbox"
            aria-label="Override the unspent credits refusal"
            checked={override.unspentCredits}
            onChange={(event) => onOverrideChange("unspentCredits", event.target.checked)}
          />
          Override the unspent credits refusal
        </label>
      ) : null}
      <button type="button" disabled={!canExecute} onClick={onExecute} className={EXECUTE_BUTTON}>
        Execute deletion
      </button>
      {executeResult !== null ? (
        <div data-testid="deletion-status" className="text-sm text-slate-300">
          Status: {executeResult.status} · R2 objects pending: {executeResult.r2Pending}
        </div>
      ) : null}
      {executeResult !== null && executeResult.r2Pending > 0 ? (
        <button type="button" disabled={sweeping} onClick={onSweep} className={SWEEP_BUTTON}>
          Sweep R2 objects
        </button>
      ) : null}
    </div>
  );
}
