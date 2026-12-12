"use client";

import React, { useCallback, useEffect, useState } from "react";
import { CsvImportExportButtons } from "@/components/batteries/CsvImportExportButtons";
import {
  CABINET_CATEGORIES,
  CABINET_CATEGORY_LABELS,
  type CabinetCategory,
  type CabinetRow,
} from "@/lib/cabinets/types";

type LoadState = "loading" | "ready" | "error";

const EMPTY_COUNTS: Record<CabinetCategory, number> = {
  telecom: 0,
  substation: 0,
  outdoor: 0,
  rack_mount: 0,
};

/**
 * Admin "Cabinets" tab — live catalog count by category (from the public
 * GET /api/v1/cabinets endpoint) plus the parameterized CSV import/export
 * buttons pointed at the cabinet routes. Counts are driven entirely by the
 * fetched data; no hardcoded totals.
 */
export default function CabinetCatalogTab(): React.ReactElement {
  const [counts, setCounts] =
    useState<Record<CabinetCategory, number>>(EMPTY_COUNTS);
  const [total, setTotal] = useState(0);
  const [loadState, setLoadState] = useState<LoadState>("loading");

  const fetchCatalog = useCallback(async () => {
    setLoadState("loading");
    try {
      const res = await fetch("/api/v1/cabinets?is_open_frame=all", { cache: "no-store" });
      if (!res.ok) {
        setLoadState("error");
        return;
      }
      const data = await res.json();
      const cabinets: CabinetRow[] = data.result?.cabinets ?? [];
      const next: Record<CabinetCategory, number> = { ...EMPTY_COUNTS };
      for (const cab of cabinets) {
        if (cab.category in next) next[cab.category] += 1;
      }
      setCounts(next);
      setTotal(cabinets.length);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    fetchCatalog();
  }, [fetchCatalog]);

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-700">
        <h2 className="text-lg font-semibold">Cabinet Catalog</h2>
      </div>
      <div className="p-4 space-y-4">
        {loadState === "loading" && (
          <p className="text-sm text-slate-400">Loading catalog…</p>
        )}
        {loadState === "error" && (
          <p className="text-sm text-red-400">Unable to load catalog.</p>
        )}
        {loadState === "ready" && (
          <p className="text-sm text-slate-300">
            {CABINET_CATEGORIES.map(
              (cat) => `${CABINET_CATEGORY_LABELS[cat]} ${counts[cat]}`,
            ).join(" · ")}
            {" · "}
            <span className="font-medium text-slate-100">Total {total}</span>
          </p>
        )}

        <CsvImportExportButtons
          importUrl="/api/v1/cabinets/import"
          exportUrl="/api/v1/cabinets/export"
          exportFallbackFilename="cabinets-export.csv"
          importErrorNoun="cabinet"
          onImportSuccess={fetchCatalog}
        />

        <p className="text-xs text-slate-500">
          Catalog data is indicative — compiled from public vendor datasheet
          families. Verify dimensions and ratings against the current
          manufacturer datasheet before procurement.
        </p>
      </div>
    </div>
  );
}
