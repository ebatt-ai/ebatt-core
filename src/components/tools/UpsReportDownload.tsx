"use client";

import React, { useState } from "react";
import { FileDown } from "lucide-react";
import type { DocumentProps } from "@react-pdf/renderer";
import { reportFileStamp } from "@/lib/reports/report-date";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";
import type { UpsReportProduct } from "./UpsSizingPDFReport";

/** File-name stamp in the printer's zone (EBATT-935); exported for the unit test. */
export function upsReportFileName(
  generatedAt: Date | number,
  timeZone?: string,
): string {
  return `ups-sizing-report-${reportFileStamp(generatedAt, timeZone)}.pdf`;
}

export interface UpsReportDownloadProps {
  result: UpsSizingResult;
  product: UpsReportProduct;
}

export function UpsReportDownload({
  result,
  product,
}: UpsReportDownloadProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDownload(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      // Click-time imports: @react-pdf/renderer stays out of the page chunk and
      // off the Worker bundle; the PDF render is browser-only (drawings-500).
      const [{ pdf }, { UpsSizingReport }] = await Promise.all([
        import("@react-pdf/renderer"),
        import("./UpsSizingPDFReport"),
      ]);
      const generatedAt = Date.now();
      // pdf() types its argument as ReactElement<DocumentProps>; a component
      // that returns <Document> is exactly that, but createElement types by props.
      const element = React.createElement(UpsSizingReport, {
        result,
        product,
        generatedAt,
      }) as unknown as React.ReactElement<DocumentProps>;
      const blob = await pdf(element).toBlob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = upsReportFileName(generatedAt);
      anchor.click();
      URL.revokeObjectURL(url);
    } catch {
      setError("Could not generate the UPS report. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-3 space-y-2">
      <button
        type="button"
        data-testid="ups-report-download"
        onClick={() => {
          void handleDownload();
        }}
        disabled={busy}
        className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-600/20 px-4 py-3 font-semibold text-white transition-colors hover:bg-cyan-600/30 disabled:cursor-wait disabled:opacity-70"
      >
        <FileDown size={18} aria-hidden="true" />
        {busy ? "Generating report…" : "Download UPS report"}
      </button>
      {error !== null ? (
        <p role="alert" className="text-sm text-red-400">
          {error}
        </p>
      ) : null}
    </div>
  );
}
