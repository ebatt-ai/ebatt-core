"use client";
/**
 * EBATT-714 Sprint 5 (spec §4.7): store the evidence PDF the operator will check against, through
 * `POST /api/v1/admin/catalogue/evidence` as multipart only (A3(a): the https-URL way in stays an
 * API path; no console control here offers a mirror). The route answers 201 `{ document }`; a 400
 * or 422 carries the server's message and nothing is reported as stored.
 */
import { useState } from "react";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import { EVIDENCE_DOCUMENT_TYPES } from "@/lib/products/evidence-types";

export interface EvidenceUploadFormProps {
  onStored(document: EvidenceDocument): void;
}

export default function EvidenceUploadForm({ onStored }: EvidenceUploadFormProps): React.ReactElement {
  const [documentType, setDocumentType] = useState("");
  const [title, setTitle] = useState("");
  const [issuer, setIssuer] = useState("");
  const [issuedDate, setIssuedDate] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [stored, setStored] = useState<EvidenceDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const ready = documentType !== "" && title.trim() !== "" && issuedDate !== "" && file !== null;

  const submit = async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (!ready || file === null) return;
    setBusy(true);
    setStored(null);
    setError(null);
    const body = new FormData();
    body.append("file", file);
    body.append("documentType", documentType);
    body.append("title", title.trim());
    if (issuer.trim() !== "") body.append("issuer", issuer.trim());
    body.append("issuedDate", issuedDate);
    try {
      const res = await fetch("/api/v1/admin/catalogue/evidence", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        body,
      });
      const data = (await res.json().catch(() => null)) as { result?: { document: EvidenceDocument }; error?: { message?: string } } | null;
      const document = data?.result?.document;
      if (!res.ok || document === undefined) {
        setError(data?.error?.message ?? `Error ${res.status}`);
        return;
      }
      setStored(document);
      onStored(document);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The document could not be stored");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="mt-4 rounded border border-slate-700 p-3 text-sm">
      <h3 className="font-semibold">Store the document you will check against</h3>
      <label>
        Type
        <select aria-label="Document type" value={documentType} onChange={(event) => setDocumentType(event.target.value)}>
          <option value="">Choose a document type</option>
          {EVIDENCE_DOCUMENT_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
        </select>
      </label>
      <label>Title <input aria-label="Title" value={title} onChange={(event) => setTitle(event.target.value)} /></label>
      <label>Issuer <input aria-label="Issuer" value={issuer} onChange={(event) => setIssuer(event.target.value)} /></label>
      <label>Document date <input aria-label="Document date" type="date" value={issuedDate} onChange={(event) => setIssuedDate(event.target.value)} /></label>
      <label>PDF <input aria-label="PDF file" type="file" accept="application/pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /></label>
      <button type="submit" disabled={!ready || busy}>{busy ? "Storing…" : "Store document"}</button>
      {error === null ? null : <p className="text-red-300">{error}</p>}
      {stored === null ? null : <p>{`Stored ${stored.title} · sha256 ${stored.sha256}`}</p>}
    </form>
  );
}
