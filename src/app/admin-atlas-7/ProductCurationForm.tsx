"use client";

/**
 * EBATT-318 Sprint 1 — per-product curation form for the Atlas review detail.
 *
 * Reviewer-entered spec completion for one atlas product. GET hydrates from the
 * stored curation overlay; Save PUTs a `curationUpsertSchema`-shaped body. All
 * integer/positive numeric fields are validated client-side (mirror of the Zod
 * `.int().positive()` contract — STRICT D1 rejects floats). Blank optionals are
 * OMITTED from the PUT body (sending `0`/`""` for a `.positive()` optional 400s).
 *
 * Unsupported chemistry short-circuits: the exact EBATT-316
 * UNSUPPORTED_CHEMISTRY_MESSAGE renders, no confirm checkbox, no Save
 * (claim↔effect parity — promotion is honestly impossible for it).
 *
 * Pure field metadata / validation / body-building live in curationFormHelpers.ts
 * (F-1 split to keep this component under the 300-line file gate).
 */
import { useEffect, useState } from "react";
import {
  CHEMISTRY_DEFAULT_MAP,
  UNSUPPORTED_CHEMISTRY_MESSAGE,
} from "@/lib/atlas/promotion-readiness";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";
import { MAPPED_CHEMISTRIES } from "@/lib/atlas/curation-schemas";
import type { CurationRow, MappedChemistry } from "@/lib/atlas/curation-schemas";
import {
  NUMERIC_FIELDS,
  buildCurationBody,
  emptyValues,
  rowToValues,
  type FormKey,
} from "./curationFormHelpers";

interface ProductCurationFormProps {
  productId: string;
  atlasChemistry: string; // raw atlas enum value (drives dropdown default)
  readiness: ProductReadiness; // from detail payload
  onSaved: () => void; // parent refetches detail
}

const INPUT_CLASS =
  "w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm text-slate-100 min-h-[44px]";

export default function ProductCurationForm({
  productId,
  atlasChemistry,
  readiness,
  onSaved,
}: ProductCurationFormProps): React.ReactElement {
  const unsupported = readiness.chemistry_status === "unsupported";
  const defaultChem: MappedChemistry =
    CHEMISTRY_DEFAULT_MAP[atlasChemistry] ?? MAPPED_CHEMISTRIES[0];
  const curationUrl = `/api/v1/admin/atlas/products/${encodeURIComponent(productId)}/curation`;
  const prefix = `curation-${productId}`;

  const [values, setValues] = useState<Record<FormKey, string>>(emptyValues);
  const [chemistryMapped, setChemistryMapped] =
    useState<MappedChemistry>(defaultChem);
  const [chemistryConfirmed, setChemistryConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  // Hydrate once from the stored curation. Only applies when a row exists — a
  // null curation leaves the render-time defaults untouched (no input clobber).
  useEffect(() => {
    if (unsupported) return;
    let cancelled = false;
    fetch(curationUrl, { credentials: "include", cache: "no-store" })
      .then(async (res) => {
        const data = await res.json().catch(() => null);
        if (cancelled || !res.ok || !data?.result) return;
        const curation = data.result.curation as CurationRow | null;
        if (!curation) return;
        setValues(rowToValues(curation));
        if (curation.chemistry_mapped) setChemistryMapped(curation.chemistry_mapped);
        setChemistryConfirmed(curation.chemistry_confirmed === true);
      })
      .catch(() => {
        /* hydrate failure is non-fatal — keep defaults, reviewer can still save */
      });
    return () => {
      cancelled = true;
    };
  }, [curationUrl, unsupported]);

  function setField(key: FormKey, raw: string): void {
    setValues((prev) => ({ ...prev, [key]: raw }));
  }

  async function handleSave(): Promise<void> {
    const { body, errors: nextErrors } = buildCurationBody(
      values,
      chemistryMapped,
      chemistryConfirmed,
    );
    setErrors(nextErrors);
    setSaveError(null);
    setSaved(false);
    if (Object.keys(nextErrors).length > 0) return; // invalid → block PUT
    setSaving(true);
    try {
      const res = await fetch(curationUrl, {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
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

  if (unsupported) {
    return (
      <div className="bg-red-900/20 border border-red-600/40 rounded-lg p-4 text-red-200 text-sm">
        <p>{UNSUPPORTED_CHEMISTRY_MESSAGE}</p>
      </div>
    );
  }

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-4">
      <h4 className="text-sm font-semibold">Curation</h4>

      <div className="grid grid-cols-2 gap-3">
        {NUMERIC_FIELDS.map((f) => {
          const id = `${prefix}-${f.key}`;
          return (
            <div key={f.key}>
              <label htmlFor={id} className="block text-xs text-slate-400 mb-1">
                {f.label}
              </label>
              <input
                id={id}
                type="text"
                inputMode={f.integer ? "numeric" : "decimal"}
                value={values[f.key]}
                onChange={(e) => setField(f.key, e.target.value)}
                className={INPUT_CLASS}
              />
              {errors[f.key] && (
                <p className="text-xs text-red-300 mt-1">{errors[f.key]}</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3 items-end">
        <div>
          <label
            htmlFor={`${prefix}-chemistry`}
            className="block text-xs text-slate-400 mb-1"
          >
            Mapped chemistry
          </label>
          <select
            id={`${prefix}-chemistry`}
            value={chemistryMapped}
            onChange={(e) =>
              setChemistryMapped(e.target.value as MappedChemistry)
            }
            className={INPUT_CLASS}
          >
            {MAPPED_CHEMISTRIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-sm text-slate-200 min-h-[44px]">
          <input
            type="checkbox"
            checked={chemistryConfirmed}
            onChange={(e) => setChemistryConfirmed(e.target.checked)}
          />
          Chemistry confirmed
        </label>
      </div>

      <div>
        <label
          htmlFor={`${prefix}-notes`}
          className="block text-xs text-slate-400 mb-1"
        >
          Notes
        </label>
        <textarea
          id={`${prefix}-notes`}
          value={values.notes}
          onChange={(e) => setField("notes", e.target.value)}
          rows={2}
          maxLength={2000}
          className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm text-slate-100"
        />
      </div>

      <div className="flex items-center gap-3">
        <button
          onClick={() => void handleSave()}
          disabled={saving}
          className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 disabled:cursor-not-allowed text-sm min-h-[44px]"
        >
          {saving ? "Saving…" : "Save curation"}
        </button>
        {saved && <span className="text-xs text-emerald-300">Saved</span>}
      </div>

      {saveError && (
        <div className="bg-red-900/30 border border-red-600/40 rounded p-2 text-red-200 text-sm">
          {saveError}
        </div>
      )}
    </div>
  );
}
