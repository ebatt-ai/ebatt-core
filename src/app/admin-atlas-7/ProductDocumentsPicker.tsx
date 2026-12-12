"use client";

/**
 * EBATT-318 Sprint 3 — presentational documents include/exclude picker for one
 * atlas product's promotion. Lists the product's applicable atlas certificates
 * (typed label + issuer) plus the product datasheet row (when provenance exists),
 * each with a Mirror / Link-only / Exclude mode. "Exclude" is a UI-only state:
 * the promote panel simply OMITS excluded refs from the request `documents` array
 * (the route's mode enum is mirror|link_only only). Pure display + onChange —
 * owns no state, does no fetch; the parent row owns the DocChoice[] source of truth.
 */

export type DocMode = "mirror" | "link_only" | "exclude";

export interface DocChoice {
  ref: string;
  label: string;
  documentType: string;
  mode: DocMode;
  error?: string;
}

interface ProductDocumentsPickerProps {
  certificates: Array<{
    certificate_id: string;
    cert_type: string;
    issuer: string;
    document_url: string | null;
  }>;
  hasProductDatasheet: boolean;
  value: DocChoice[];
  onChange: (next: DocChoice[]) => void;
}

const MODE_OPTIONS: ReadonlyArray<{ value: DocMode; label: string }> = [
  { value: "mirror", label: "Mirror" },
  { value: "link_only", label: "Link-only" },
  { value: "exclude", label: "Exclude" },
];

const SELECT_CLASS =
  "bg-slate-800 border border-slate-700 rounded p-2 text-sm text-slate-100 min-h-[44px]";

export default function ProductDocumentsPicker({
  certificates,
  hasProductDatasheet,
  value,
  onChange,
}: ProductDocumentsPickerProps): React.ReactElement {
  // Resolve each cert ref's issuer for the secondary label line (DocChoice does
  // not carry issuer). The datasheet row (no matching cert) shows no issuer.
  const issuerByRef = new Map(
    certificates.map((c) => [c.certificate_id, c.issuer]),
  );

  function setMode(ref: string, mode: DocMode): void {
    onChange(value.map((d) => (d.ref === ref ? { ...d, mode } : d)));
  }

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-3">
      <h4 className="text-sm font-semibold">Documents</h4>

      {value.length === 0 ? (
        <p className="text-xs text-slate-400">
          No documents available to mirror for this product.
        </p>
      ) : (
        <div className="space-y-2">
          {value.map((d) => {
            const issuer = issuerByRef.get(d.ref);
            const selectId = `doc-mode-${d.ref}`;
            return (
              <div
                key={d.ref}
                className="grid grid-cols-[1fr_auto] gap-3 items-start"
              >
                <div>
                  <label
                    htmlFor={selectId}
                    className="block text-sm text-slate-200"
                  >
                    {d.label}
                  </label>
                  {issuer && <p className="text-xs text-slate-400">{issuer}</p>}
                  {d.error && (
                    <p className="text-xs text-red-300 mt-1">{d.error}</p>
                  )}
                </div>
                <select
                  id={selectId}
                  value={d.mode}
                  onChange={(e) => setMode(d.ref, e.target.value as DocMode)}
                  className={SELECT_CLASS}
                >
                  {MODE_OPTIONS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}

      {!hasProductDatasheet && (
        <p className="text-xs text-slate-500">
          No product datasheet on file — only certificates can be mirrored.
        </p>
      )}
    </div>
  );
}
