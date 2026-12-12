"use client";

import React, { useState, useCallback } from "react";
import { useSaveAiDeliverable } from "@/hooks/useSaveAiDeliverable";
import SingleLineDiagramPDF from "./SingleLineDiagramPDF";
import type { SharedReportMetadata } from "@/lib/reports/types";
import type { IEEE485Result } from "../../../generated/types";

interface SLDSaveButtonProps {
  systemVoltage: number;
  batteryType: string;
  ieee485Result: IEEE485Result;
}

export function SLDSaveButton({
  systemVoltage,
  batteryType,
  ieee485Result,
}: SLDSaveButtonProps): React.ReactElement {
  const { saveDeliverable, saving } = useSaveAiDeliverable();
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "saved"; docNumber: string; revisionLetter: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });

  const handleSave = useCallback(async () => {
    setState({ kind: "idle" });
    const metadata: SharedReportMetadata = {
      title: "Battery System Single-Line Diagram",
      reportType: "single_line_diagram",
      generatedAt: new Date().toISOString(),
      reportId: `sld-${Date.now()}`,
    };
    try {
      const result = await saveDeliverable({
        pdfComponent: (
          <SingleLineDiagramPDF
            metadata={metadata}
            systemVoltage={systemVoltage}
            batteryType={batteryType}
            ieee485Result={ieee485Result}
            pro={false}
          />
        ),
        docType: "SLD",
        title: "Single-Line Diagram",
      });
      setState({
        kind: "saved",
        docNumber: result.docNumber,
        revisionLetter: result.revisionLetter,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setState({ kind: "error", message: msg });
    }
  }, [saveDeliverable, systemVoltage, batteryType, ieee485Result]);

  return (
    <div className="mt-2 flex items-center gap-3">
      <button
        type="button"
        data-testid="sld-save-button"
        onClick={() => { void handleSave(); }}
        disabled={saving}
        className="px-3 py-1.5 rounded text-xs font-medium bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors"
      >
        {saving ? "Saving…" : "Save Single-Line Diagram to Project"}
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

export default SLDSaveButton;
