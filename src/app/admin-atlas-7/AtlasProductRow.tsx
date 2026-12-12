"use client";

/**
 * EBATT-318 Sprint 1 — one expandable product row for the Atlas review detail
 * table (F-2 split so the detail file only mounts subcomponents per spec §2).
 * Collapsed: the summary cells. Expanded: readiness chips (specs / chemistry /
 * discharge-rows), a promoted badge, and the per-product ProductCurationForm.
 */
import { useMemo, useState } from "react";
import type { AtlasReviewDetail } from "@/lib/atlas/review-types";
import type { ProductReadiness } from "@/lib/atlas/promotion-readiness";
import { PRODUCT_DATASHEET_REF } from "@/lib/atlas/promotion-candidates";
import ProductCurationForm from "./ProductCurationForm";
import DischargeRateGrid from "./DischargeRateGrid";
import ProductDocumentsPicker, { type DocChoice } from "./ProductDocumentsPicker";
import ProductPromotePanel from "./ProductPromotePanel";
import { formatDate } from "./reviewHelpers";

type AtlasProduct = AtlasReviewDetail["products"][number];
type AtlasCertificate = AtlasReviewDetail["certificates"][number];

interface Props {
  product: AtlasProduct;
  certificates: AtlasReviewDetail["certificates"];
  manufacturerId: string; // atlas TEXT id — the promote panel's stage-flip retry route
  sourceBalanceSatisfied: boolean;
  expanded: boolean;
  onToggle: () => void;
  onSaved: () => void;
}

/**
 * Initial DocChoice list for a product: the applicable atlas certs (each
 * defaulting to Mirror per SPEC §3.5) plus the product datasheet row when
 * provenance (source_url) exists. Built once at mount so re-render / a detail
 * refetch does not clobber the reviewer's in-progress mode edits.
 */
function buildDocChoices(
  applicableCerts: AtlasCertificate[],
  hasDatasheet: boolean,
): DocChoice[] {
  const choices: DocChoice[] = applicableCerts.map((c) => ({
    ref: c.certificate_id,
    label: c.cert_type,
    documentType: c.cert_type,
    mode: "mirror" as DocChoice["mode"],
  }));
  if (hasDatasheet) {
    choices.push({
      ref: PRODUCT_DATASHEET_REF,
      label: "Product datasheet (source PDF)",
      documentType: "datasheet",
      mode: "mirror",
    });
  }
  return choices;
}

/** Tailwind classes for the chemistry-status readiness chip. */
function chemistryChipClass(
  status: ProductReadiness["chemistry_status"],
): string {
  if (status === "confirmed") {
    return "bg-emerald-900/30 border-emerald-600/40 text-emerald-200";
  }
  if (status === "unsupported") {
    return "bg-red-900/30 border-red-600/40 text-red-200";
  }
  return "bg-amber-900/30 border-amber-600/40 text-amber-200";
}

/** Human label for the chemistry-status readiness chip. */
function chemistryChipLabel(
  status: ProductReadiness["chemistry_status"],
): string {
  if (status === "confirmed") return "Chemistry confirmed";
  if (status === "unsupported") return "Chemistry UNSUPPORTED";
  return "Chemistry unconfirmed";
}

export default function AtlasProductRow({
  product: p,
  certificates,
  manufacturerId,
  sourceBalanceSatisfied,
  expanded,
  onToggle,
  onSaved,
}: Props): React.ReactElement {
  // Applicable certs mirror the promote route's getProductPromotionCerts filter
  // exactly (product-scoped OR manufacturer-level product_id IS NULL); passing
  // any other ref would make the route 400 "unknown certificate ref".
  const applicableCerts = useMemo(
    () =>
      certificates.filter(
        (c) => c.product_id === p.product_id || c.product_id === null,
      ),
    [certificates, p.product_id],
  );

  // Source of truth for the promote request `documents`. Initialized once (lazy)
  // so a detail refetch after Save/Promote does not discard reviewer mode edits.
  const [docChoices, setDocChoices] = useState<DocChoice[]>(() =>
    buildDocChoices(applicableCerts, p.source_url != null),
  );

  return (
    <>
      <tr
        onClick={onToggle}
        className="border-b border-slate-800 cursor-pointer hover:bg-slate-800/40"
      >
        <td className="px-4 py-2">
          {expanded ? "▾ " : "▸ "}
          {p.model_number}
        </td>
        <td className="px-4 py-2">{p.chemistry}</td>
        <td className="px-4 py-2">{p.application_type ?? "—"}</td>
        <td className="px-4 py-2">{p.voltage_nominal ?? "—"}</td>
        <td className="px-4 py-2">{p.capacity_ah ?? "—"}</td>
        <td className="px-4 py-2">{p.form_factor ?? "—"}</td>
      </tr>
      {expanded && (
        <tr className="border-b border-slate-800 bg-slate-950/40">
          <td colSpan={6} className="px-4 py-4 space-y-4">
            <div className="flex flex-wrap gap-2">
              <span
                className={`text-xs px-2 py-1 rounded border ${
                  p.readiness.specs_complete
                    ? "bg-emerald-900/30 border-emerald-600/40 text-emerald-200"
                    : "bg-amber-900/30 border-amber-600/40 text-amber-200"
                }`}
              >
                {p.readiness.specs_complete ? "Specs ✓" : "Specs ✗"}
              </span>
              <span
                className={`text-xs px-2 py-1 rounded border ${chemistryChipClass(p.readiness.chemistry_status)}`}
              >
                {chemistryChipLabel(p.readiness.chemistry_status)}
              </span>
              <span className="text-xs px-2 py-1 rounded border bg-slate-800 border-slate-600 text-slate-300">
                {p.readiness.discharge_row_count} discharge rows
              </span>
              {/* EBATT-490 — ADVISORY, never a gate. Guarded on
                  discharge_row_count > 0: for a zero-row product the blocking
                  signals (`0 discharge rows`, a disabled Promote button)
                  already dominate, and a second amber chip restating a
                  consequence of the same fact is noise. */}
              {p.readiness.discharge_row_count > 0 &&
                p.readiness.discharge_anchor_480_missing && (
                  <span className="text-xs px-2 py-1 rounded border bg-amber-900/30 border-amber-600/40 text-amber-200">
                    No 480-min anchor
                  </span>
                )}
              {p.promoted && (
                <span className="text-xs px-2 py-1 rounded border bg-cyan-900/30 border-cyan-600/40 text-cyan-200">
                  Promoted
                  {p.last_promoted_at
                    ? ` · ${formatDate(p.last_promoted_at)}`
                    : ""}
                </span>
              )}
            </div>
            <ProductCurationForm
              productId={p.product_id}
              atlasChemistry={p.chemistry}
              readiness={p.readiness}
              onSaved={onSaved}
            />
            <DischargeRateGrid productId={p.product_id} onSaved={onSaved} />
            <ProductDocumentsPicker
              certificates={applicableCerts}
              hasProductDatasheet={p.source_url != null}
              value={docChoices}
              onChange={setDocChoices}
            />
            <ProductPromotePanel
              productId={p.product_id}
              manufacturerId={manufacturerId}
              readiness={p.readiness}
              promoted={p.promoted}
              lastPromotedAt={p.last_promoted_at}
              docChoices={docChoices}
              sourceBalanceSatisfied={sourceBalanceSatisfied}
              onPromoted={onSaved}
            />
          </td>
        </tr>
      )}
    </>
  );
}
