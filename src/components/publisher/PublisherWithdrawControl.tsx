"use client";

/**
 * PublisherWithdrawControl (EBATT-680 Sprint 3) — withdraw one system code after
 * an inline confirm step. The trigger is a plain `<button>` because `Button`'s
 * props interface is closed and drops `aria-label`; the per-row accessible name
 * is what lets tests and the e2e spec target a single code (the
 * PublisherSystemsTable history-button precedent). The route enforces the write
 * role, and the server's failure message is shown verbatim.
 */
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import { withdrawPublisherSystem } from "@/lib/dc-systems/publisher-console-client";

export interface PublisherWithdrawControlProps {
  systemCode: string;
  onDone: (message: string) => void;
}

/** Secondary/sm from src/components/ui/Button.tsx, reproduced inline for the aria-label. */
const withdrawButtonClass =
  "inline-flex min-h-[44px] items-center justify-center rounded-sm border border-rim-hair " +
  "bg-surface-raised px-3 py-1.5 font-sans text-sm text-ink transition-colors " +
  "hover:bg-surface focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-rim " +
  "focus-visible:ring-offset-2";

export default function PublisherWithdrawControl({
  systemCode,
  onDone,
}: PublisherWithdrawControlProps): React.ReactElement {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const confirm = async (): Promise<void> => {
    setBusy(true);
    const call = await withdrawPublisherSystem(systemCode);
    setBusy(false);
    setConfirming(false);
    onDone(
      call.ok
        ? `Withdrew ${call.result.withdrawn} row${call.result.withdrawn === 1 ? "" : "s"} of ${call.result.systemCode}.`
        : call.message,
    );
  };

  if (!confirming) {
    return (
      <button
        type="button"
        className={withdrawButtonClass}
        aria-label={`Withdraw ${systemCode}`}
        onClick={() => setConfirming(true)}
      >
        Withdraw
      </button>
    );
  }
  return (
    <span role="group" aria-label={`Confirm withdrawal of ${systemCode}`}>
      Withdraw every live row of {systemCode}? Buyers will no longer be offered it.{" "}
      <Button variant="danger" size="sm" loading={busy} onClick={() => void confirm()}>
        Confirm withdraw
      </Button>{" "}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirming(false)}>
        Cancel
      </Button>
    </span>
  );
}
