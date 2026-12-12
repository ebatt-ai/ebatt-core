"use client";

/**
 * PublisherRowEditForm (EBATT-680 Sprint 5) — one live row, prefilled, edited in
 * place. Preview sends the whole row as text (the route's parser does the
 * coercion), then Confirm re-sends the SAME previewed source with its hash. A
 * field or vintage change clears the preview, so Confirm can only send what was
 * previewed. Every confirm outcome goes to `onConfirmOutcome`, because a list
 * reload unmounts this form (amendment A6/A5) — the console owns the message.
 */
import { useState } from "react";

import { Button } from "@/components/ui/Button";
import PublisherUploadPreview from "./PublisherUploadPreview";
import {
  UPLOAD_VINTAGE_PATTERN,
  postPublisherUpload,
  type PublisherUploadSource,
  type PublisherUploadView,
} from "@/lib/dc-systems/publisher-console-client";
import {
  PUBLISHER_ROW_FORM_ORDER,
  PUBLISHER_ROW_LABELS,
  formValuesToRow,
  rowToFormValues,
  type PublisherRowField,
  type PublisherRowFormValues,
} from "@/lib/dc-systems/publisher-row-form";
import type { DcSystemRow } from "@/lib/dc-systems/types";

export interface PublisherRowEditFormProps {
  row: DcSystemRow;
  /** Called after every confirm outcome: the success text or the server's message (A5). */
  onConfirmOutcome: (message: string) => void;
  onCancel: () => void;
}

const WRITTEN_MESSAGE = "Written. The list below shows the row's status.";
const NOT_WRITTEN_MESSAGE = "Nothing was written. Preview again.";
const SINGLE_ROW_SENTENCE =
  "Only this code changes: nothing else in your range is withdrawn. " +
  "You see the change before anything is written.";
const VINTAGE_HINT = "Data vintage must be a year (2026) or a range (2025-2026).";
const VINTAGE_HINT_ID = "publisher-row-vintage-hint";

type RowSource = Extract<PublisherUploadSource, { kind: "row" }>;

interface HeldPreview {
  view: PublisherUploadView;
  source: RowSource;
}

interface RowEditFlow {
  values: PublisherRowFormValues;
  vintage: string;
  busy: boolean;
  error: string | null;
  preview: HeldPreview | null;
  vintageInvalid: boolean;
  onFieldChange: (field: PublisherRowField, value: string) => void;
  onVintageChange: (value: string) => void;
  onPreview: () => Promise<void>;
  onConfirm: () => Promise<void>;
  onDiscard: () => void;
}

type UploadCall = Awaited<ReturnType<typeof postPublisherUpload>>;

/** The row source plus the call that validated it (the confirm re-sends this source). */
async function requestRowPreview(
  values: PublisherRowFormValues,
  vintage: string,
): Promise<{ source: RowSource; call: UploadCall }> {
  const source: RowSource = { kind: "row", dataVintage: vintage, row: formValuesToRow(values) };
  return { source, call: await postPublisherUpload(source, "preview") };
}

/** Every confirm outcome as the message the console shows (A5). */
function confirmOutcomeMessage(call: UploadCall): string {
  if (!call.ok) return call.message;
  return call.result.written ? WRITTEN_MESSAGE : NOT_WRITTEN_MESSAGE;
}

