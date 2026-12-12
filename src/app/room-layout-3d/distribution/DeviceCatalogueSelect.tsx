"use client";
/**
 * DISTSWEDIT (EBATT-633 S3): one device's catalogue row picker (unmounted until DISTSWUI). Mounting it requests the
 * kind's type; a pick copies the row via deviceFromRow. It renders no ratings (S4 shows them).
 */
import { useEffect } from "react";
import type { PowerComponentInput } from "@/lib/components/types";
import { CATALOGUE_TYPE_OF_KIND, type DeviceKind, type DistributionDevice } from "@/lib/distribution/topology-schema";
import { CATALOGUE_LOAD_ERROR, NO_CATALOGUE_ROWS, deviceFromRow } from "@/lib/distribution/topology-edit";
import type { DistributionCatalogue } from "./use-distribution-catalogue";

export interface DeviceCatalogueSelectProps {
  testId: string;                     // renders `${testId}-catalogue` (the select) or `${testId}-catalogue-status`
  kind: DeviceKind;                   // never "breaker": the caller offers no catalogue for it; if passed, renders null
  catalogue: DistributionCatalogue;
  onPick: (device: DistributionDevice) => void;
}

// Class strings copied from EquipmentFormSection.tsx (FIELD, STATUS); that file is not imported here.
const FIELD = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";
const STATUS = "text-xs text-slate-400";
/** The EquipmentFormSection.tsx:32 badge: unreviewed rows are badged, never hidden. */
const badge = (row: PowerComponentInput): string => `${row.name} (${row.review_status})`;

/** The row picker for `kind`, or null for a kind with no catalogue type (a breaker). */
export function DeviceCatalogueSelect({ testId, kind, catalogue, onPick }: DeviceCatalogueSelectProps): React.ReactElement | null {
  const type = CATALOGUE_TYPE_OF_KIND[kind];
  const { byType, request } = catalogue; // destructured: `request` is the stable dependency, not `catalogue`
  useEffect(() => { if (type) request(type); }, [request, type]);
  if (!type) return null;
  const state = byType[type];
  const status = !state || state.status === "loading" ? "Loading catalogue rows…"
    : state.status === "error" ? CATALOGUE_LOAD_ERROR : state.rows.length === 0 ? NO_CATALOGUE_ROWS : null;
  if (status !== null || !state) return <p data-testid={`${testId}-catalogue-status`} className={STATUS}>{status}</p>;
  const pick = (id: string): void => {
    const row = state.rows.find((r) => r.id === id);
    const device = row ? deviceFromRow(kind, row) : null;
    if (device) onPick(device);
  };
  return (
    <select data-testid={`${testId}-catalogue`} aria-label="Catalogue row" value="" className={FIELD}
      onChange={(e) => pick(e.target.value)}>
      <option value="">Choose a catalogue row</option>
      {state.rows.map((row) => <option key={row.id} value={row.id}>{badge(row)}</option>)}
    </select>
  );
}
