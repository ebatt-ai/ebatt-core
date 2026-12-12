"use client";
/**
 * EBATT-714 Sprint 6 (spec §4.7): record one review per ticked row through MT_DV_S4's action. The
 * rows arrive as the snapshots taken when they were ticked, so `attested` is exactly what the
 * operator saw (§2.1). No status is preselected and none is shown afterwards: a 200 reports how
 * many records the server wrote and asks the shell to re-read the queue. The chosen document's
 * title and date are shown read-only because the write copies the stored values first (§2.3), and
 * A4 links the document so the operator can open what they are citing.
 */
import { useEffect, useState } from "react";
import type { ReviewQueueRow } from "@/lib/catalogue-review/queue";
import type { ReviewStatus, ReviewableTable, AttestedValue } from "@/lib/catalogue-review/types";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import { evidenceFilePath } from "@/lib/products/evidence-types";

export interface ReviewActionFormProps {
  table: ReviewableTable;
  /** The rows as they were displayed when ticked (snapshots, not re-read). */
  rows: readonly ReviewQueueRow[];
  rowsMax: number;
  /** Bumped after an upload so the document list is re-read. */
  documentsKey: number;
  onRecorded(): void;
}

/** The action body: every ticked row with the attested values shown, one stored document. */
export function buildReviewRequestBody(
  table: ReviewableTable,
  status: ReviewStatus,
  rows: readonly ReviewQueueRow[],
  documentId: string | null,
  note: string,
): { table: ReviewableTable; status: ReviewStatus; rows: { id: string; attested: Record<string, AttestedValue>; sets?: Record<string, number[][]> }[]; evidence?: { documentId: string }; note?: string } {
  return {
    table,
    status,
    rows: rows.map((row) => ({ id: row.id, attested: row.attested, ...(row.sets === undefined ? {} : { sets: row.sets }) })),
    ...(documentId === null ? {} : { evidence: { documentId } }),
    ...(note.trim() === "" ? {} : { note: note.trim() }),
  };
}

const STATUS_OPTIONS: readonly ReviewStatus[] = ["unreviewed", "verified", "flagged"];
type ListBody = { result?: { documents: EvidenceDocument[] }; error?: { message?: string } } | null;
type RecordBody = { result?: { reviewed: { id: string; reviewId: number }[] }; error?: { message?: string } } | null;

export default function ReviewActionForm({ table, rows, rowsMax, documentsKey, onRecorded }: ReviewActionFormProps): React.ReactElement {
  const [status, setStatus] = useState<ReviewStatus | "">("");
  const [documents, setDocuments] = useState<EvidenceDocument[]>([]);
  const [documentId, setDocumentId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [written, setWritten] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDocuments([]);
    fetch("/api/v1/admin/catalogue/evidence", { credentials: "include", cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, data: (await res.json().catch(() => null)) as ListBody }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) setError(data?.error?.message ?? "The evidence list could not be read");
        else setDocuments(data?.result?.documents ?? []);
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "The evidence list could not be read"); });
    return () => { cancelled = true; };
  }, [documentsKey]);

  const chosen = documents.find((document) => document.id === documentId) ?? null;
  const needsDocument = status === "verified";
  const needsNote = status === "flagged" || status === "unreviewed";
  const ready = status !== "" && rows.length > 0 && (!needsDocument || chosen !== null) && (!needsNote || note.trim() !== "");

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (status === "") return;
    if (!ready) return;
    setBusy(true);
    setError(null);
    setWritten(null);
    try {
      const res = await fetch("/api/v1/admin/catalogue/reviews", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(buildReviewRequestBody(table, status, rows, chosen?.id ?? null, note)),
      });
      const data = (await res.json().catch(() => null)) as RecordBody;
      if (!res.ok) {
        setError(data?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setWritten(data?.result?.reviewed.length ?? 0);
      onRecorded();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The review could not be recorded");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 rounded border border-slate-700 p-3 text-sm">
      <h3 className="font-semibold">Record a review</h3>
      <p>{rows.length === 0 ? "Tick the rows the document covers." : `${rows.length} of at most ${rowsMax} rows ticked`}</p>
      <label>
        Review status
        <select aria-label="Review status" value={status} onChange={(event) => setStatus(event.target.value as ReviewStatus | "")}>
          <option value="">Choose a status</option>
          {STATUS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </label>
      <label>
        Document
        <select aria-label="Evidence document" value={documentId} onChange={(event) => setDocumentId(event.target.value)}>
          <option value="">Choose a stored document</option>
          {documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}
        </select>
      </label>
      {documents.length === 0 ? <p>Store the document first.</p> : null}
      {chosen === null ? null : (
        <p>
          {`The record will copy: ${chosen.title} · ${chosen.issuedDate} `}
          <a href={evidenceFilePath(chosen.id)} target="_blank" rel="noopener noreferrer">Open document</a>
        </p>
      )}
      <label>Note <textarea aria-label="Note" value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <button type="submit" disabled={!ready || busy}>{busy ? "Recording…" : "Record review"}</button>
      {error === null ? null : <p className="text-red-300">{error}</p>}
      {written === null ? null : <p>{`${written} record(s) written`}</p>}
    </form>
  );
}