/** The form's state and requests; every field or vintage change drops the preview. */
function useRowEditFlow(
  row: DcSystemRow,
  onConfirmOutcome: (message: string) => void,
): RowEditFlow {
  const [values, setValues] = useState<PublisherRowFormValues>(() => rowToFormValues(row));
  const [vintage, setVintage] = useState<string>(row.data_vintage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<HeldPreview | null>(null);
  const trimmed = vintage.trim();
  const vintageInvalid = trimmed !== "" && !UPLOAD_VINTAGE_PATTERN.test(trimmed);
  const reset = (): void => {
    setPreview(null);
    setError(null);
  };
  const onFieldChange = (field: PublisherRowField, value: string): void => {
    reset();
    setValues((current) => ({ ...current, [field]: value }));
  };
  const onVintageChange = (value: string): void => {
    reset();
    setVintage(value);
  };
  const onPreview = async (): Promise<void> => {
    if (!UPLOAD_VINTAGE_PATTERN.test(trimmed)) return;
    setBusy(true);
    setError(null);
    const { source, call } = await requestRowPreview(values, trimmed);
    setBusy(false);
    if (call.ok) setPreview({ view: call.result, source });
    else setError(call.message);
  };
  const onConfirm = async (): Promise<void> => {
    if (preview === null) return;
    setBusy(true);
    const call = await postPublisherUpload(preview.source, "confirm", preview.view.previewHash);
    setBusy(false);
    reset(); // every outcome: a 409 must not leave a confirmable preview (A5)
    onConfirmOutcome(confirmOutcomeMessage(call));
  };
  return {
    values, vintage, busy, error, preview, vintageInvalid,
    onFieldChange, onVintageChange, onPreview, onConfirm, onDiscard: reset,
  };
}

/** The labelled field grid plus the vintage input; system_code is read-only. */
function RowEditFields({ flow }: { flow: RowEditFlow }): React.ReactElement {
  return (
    <div className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
      {PUBLISHER_ROW_FORM_ORDER.map((field) => (
        <label key={field} className="flex flex-col gap-1">
          {PUBLISHER_ROW_LABELS[field]}
          <input
            type="text"
            className="rounded-sm border border-rim-hair bg-surface-raised px-3 py-1.5"
            value={flow.values[field]}
            readOnly={field === "system_code"}
            aria-readonly={field === "system_code" ? "true" : undefined}
            onChange={(event) => flow.onFieldChange(field, event.target.value)}
          />
        </label>
      ))}
      <label className="flex flex-col gap-1">
        Data vintage
        <input
          type="text"
          placeholder="2026 or 2025-2026"
          className="rounded-sm border border-rim-hair bg-surface-raised px-3 py-1.5"
          value={flow.vintage}
          aria-invalid={flow.vintageInvalid ? true : undefined}
          aria-describedby={flow.vintageInvalid ? VINTAGE_HINT_ID : undefined}
          onChange={(event) => flow.onVintageChange(event.target.value)}
        />
      </label>
      {flow.vintageInvalid && (
        <p id={VINTAGE_HINT_ID} className="text-amber-300">
          {VINTAGE_HINT}
        </p>
      )}
    </div>
  );
}

export default function PublisherRowEditForm({
  row,
  onConfirmOutcome,
  onCancel,
}: PublisherRowEditFormProps): React.ReactElement {
  const flow = useRowEditFlow(row, onConfirmOutcome);
  return (
    <section
      aria-labelledby="publisher-row-edit-heading"
      data-testid="publisher-row-edit"
      className="mt-6 rounded-sm border border-rim-hair px-4 py-3 text-slate-200"
    >
      <h2 id="publisher-row-edit-heading" className="text-lg font-semibold">
        Edit {row.system_code}
      </h2>
      <p className="mt-1 text-sm text-slate-400">{SINGLE_ROW_SENTENCE}</p>
      <RowEditFields flow={flow} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          loading={flow.busy}
          disabled={!UPLOAD_VINTAGE_PATTERN.test(flow.vintage.trim())}
          onClick={() => void flow.onPreview()}
        >
          Preview change
        </Button>
        <Button variant="ghost" size="sm" disabled={flow.busy} onClick={onCancel}>
          Cancel edit
        </Button>
      </div>
      {flow.error !== null && (
        <p role="alert" className="mt-3 text-sm text-red-300">
          {flow.error}
        </p>
      )}
      {flow.preview !== null && (
        <PublisherUploadPreview
          view={flow.preview.view}
          scope="rows"
          busy={flow.busy}
          onConfirm={() => void flow.onConfirm()}
          onCancel={flow.onDiscard}
        />
      )}
    </section>
  );
}
