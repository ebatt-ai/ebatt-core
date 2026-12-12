"use client";

/**
 * EBATT-556 (#1236): receipts for chat write tools without a card of their own, so a
 * successful write names what was written. Output shapes: save-deliverable-tool.ts:87,
 * comms-tools.ts:91 (transmittal), :161 (RFI create), :219 (RFI transition),
 * project-document-tools.ts:356 (extraction retry).
 * Error results never reach here: getToolCard routes `{ error }` first.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { Pill } from "@/components/ui/Pill";
import { ResultTable } from "@/components/ui/ResultTable";

export interface WriteReceipt {
  title: string;
  rows: { label: string; value: string }[];
}

/** A non-blank string as-is, a finite number as text (0 shows as "0"), anything else null. */
const shown = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v : typeof v === "number" && Number.isFinite(v) ? String(v) : null;

/** Only the rows whose value is present; a receipt with none is not a receipt. */
function receipt(title: string, rows: [string, unknown][]): WriteReceipt | null {
  const present = rows.flatMap(([label, v]) => {
    const value = shown(v);
    return value == null ? [] : [{ label, value }];
  });
  return present.length > 0 ? { title, rows: present } : null;
}

/** The receipt for one write result, or null (not a write, or nothing recognisable) → GenericCard. */
export function writeReceipt(toolName: string, d: Record<string, unknown>): WriteReceipt | null {
  switch (toolName) {
    case "saveDeliverableToRegister":
      return receipt("Saved to the project register", [["Document", d.docNumber], ["Revision", d.revisionLetter]]);
    case "createTransmittal":
      return receipt("Transmittal issued", [
        ["Transmittal", d.transmittalId], ["Purpose", d.purposeCode], ["Documents", d.itemCount], ["Recipients", d.recipientCount],
      ]);
    case "manageRFI":
      if (d.action === "create") return receipt("RFI created", [["RFI", d.rfiId], ["Title", d.title], ["Linked documents", d.linkCount]]);
      if (d.action === "transition") return receipt("RFI status changed", [["RFI", d.rfiId], ["New status", d.newStatus]]);
      return null;
    case "retryDocumentExtraction":
      return d.success === true ? receipt("Extraction re-run", [["Document", d.filename], ["Status", d.status]]) : null;
    default:
      return null;
  }
}

/** A SAVED receipt: the write's title and the rows it named. */
export function WriteReceiptCard({ toolName, receipt: r }: { toolName: string; receipt: WriteReceipt }): React.ReactElement {
  return (
    <ToolCardShell toolName={toolName} status="ok" testIdPrefix="write-receipt-card">
      <div className="mb-3 flex items-center gap-2">
        <Pill status="ok" label="SAVED" />
        <span className="font-display text-sm text-ink-bright">{r.title}</span>
      </div>
      <ResultTable rows={r.rows} />
    </ToolCardShell>
  );
}
