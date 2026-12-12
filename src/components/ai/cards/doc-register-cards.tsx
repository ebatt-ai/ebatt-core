"use client";

/**
 * DocRegisterCard — Chat card for manageDocumentRegister AI tool.
 * Renders document list table, transition result, or chain verification.
 *
 * EBATT-029A Sprint 3.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

interface SlimDoc {
  id: string;
  docNumber: string;
  title: string;
  docType: string;
  originator: string;
  currentRev: number;
  currentStatus: string;
}

export interface DocRegisterOutput {
  action: string;
  documents?: SlimDoc[];
  count?: number;
  success?: boolean;
  docId?: string;
  targetStatus?: string;
  valid?: boolean;
  eventsChecked?: number;
  brokenAt?: string;
  error?: string;
}

const STATUS_COLORS: Record<string, string> = {
  S0: "bg-gray-100 text-gray-700",
  S1: "bg-[--rim]/15 text-[--rim]",
  S2: "bg-[--warn]/15 text-[--warn]",
  S3: "bg-[--ok]/15 text-[--ok]",
  S4: "bg-purple-100 text-purple-700",
  S5: "bg-[--bg-near] text-[--ink-2]",
};

const STATUS_LABELS: Record<string, string> = {
  S0: "Draft",
  S1: "IFR",
  S2: "IFA",
  S3: "IFC",
  S4: "As-Built",
  S5: "Archived",
};

function StatusBadge({ status }: { status: string }): React.ReactElement {
  const color = STATUS_COLORS[status] ?? "bg-gray-100 text-gray-700";
  const label = STATUS_LABELS[status] ?? status;
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${color}`}>
      {status} {label}
    </span>
  );
}

export function DocRegisterCard({ data }: { data: DocRegisterOutput }): React.ReactElement {
  if (data.error) {
    return (
      <ToolCardShell toolName="manageDocumentRegister" status="fault">
        <p className="text-sm font-medium text-[--fault]">Document Register Error</p>
        <p className="mt-1 text-xs text-[--fault]">{data.error}</p>
      </ToolCardShell>
    );
  }

  // List action
  if (data.action === "list" && data.documents) {
    return (
      <ToolCardShell toolName="manageDocumentRegister">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-[--ink]">Document Register</h3>
            <span className="text-xs text-[--ink-2]">{data.count} document{data.count !== 1 ? "s" : ""}</span>
          </div>

          {data.documents.length === 0 ? (
            <p className="text-xs text-[--ink-2]">No documents in register yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[--rim]/20 text-left text-[--ink-2]">
                    <th className="pb-1.5 pr-3 font-medium">Doc #</th>
                    <th className="pb-1.5 pr-3 font-medium">Title</th>
                    <th className="pb-1.5 pr-3 font-medium">Type</th>
                    <th className="pb-1.5 pr-3 font-medium">Rev</th>
                    <th className="pb-1.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.documents.map((doc) => (
                    <tr key={doc.id} className="border-b border-[--rim]/10">
                      <td className="py-1.5 pr-3 font-mono text-[--ink]">{doc.docNumber}</td>
                      <td className="py-1.5 pr-3 text-[--ink] max-w-[200px] truncate">{doc.title}</td>
                      <td className="py-1.5 pr-3 text-[--ink-2]">{doc.docType}</td>
                      <td className="py-1.5 pr-3 text-[--ink-2]">{doc.currentRev}</td>
                      <td className="py-1.5"><StatusBadge status={doc.currentStatus} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </ToolCardShell>
    );
  }

  // Transition action
  if (data.action === "transition") {
    const isSuccess = data.success;
    return (
      <ToolCardShell toolName="manageDocumentRegister" status={isSuccess ? "ok" : "fault"}>
        <p className={`text-sm font-medium ${isSuccess ? "text-[--ok]" : "text-[--fault]"}`}>
          {isSuccess ? "Status Transition Successful" : "Status Transition Failed"}
        </p>
        {isSuccess && data.targetStatus && (
          <div className="mt-2 flex items-center gap-2">
            <span className="text-xs text-[--ok]">New status:</span>
            <StatusBadge status={data.targetStatus} />
          </div>
        )}
        {!isSuccess && data.error && (
          <p className="mt-1 text-xs text-[--fault]">{data.error}</p>
        )}
      </ToolCardShell>
    );
  }

  // Verify chain action
  if (data.action === "verify_chain") {
    const isValid = data.valid;
    return (
      <ToolCardShell toolName="manageDocumentRegister" status={isValid ? "ok" : "fault"}>
        <p className={`text-sm font-medium ${isValid ? "text-[--ok]" : "text-[--fault]"}`}>
          {isValid ? "Event Chain Intact" : "Event Chain Broken"}
        </p>
        <p className="mt-1 text-xs text-[--ink-2]">
          {data.eventsChecked} event{data.eventsChecked !== 1 ? "s" : ""} verified
        </p>
        {!isValid && data.brokenAt && (
          <p className="mt-1 text-xs text-[--fault]">
            Chain broken at event: {data.brokenAt}
          </p>
        )}
      </ToolCardShell>
    );
  }

  // Fallback
  return (
    <ToolCardShell toolName="manageDocumentRegister">
      <p className="text-sm text-[--ink-2]">Document register operation completed.</p>
    </ToolCardShell>
  );
}
