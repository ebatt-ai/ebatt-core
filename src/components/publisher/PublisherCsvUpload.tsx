"use client";

/**
 * PublisherCsvUpload (EBATT-680 Sprint 4) — an owner/admin picks a CSV range,
 * enters its data vintage, previews, then confirms with the preview's hash. The
 * vintage check is UX only (`UPLOAD_VINTAGE_PATTERN` mirrors the route's Zod
 * schema); the route re-validates and enforces the write role. A file or vintage
 * change clears the preview, so Confirm can only send the text that was
 * previewed. Every confirm outcome goes to `onConfirmOutcome`, because a list
 * reload unmounts this panel (amendment A6) — the console owns the message.
 */
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import PublisherUploadPreview from "./PublisherUploadPreview";
import {
  UPLOAD_VINTAGE_PATTERN,
  postPublisherUpload,
  type PublisherUploadView,
} from "@/lib/dc-systems/publisher-console-client";

export interface PublisherCsvUploadProps {
  /** Called after every confirm outcome: the success text or the server's message (A5). */
  onConfirmOutcome: (message: string) => void;
}

const WRITTEN_MESSAGE = "Written. The list below shows each row's status.";
const NOT_WRITTEN_MESSAGE = "Nothing was written. Preview again.";
const RANGE_SENTENCE =
  "The file replaces your whole range: live codes that are not in the file are " +
  "withdrawn. You see every change before anything is written.";

interface HeldPreview {
  view: PublisherUploadView;
  text: string;
  dataVintage: string;
}

interface CsvUploadFlow {
  fileText: string | null;
  vintage: string;
  busy: boolean;
  error: string | null;
  preview: HeldPreview | null;
  vintageInvalid: boolean;
  canPreview: boolean;
  onFileChange: (file: File | null) => Promise<void>;
  onVintageChange: (value: string) => void;
  onPreview: () => Promise<void>;
  onConfirm: () => Promise<void>;
  onDiscard: () => void;
}

function csvSource(preview: HeldPreview): { kind: "csv"; text: string; dataVintage: string } {
  return { kind: "csv", text: preview.text, dataVintage: preview.dataVintage };
}

function useCsvUploadFlow(onConfirmOutcome: (message: string) => void): CsvUploadFlow {
  const [fileText, setFileText] = useState<string | null>(null);
  const [vintage, setVintage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<HeldPreview | null>(null);
  const trimmed = vintage.trim();
  const vintageInvalid = trimmed !== "" && !UPLOAD_VINTAGE_PATTERN.test(trimmed);
  const reset = (): void => {
    setPreview(null);
    setError(null);
  };
  const onFileChange = async (file: File | null): Promise<void> => {
    reset();
    setFileText(file === null ? null : await file.text());
  };

  const onVintageChange = (value: string): void => {
    reset();
    setVintage(value);
  };

  const onPreview = async (): Promise<void> => {
    if (fileText === null || !UPLOAD_VINTAGE_PATTERN.test(trimmed)) return;
    setBusy(true);
    setError(null);
    const source = { kind: "csv" as const, text: fileText, dataVintage: trimmed };
    const call = await postPublisherUpload(source, "preview");
    setBusy(false);
    if (call.ok) setPreview({ view: call.result, text: fileText, dataVintage: trimmed });
    else setError(call.message);
  };

  const onConfirm = async (): Promise<void> => {
    if (preview === null) return;
    setBusy(true);
    const call = await postPublisherUpload(csvSource(preview), "confirm", preview.view.previewHash);
    setBusy(false);
    reset(); // every outcome: a 409 must not leave a confirmable preview (A5)
    if (!call.ok) onConfirmOutcome(call.message);
    else onConfirmOutcome(call.result.written ? WRITTEN_MESSAGE : NOT_WRITTEN_MESSAGE);
  };

  return {
    fileText, vintage, busy, error, preview, vintageInvalid,
    canPreview: fileText !== null && !vintageInvalid && trimmed !== "",
    onFileChange, onVintageChange, onPreview, onConfirm, onDiscard: reset,
  };
}

function CsvUploadFields({ flow }: { flow: CsvUploadFlow }): React.ReactElement {
  return (
    <div className="mt-3 flex flex-col gap-2 text-sm">
      <label className="flex flex-col gap-1">
        CSV file
        <input
          type="file"
          accept=".csv,text/csv"
          className="text-slate-300"
          onChange={(event) => void flow.onFileChange(event.target.files?.[0] ?? null)}
        />
      </label>
      <label className="flex flex-col gap-1">
        Data vintage
        <input
          type="text"
          placeholder="2026 or 2025-2026"
          value={flow.vintage}
          aria-invalid={flow.vintageInvalid ? true : undefined}
          aria-describedby={flow.vintageInvalid ? "publisher-csv-vintage-hint" : undefined}
          className="max-w-xs rounded-sm border border-rim-hair bg-surface-raised px-3 py-1.5"
          onChange={(event) => flow.onVintageChange(event.target.value)}
        />
      </label>
      {flow.vintageInvalid && (
        <p id="publisher-csv-vintage-hint" className="text-amber-300">
          Data vintage must be a year (2026) or a range (2025-2026).
        </p>
      )}
      <div>
        <Button
          variant="secondary"
          size="sm"
          loading={flow.busy}
          disabled={!flow.canPreview}
          onClick={() => void flow.onPreview()}
        >
          Preview
        </Button>
      </div>
    </div>
  );
}

export default function PublisherCsvUpload({
  onConfirmOutcome,
}: PublisherCsvUploadProps): React.ReactElement {
  const flow = useCsvUploadFlow(onConfirmOutcome);
  return (
    <section
      aria-labelledby="publisher-csv-upload-heading"
      className="mt-6 rounded-sm border border-rim-hair px-4 py-3 text-slate-200"
    >
      <h2 id="publisher-csv-upload-heading" className="text-lg font-semibold">
        Upload a CSV range
      </h2>
      <p className="mt-1 text-sm text-slate-400">{RANGE_SENTENCE}</p>
      <CsvUploadFields flow={flow} />
      {flow.error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {flow.error}
        </p>
      )}
      {flow.preview !== null && (
        <PublisherUploadPreview
          view={flow.preview.view}
          scope="range"
          busy={flow.busy}
          onConfirm={() => void flow.onConfirm()}
          onCancel={flow.onDiscard}
        />
      )}
    </section>
  );
}
