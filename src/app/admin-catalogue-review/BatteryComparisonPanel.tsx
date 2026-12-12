"use client";
/**
 * EBATT-718 Sprint 6 (SPEC §4.9): the prepared comparison panel on a battery row. It offers stored
 * datasheets, prepares a reading (reuse first; the model-calling read only after the server refuses
 * the reuse), compares a typed extraction id and renders the result. A prepared aid: it records
 * nothing, has no review-status control and submits no review. One request counter guards every
 * prepare→compare chain; a batteryId change bumps it so a late response for the previously opened
 * row is dropped (the `CatalogueReviewClient` pattern).
 */
import { useEffect, useRef, useState } from "react";
import type { BatteryComparison } from "@/lib/datasheet-compare/types";
import type { EvidenceDocument } from "@/lib/products/evidence-types";
import ComparisonResult from "./ComparisonResult";

export interface BatteryComparisonPanelProps { batteryId: string }

type ListBody = { result?: { documents: EvidenceDocument[] }; error?: { message?: string } } | null;
type PrepareBody = { result?: { extractionId: number; reused: boolean }; error?: { message?: string } } | null;
type CompareBody = { result?: BatteryComparison; error?: { message?: string; details?: { models?: unknown } } } | null;

const EVIDENCE_URL = "/api/v1/admin/catalogue/evidence";
const PREPARE_URL = "/api/v1/admin/catalogue/battery-compare/prepare";
const COMPARE_URL = "/api/v1/admin/catalogue/battery-compare";
const EXTRACTION_ID = /^[1-9][0-9]*$/;

export default function BatteryComparisonPanel({ batteryId }: BatteryComparisonPanelProps): React.ReactElement {
  const [documents, setDocuments] = useState<EvidenceDocument[]>([]);
  const [documentId, setDocumentId] = useState("");
  const [extractionInput, setExtractionInput] = useState("");
  const [comparison, setComparison] = useState<BatteryComparison | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [canReadDatasheet, setCanReadDatasheet] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestSeq = useRef(0);
  const lastExtractionId = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setDocuments([]); setError(null);
    fetch(EVIDENCE_URL, { credentials: "include", cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, data: (await res.json().catch(() => null)) as ListBody }))
      .then(({ ok, data }) => {
        if (cancelled) return;
        if (!ok) { setError(data?.error?.message ?? "The evidence list could not be read"); return; }
        setDocuments((data?.result?.documents ?? []).filter((document) => document.documentType === "datasheet"));
      })
      .catch((err: unknown) => { if (!cancelled) setError(err instanceof Error ? err.message : "The evidence list could not be read"); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    requestSeq.current += 1;
    setBusy(false); setComparison(null); setModels([]); setError(null); setCanReadDatasheet(false);
  }, [batteryId]);

  async function loadComparison(request: number, extractionId: number, modelName?: string): Promise<void> {
    lastExtractionId.current = extractionId;
    const params = new URLSearchParams({ batteryId, extractionId: String(extractionId) });
    if (modelName !== undefined) params.set("model", modelName);
    try {
      const res = await fetch(`${COMPARE_URL}?${params.toString()}`, { credentials: "include", cache: "no-store" });
      if (request !== requestSeq.current) return;
      const data = (await res.json().catch(() => null)) as CompareBody;
      if (res.ok) { setComparison(data?.result ?? null); setModels([]); setError(null); return; }
      const offered = data?.error?.details?.models;
      if (res.status === 422 && Array.isArray(offered)) setModels(offered.filter((entry): entry is string => typeof entry === "string"));
      setError(data?.error?.message ?? `Error ${res.status}`);
    } catch (err) {
      if (request === requestSeq.current) setError(err instanceof Error ? err.message : "The comparison could not be read");
    }
  }

  async function prepare(reuseOnly: boolean): Promise<void> {
    const request = ++requestSeq.current;
    setBusy(true); setError(null);
    try {
      const body = JSON.stringify({ batteryId, evidenceDocumentId: documentId, ...(reuseOnly ? { reuseOnly: true } : {}) });
      const res = await fetch(PREPARE_URL, {
        method: "POST", credentials: "include", cache: "no-store", headers: { "content-type": "application/json" }, body,
      });
      const data = (await res.json().catch(() => null)) as PrepareBody;
      if (request !== requestSeq.current) return;
      if (!res.ok) {
        if (reuseOnly && res.status === 404) setCanReadDatasheet(true);
        setError(data?.error?.message ?? `Error ${res.status}`);
      } else if (data?.result !== undefined) await loadComparison(request, Number(data.result.extractionId));
    } catch (err) {
      if (request === requestSeq.current) setError(err instanceof Error ? err.message : "The reading could not be prepared");
    } finally {
      if (request === requestSeq.current) setBusy(false);
    }
  }

  function compareTyped(): void {
    if (!EXTRACTION_ID.test(extractionInput)) { setError("Enter the extraction id to compare."); return; }
    setError(null);
    void loadComparison(++requestSeq.current, Number(extractionInput));
  }

  function chooseModel(chosen: string): void {
    if (lastExtractionId.current === null) return;
    setError(null);
    void loadComparison(++requestSeq.current, lastExtractionId.current, chosen);
  }

  return (
    <section className="mt-4 rounded border border-slate-700 p-3 text-sm">
      <h4 className="font-semibold">Prepared comparison with a datasheet reading</h4>
      <p>A prepared aid. It records nothing: open the document and use Record a review.</p>
      <label>
        Datasheet
        <select aria-label="Datasheet" value={documentId} onChange={(event) => setDocumentId(event.target.value)}>
          <option value="">No datasheet selected</option>
          {documents.map((document) => <option key={document.id} value={document.id}>{document.title}</option>)}
        </select>
      </label>
      {documents.length === 0 ? <p>No datasheet is stored yet.</p> : null}
      <button type="button" disabled={documentId === "" || busy} onClick={() => void prepare(true)}>Use an existing reading</button>
      {canReadDatasheet ? <button type="button" disabled={busy} onClick={() => void prepare(false)}>Read this datasheet (runs the datasheet extraction; counts against your extraction limit)</button> : null}
      <label>
        Extraction id
        <input aria-label="Extraction id" value={extractionInput} onChange={(event) => setExtractionInput(event.target.value)} />
      </label>
      <button type="button" disabled={extractionInput === "" || busy} onClick={compareTyped}>Compare</button>
      {models.length === 0 ? null : (
        <label>
          Model
          <select aria-label="Model" defaultValue="" onChange={(event) => chooseModel(event.target.value)}>
            <option value="" disabled>Choose a model</option>
            {models.map((entry) => <option key={entry} value={entry}>{entry}</option>)}
          </select>
        </label>
      )}
      {error === null ? null : <p className="mt-2 text-red-300">{error}</p>}
      {comparison === null ? null : <ComparisonResult comparison={comparison} />}
    </section>
  );
}
