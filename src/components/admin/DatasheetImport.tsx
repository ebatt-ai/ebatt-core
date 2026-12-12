"use client";

import { useState, useCallback } from "react";
import type {
  ExtractedBatteryInput,
  ExtractedDischargeRateInput,
} from "@/lib/import-export/extraction-schemas";
import ExtractionHistory from "./ExtractionHistory";
import ExtractionReviewPanel from "./ExtractionReviewPanel";
import type { DatasheetExtractionRow } from "../../../generated/types";

type ImportState = "upload" | "extracting" | "review" | "approving" | "result" | "error";

interface ExtractionResult {
  extractionId: number;
  manufacturer: { name: string; country?: string };
  batteries: ExtractedBatteryInput[];
  dischargeRates: ExtractedDischargeRateInput[];
  confidence: number;
  warnings: string[];
}

interface ApproveResult {
  imported: number;
  updated: number;
  dischargeRatesImported: number;
  errors: Array<{ item: string; message: string }>;
}

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const CHEMISTRY_OPTIONS = ["VRLA", "VLA", "LiFePO4", "NiCd"] as const;

export default function DatasheetImport(): React.ReactElement {
  const [state, setState] = useState<ImportState>("upload");
  const [error, setError] = useState<string | null>(null);
  const [manufacturerName, setManufacturerName] = useState("");
  const [chemistryHint, setChemistryHint] = useState("");
  const [productRangeHint, setProductRangeHint] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [extraction, setExtraction] = useState<ExtractionResult | null>(null);
  const [batteries, setBatteries] = useState<ExtractedBatteryInput[]>([]);
  const [dischargeRates, setDischargeRates] = useState<ExtractedDischargeRateInput[]>([]);
  const [approveResult, setApproveResult] = useState<ApproveResult | null>(null);
  const [historyKey, setHistoryKey] = useState(0);

  const handleExtract = useCallback(async () => {
    if (!file || !manufacturerName.trim()) return;
    if (file.size > MAX_FILE_SIZE) { setError("File exceeds 20MB limit"); return; }
    if (!file.name.toLowerCase().endsWith(".pdf")) { setError("Only PDF files are accepted"); return; }
    setState("extracting");
    setError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      formData.append("manufacturer_name", manufacturerName.trim());
      if (chemistryHint) formData.append("chemistry_hint", chemistryHint);
      if (productRangeHint.trim()) formData.append("product_range_hint", productRangeHint.trim());
      const res = await fetch("/api/v1/admin/extract-datasheet", {
        method: "POST", credentials: "include", body: formData,
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        const msg = res.status === 429
          ? "Rate limit exceeded (5 extractions per hour)"
          : errData?.error?.message ?? `Error ${res.status}`;
        setError(msg);
        setState("error");
        return;
      }
      const data = await res.json();
      setExtraction(data.result);
      setBatteries(data.result.batteries);
      setDischargeRates(data.result.dischargeRates);
      setState("review");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Extraction failed");
      setState("error");
    }
  }, [file, manufacturerName, chemistryHint, productRangeHint]);

  const handleApprove = useCallback(async () => {
    if (!extraction || batteries.length === 0) return;
    setState("approving");
    setError(null);
    try {
      const res = await fetch(`/api/v1/admin/extract-datasheet/${extraction.extractionId}/approve`, {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ batteries, dischargeRates }),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        setError(errData?.error?.message ?? `Error ${res.status}`);
        setState("error");
        return;
      }
      const data = await res.json();
      setApproveResult(data.result);
      setState("result");
      setHistoryKey((k) => k + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
      setState("error");
    }
  }, [extraction, batteries, dischargeRates]);

  const resetForm = (): void => {
    setState("upload");
    setError(null);
    setFile(null);
    setManufacturerName("");
    setChemistryHint("");
    setProductRangeHint("");
    setExtraction(null);
    setBatteries([]);
    setDischargeRates([]);
    setApproveResult(null);
  };

  const handleViewExtraction = (row: DatasheetExtractionRow): void => {
    if (!row.extracted_data_json) return;
    try {
      const parsed = JSON.parse(row.extracted_data_json);
      setExtraction({
        extractionId: row.id,
        manufacturer: parsed.manufacturer ?? { name: `Manufacturer #${row.manufacturer_id}` },
        batteries: parsed.batteries ?? [],
        dischargeRates: parsed.dischargeRates ?? [],
        confidence: parsed.confidence ?? row.extraction_confidence ?? 0,
        warnings: parsed.warnings ?? [],
      });
      setBatteries(parsed.batteries ?? []);
      setDischargeRates(parsed.dischargeRates ?? []);
      setState("review");
    } catch {
      setError("Failed to parse extraction data");
    }
  };

  if (state === "extracting") {
    return (
      <div className="p-8 text-center">
        <div className="animate-pulse text-cyan-400 mb-2">Extracting specifications from PDF...</div>
        <p className="text-sm text-slate-400">This may take 10-30 seconds.</p>
      </div>
    );
  }

  if (state === "approving") {
    return (
      <div className="p-8 text-center">
        <div className="animate-pulse text-green-400">Importing to battery catalog...</div>
      </div>
    );
  }

  if (state === "review" && extraction) {
    return (
      <ExtractionReviewPanel
        extraction={extraction}
        batteries={batteries}
        dischargeRates={dischargeRates}
        onRemoveBattery={(i) => setBatteries((prev) => prev.filter((_, j) => j !== i))}
        onRemoveDischargeRate={(i) => setDischargeRates((prev) => prev.filter((_, j) => j !== i))}
        onApprove={handleApprove}
        onBack={resetForm}
        approveDisabled={batteries.length === 0}
      />
    );
  }

  if (state === "result" && approveResult) {
    return (
      <div>
        <h2 className="text-lg font-semibold mb-4 text-green-300">Import Complete</h2>
        <div className="bg-slate-800 border border-slate-700 rounded-lg p-4 mb-4 space-y-1 text-sm">
          <p className="text-slate-200">Batteries imported: <span className="text-green-300">{approveResult.imported}</span></p>
          <p className="text-slate-200">Batteries updated: <span className="text-cyan-300">{approveResult.updated}</span></p>
          <p className="text-slate-200">Discharge rates: <span className="text-cyan-300">{approveResult.dischargeRatesImported}</span></p>
          {approveResult.errors.length > 0 && (
            <div className="mt-2">
              <p className="text-amber-300">Errors ({approveResult.errors.length}):</p>
              <ul className="text-xs text-amber-200 list-disc pl-4 mt-1">
                {approveResult.errors.map((e, i) => <li key={i}>{e.item}: {e.message}</li>)}
              </ul>
            </div>
          )}
        </div>
        <div className="flex gap-3">
          <button onClick={resetForm} className="px-4 py-2 bg-cyan-700 hover:bg-cyan-600 text-white rounded min-h-[44px]">
            Upload Another
          </button>
          <a href="/batteries" className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded inline-flex items-center min-h-[44px]">
            View Battery Catalog
          </a>
        </div>
      </div>
    );
  }

  if (state === "error") {
    return (
      <div>
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-4 mb-4">
          <h3 className="text-red-200 font-medium mb-1">Extraction Failed</h3>
          <p className="text-sm text-red-300">{error ?? "An unknown error occurred"}</p>
        </div>
        <button onClick={resetForm} className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-slate-200 rounded min-h-[44px]">
          Try Again
        </button>
      </div>
    );
  }

  // Upload state (default)
  return (
    <div>
      <h2 className="text-lg font-semibold mb-4">Upload Datasheet</h2>
      {error && <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 mb-4 text-red-200 text-sm">{error}</div>}
      <div className="space-y-4 max-w-lg">
        <div>
          <label className="block text-sm text-slate-400 mb-1">Manufacturer Name *</label>
          <input type="text" value={manufacturerName} onChange={(e) => setManufacturerName(e.target.value)}
            className="w-full bg-slate-800 border border-slate-600 rounded px-3 py-2 text-slate-100" placeholder="e.g. EverExceed" />
        </div>
        <div>
          <label className="block text-sm text-slate-400 mb-1">Chemistry Hint</label>
          <select value={chemistryHint} onChange={(e) => setChemistryHint(e.target.value)}
            className="w-full bg-slate-800 border border-slate-600 rounded px-3 py-2 text-slate-100">
            <option value="">Auto-detect</option>
            {CHEMISTRY_OPTIONS.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-sm text-slate-400 mb-1">Product Range Hint</label>
          <input type="text" value={productRangeHint} onChange={(e) => setProductRangeHint(e.target.value)}
            className="w-full bg-slate-800 border border-slate-600 rounded px-3 py-2 text-slate-100" placeholder="e.g. EV Series" />
        </div>
        <div>
          <label className="block text-sm text-slate-400 mb-1">PDF Datasheet *</label>
          <input type="file" accept=".pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="w-full text-slate-300 file:mr-3 file:py-1.5 file:px-3 file:bg-slate-700 file:border file:border-slate-500 file:rounded file:text-sm file:text-slate-200" />
          {file && <p className="text-xs text-slate-400 mt-1">{file.name} ({(file.size / 1024).toFixed(0)} KB)</p>}
        </div>
        <button onClick={handleExtract} disabled={!file || !manufacturerName.trim()}
          className="px-4 py-2 bg-cyan-700 hover:bg-cyan-600 text-white rounded disabled:opacity-50 min-h-[44px]">
          Extract Specifications
        </button>
      </div>
      <div className="mt-8 border-t border-slate-700 pt-6">
        <ExtractionHistory key={historyKey} onViewExtraction={handleViewExtraction} />
      </div>
    </div>
  );
}
