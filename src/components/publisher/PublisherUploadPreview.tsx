"use client";

/**
 * PublisherUploadPreview (EBATT-680 Sprint 4) — the preview a publisher sees
 * before confirming an upload, shared by the CSV range (S4) and the single-row
 * edit (S5). Every sentence is backed by `PublisherUpsertResult`: warnings never
 * block (`plausibility.ts:27-34`), "withdrawn" counts live ROWS (amendment A2),
 * and a first publication waits for operator review. The range-withdraw sentence
 * de-duplicates codes so each appears once, in first-seen order.
 */
import { Button } from "@/components/ui/Button";
import {
  uploadActionCount,
  type PublisherUploadView,
} from "@/lib/dc-systems/publisher-console-client";

export interface PublisherUploadPreviewProps {
  view: PublisherUploadView;
  scope: "range" | "rows";
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function PreviewCounts({ view }: { view: PublisherUploadView }): React.ReactElement {
  const pairs: ReadonlyArray<[string, number]> = [
    ["New codes", view.counts.new],
    ["Changed codes", view.counts.changed],
    ["Unchanged codes", view.counts.unchanged],
    ["Live rows withdrawn", view.counts.withdrawn],
  ];
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
      {pairs.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-slate-400">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function withdrawnCodesText(codes: readonly string[]): string {
  return [...new Set(codes)].join(", ");
}

function PreviewNotes({
  view,
  scope,
}: {
  view: PublisherUploadView;
  scope: "range" | "rows";
}): React.ReactElement {
  return (
    <>
      {view.diff.changed.length > 0 && (
        <div className="mt-3">
          <h3 className="text-sm font-semibold">Changed</h3>
          <ul className="mt-1 text-sm">
            {view.diff.changed.map((entry) => (
              <li key={`${entry.systemCode}-${entry.version}`}>
                {entry.systemCode}: {entry.fields.join(", ")}
              </li>
            ))}
          </ul>
        </div>
      )}
      {view.warnings.length > 0 && (
        <div className="mt-3">
          <h3 className="text-sm font-semibold">Plausibility warnings (not blocking)</h3>
          <ul className="mt-1 text-sm">
            {view.warnings.map((warning, index) => (
              <li key={`${warning.systemCode}-${warning.code}-${index}`}>
                {warning.systemCode}: {warning.message}
              </li>
            ))}
          </ul>
        </div>
      )}
      {scope === "range" && view.counts.withdrawn > 0 && (
        <p className="mt-3 text-sm text-amber-300">
          These live codes are not in the file and will be withdrawn:{" "}
          {withdrawnCodesText(view.diff.withdrawn.map((entry) => entry.systemCode))}.
        </p>
      )}
      {view.firstPublication && (
        <p className="mt-3 text-sm text-slate-300">
          Your organisation&apos;s first publication waits for operator review before buyers see it.
        </p>
      )}
      {uploadActionCount(view) === 0 && <p className="mt-3 text-sm">No changes to write.</p>}
    </>
  );
}

export default function PublisherUploadPreview({
  view,
  scope,
  busy,
  onConfirm,
  onCancel,
}: PublisherUploadPreviewProps): React.ReactElement {
  return (
    <div data-testid="publisher-upload-preview" className="mt-3 border-t border-rim-hair pt-3">
      <PreviewCounts view={view} />
      <PreviewNotes view={view} scope={scope} />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button
          variant="primary"
          size="sm"
          loading={busy}
          disabled={uploadActionCount(view) === 0}
          onClick={onConfirm}
        >
          Confirm changes
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} onClick={onCancel}>
          Discard preview
        </Button>
      </div>
    </div>
  );
}
