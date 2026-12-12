"use client";

/**
 * EBATT-318 Sprint 2 — per-product discharge-rate entry grid for the Atlas
 * review detail. A reviewer enters (end_voltage_vpc, duration_minutes, amps)
 * rows (add/remove), then Saves. Save PUTs the FULL set with REPLACE semantics
 * to the already-deployed EBATT-316 route; GET hydrates the stored rows on mount.
 *
 * A client-side duplicate-(end_voltage_vpc, duration_minutes) guard mirrors the
 * route's hasDuplicateRateTuples byte-for-byte — amps is EXCLUDED from the key
 * (not part of the composite PK), so same voltage+duration with different amps is
 * still a conflict — blocking the collision before any round-trip. An empty grid
 * is a legal replace-to-empty (promotion without rates is allowed); the helper
 * text explains the 0-rows readiness consequence.
 *
 * Pure logic (row type, field metadata, validation, dup detection) lives in
 * dischargeGridHelpers.ts (F-A split to keep this component under the 300-line
 * gate). On Save success onSaved() refetches the detail so the `N discharge rows`
 * readiness chip reflects the real persisted count.
 */
import { useEffect, useState } from "react";
import {
  RATE_FIELDS,
  type RateRow,
  type ParsedRate,
  type RowErrors,
  blankRow,
  validateRows,
  hasDuplicateTuples,
} from "./dischargeGridHelpers";

interface DischargeRateGridProps {
  productId: string;
  onSaved: () => void;
}

const INPUT_CLASS =
  "w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm text-slate-100 min-h-[44px]";

export default function DischargeRateGrid({
  productId,
  onSaved,
}: DischargeRateGridProps): React.ReactElement {
  const url = `/api/v1/admin/atlas/products/${encodeURIComponent(productId)}/discharge-rates`;

  const [rows, setRows] = useState<RateRow[]>([]);
  const [rowErrors, setRowErrors] = useState<RowErrors>({});
  const [dupError, setDupError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Hydrate once from the stored rows. Non-fatal on failure — keep an empty grid.
  useEffect(() => {
    let cancelled = false;
    fetch(url, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled || !res.ok || !data?.result) return;
        const rates = data.result.rates as ParsedRate[] | undefined;
        if (!rates || rates.length === 0) return;
        setRows(
          rates.map((r) => ({
            end_voltage_vpc: String(r.end_voltage_vpc),
            duration_minutes: String(r.duration_minutes),
            amps: String(r.amps),
          })),
        );
      })
      .catch(() => {
        /* hydrate failure is non-fatal — reviewer can still enter rows */
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  function setField(index: number, key: keyof RateRow, raw: string): void {
    setRows((prev) => prev.map((r, i) => (i === index ? { ...r, [key]: raw } : r)));
  }

  function addRow(): void {
    setSaved(false);
    setRows((prev) => [...prev, blankRow()]);
  }

  function removeRow(index: number): void {
    setSaved(false);
    setRows((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleSave(): Promise<void> {
    setSaveError(null);
    setDupError(null);
    setSaved(false);

    const { errors, parsed } = validateRows(rows);
    setRowErrors(errors);
    if (Object.keys(errors).length > 0) return; // invalid → block PUT

    if (hasDuplicateTuples(parsed)) {
      setDupError(
        "Duplicate discharge-rate rows (end_voltage_vpc, duration_minutes must be unique)",
      );
      return; // block PUT, no round-trip
    }

    setSaving(true);
    try {
      const res = await fetch(url, {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rates: parsed }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw new Error(data?.error?.message ?? `Error ${res.status}`);
      }
      setSaved(true);
      onSaved();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-4">
      <h4 className="text-sm font-semibold">Discharge rates</h4>

      {rows.length === 0 ? (
        <p className="text-xs text-slate-400">
          No discharge rows — this product can still be promoted, but the catalog
          row will have no runtime discharge table (the readiness chip shows 0
          rows).
        </p>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 text-xs text-slate-400">
            {RATE_FIELDS.map((f) => (
              <span key={f.key}>{f.label}</span>
            ))}
            <span className="sr-only">Actions</span>
          </div>
          {rows.map((row, i) => (
            <div
              key={i}
              className="grid grid-cols-[1fr_1fr_1fr_auto] gap-2 items-start"
            >
              {RATE_FIELDS.map((f) => (
                <div key={f.key}>
                  <input
                    type="text"
                    inputMode={f.integer ? "numeric" : "decimal"}
                    aria-label={`${f.label} row ${i + 1}`}
                    value={row[f.key]}
                    onChange={(e) => setField(i, f.key, e.target.value)}
                    className={INPUT_CLASS}
                  />
                  {rowErrors[i]?.[f.key] && (
                    <p className="text-xs text-red-300 mt-1">
                      {rowErrors[i]?.[f.key]}
                    </p>
                  )}
                </div>
              ))}
              <button
                type="button"
                aria-label={`Remove row ${i + 1}`}
                onClick={() => removeRow(i)}
                className="px-3 py-2 rounded bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 min-h-[44px]"
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={addRow}
          className="px-4 py-2 rounded bg-slate-700 hover:bg-slate-600 text-sm min-h-[44px]"
        >
          Add row
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={saving}
          className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm min-h-[44px]"
        >
          {saving ? "Saving…" : "Save discharge rates"}
        </button>
        {saved && <span className="text-xs text-emerald-300">Saved</span>}
      </div>

      {dupError && (
        <div className="bg-red-900/30 border border-red-600/40 rounded p-2 text-red-200 text-sm">
          {dupError}
        </div>
      )}
      {saveError && (
        <div className="bg-red-900/30 border border-red-600/40 rounded p-2 text-red-200 text-sm">
          {saveError}
        </div>
      )}
    </div>
  );
}
