"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CsvImportExportButtons } from "@/components/batteries/CsvImportExportButtons";
import {
  COMPONENT_REVIEW_STATUSES,
  COMPONENT_TYPES,
  type ComponentReviewStatus,
  type ComponentType,
  type PowerComponentInput,
} from "@/lib/components/types";

type LoadState = "loading" | "ready" | "error";
type ClassFilter = ComponentType | "all";

const REVIEW_LABELS: Record<ComponentReviewStatus, string> = {
  unreviewed: "Unreviewed",
  verified: "Verified",
  flagged: "Flagged",
};

/** Per-value counts over a closed vocabulary; zero entries included. */
function countBy<K extends string>(vocab: readonly K[], values: readonly K[]): Record<K, number> {
  const counts = Object.fromEntries(vocab.map((v) => [v, 0])) as Record<K, number>;
  for (const v of values) counts[v] += 1;
  return counts;
}

interface ComponentCatalogue {
  components: PowerComponentInput[];
  loadState: LoadState;
  /** Re-reads the catalogue. Also the CSV buttons' onImportSuccess. */
  fetchCatalogue: () => Promise<void>;
}

/** Catalogue state: GET on mount; `fetchCatalogue` is also the CSV buttons' onImportSuccess. */
function useComponentCatalogue(): ComponentCatalogue {
  const [components, setComponents] = useState<PowerComponentInput[]>([]);
  const [loadState, setLoadState] = useState<LoadState>("loading");

  const fetchCatalogue = useCallback(async (): Promise<void> => {
    setLoadState("loading");
    try {
      const res = await fetch("/api/v1/components?review_status=all", { cache: "no-store" });
      if (!res.ok) {
        setLoadState("error");
        return;
      }
      const data = await res.json();
      setComponents(data.result?.components ?? []);
      setLoadState("ready");
    } catch {
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    fetchCatalogue();
  }, [fetchCatalogue]);

  return { components, loadState, fetchCatalogue };
}

interface ComponentTableProps {
  rows: PowerComponentInput[];
}

function ComponentTable({ rows }: ComponentTableProps): React.ReactElement {
  return (
    <table className="w-full text-sm text-left text-slate-300">
      <thead className="text-xs uppercase text-slate-400">
        <tr>
          {["Id", "Name", "Manufacturer", "Class", "U", "Review"].map((h) => (
            <th key={h} className="px-2 py-1">{h}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((c) => (
          <tr key={c.id} data-testid="component-row" className="border-t border-slate-800">
            <td className="px-2 py-1 font-mono text-xs">{c.id}</td>
            <td className="px-2 py-1">{c.name}</td>
            <td className="px-2 py-1">{c.manufacturer_name}</td>
            <td className="px-2 py-1" data-testid="component-class">{c.component_type}</td>
            <td className="px-2 py-1">{c.u_height ?? "—"}</td>
            <td className="px-2 py-1" data-testid="component-review-status">{REVIEW_LABELS[c.review_status]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Counts by class and by review status, plus the class filter. */
function CatalogueSummary({
  components,
  classFilter,
  onFilter,
}: {
  components: PowerComponentInput[];
  classFilter: ClassFilter;
  onFilter: (next: ClassFilter) => void;
}): React.ReactElement {
  const byClass = useMemo(() => countBy(COMPONENT_TYPES, components.map((c) => c.component_type)), [components]);
  const byReview = useMemo(
    () => countBy(COMPONENT_REVIEW_STATUSES, components.map((c) => c.review_status)),
    [components],
  );
  return (
    <>
      <p data-testid="component-class-counts" className="text-sm text-slate-300">
        {COMPONENT_TYPES.map((t) => `${t} ${byClass[t]}`).join(" · ")}
        {" · "}
        <span className="font-medium text-slate-100">Total {components.length}</span>
      </p>
      <p data-testid="component-review-counts" className="text-sm text-slate-300">
        {COMPONENT_REVIEW_STATUSES.map((s) => `${REVIEW_LABELS[s]} ${byReview[s]}`).join(" · ")}
      </p>
      <select
        aria-label="Component class"
        value={classFilter}
        onChange={(e) => onFilter(e.target.value as ClassFilter)}
        className="bg-slate-800 border border-slate-700 rounded px-2 py-1 text-sm"
      >
        <option value="all">All classes</option>
        {COMPONENT_TYPES.map((t) => (
          <option key={t} value={t}>{t}</option>
        ))}
      </select>
    </>
  );
}

/**
 * Admin "Components" tab (EBATT-580): the power_components catalogue
 * from GET /api/v1/components (global + this host's tenant rows), counts by
 * class and review status, a class filter, and a read-only review column.
 * The server owns write scope (EBATT-570 D5).
 * CSV import/export via CsvImportExportButtons → /api/v1/components/{import,export}
 * (admin, writable scope).
 */
export default function ComponentCatalogTab(): React.ReactElement {
  const { components, loadState, fetchCatalogue } = useComponentCatalogue();
  const [classFilter, setClassFilter] = useState<ClassFilter>("all");
  const visible = classFilter === "all" ? components : components.filter((c) => c.component_type === classFilter);

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-700">
        <h2 className="text-lg font-semibold">Component Catalog</h2>
      </div>
      <div className="p-4 space-y-4">
        {loadState === "loading" && <p className="text-sm text-slate-400">Loading catalogue…</p>}
        {loadState === "error" && <p className="text-sm text-red-400">Unable to load catalogue.</p>}
        {loadState === "ready" && (
          <>
            <CatalogueSummary components={components} classFilter={classFilter} onFilter={setClassFilter} />
            <ComponentTable rows={visible} />
          </>
        )}
        <CsvImportExportButtons
          importUrl="/api/v1/components/import"
          exportUrl="/api/v1/components/export"
          exportFallbackFilename="components-export.csv"
          importErrorNoun="component"
          onImportSuccess={fetchCatalogue}
        />
        <p className="text-xs text-slate-500">
          Catalogue rows are placeholders compiled from public datasheets until reviewed. Verify
          ratings and dimensions against the current manufacturer datasheet before procurement.
          A blank heat_load_w is derived on import; an exported value is kept as-is.
          {" "}Review status is read-only here. Only an operator reviewer action that records evidence may
          raise it; an import that changes an attested value returns a reviewed row to unreviewed.
        </p>
      </div>
    </div>
  );
}
