"use client";

/**
 * ExportChatButton — EBATT-268 Sprint 4 (FINAL).
 *
 * UI consumer for the Sprint-3 `useExportChatPdf` hook. Renders the chat
 * transcript to a PDF in the browser and persists it to the active project's
 * doc-register as a `CHAT_TRANSCRIPT`, then shows the assigned doc number +
 * revision (or the failure message). Mirrors SLDSaveButton.tsx exactly.
 */

import React, { useState, useCallback } from "react";
import { useExportChatPdf } from "@/hooks/useExportChatPdf";

interface ExportChatButtonProps {
  threadId: string;
}

export function ExportChatButton({
  threadId,
}: ExportChatButtonProps): React.ReactElement {
  const { exportChatPdf, exporting } = useExportChatPdf();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saved"; docNumber: string; revisionLetter: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  const handleExport = useCallback(async () => {
    setState({ kind: "idle" });
    try {
      const result = await exportChatPdf(threadId);
      setState({
        kind: "saved",
        docNumber: result.docNumber,
        revisionLetter: result.revisionLetter,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setState({ kind: "error", message: msg });
    }
  }, [exportChatPdf, threadId]);

  return (
    <div className="flex items-center gap-3">
      <button
        type="button"
        data-testid="export-chat-button"
        onClick={() => { void handleExport(); }}
        disabled={exporting}
        className="px-3 py-1.5 rounded text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors"
      >
        {exporting ? "Exporting…" : "Export chat to PDF"}
      </button>
      {state.kind === "saved" && (
        <span role="status" className="text-xs text-emerald-400">
          Saved as {state.docNumber} Rev {state.revisionLetter}
        </span>
      )}
      {state.kind === "error" && (
        <span role="alert" className="text-xs text-red-400">
          {state.message}
        </span>
      )}
    </div>
  );
}

export default ExportChatButton;
