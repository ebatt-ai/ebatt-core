"use client";
/**
 * DISTSWEDIT (EBATT-633 S4): one device slot (unmounted until DISTSWUI): kind, source, hand entry or a read-only
 * catalogue pick, its issues, and add or remove. Ratings are shown as entered, never computed (J6, J7, J8).
 */
import { useState } from "react";
import { CATALOGUE_TYPE_OF_KIND, DEVICE_KIND_LABELS, type DeviceKind, type DistributionDevice } from "@/lib/distribution/topology-schema";
import { deviceModel, ratingsAsEntered } from "@/lib/distribution/topology-bom";
import { DEVICE_FIELD_LABELS, HAND_ENTRY_NOTE, NOT_A_NUMBER, blankDevice, ratingFromText } from "@/lib/distribution/topology-edit";
import { DeviceCatalogueSelect } from "./DeviceCatalogueSelect";
import type { DistributionCatalogue } from "./use-distribution-catalogue";

export interface TopologyDeviceFieldsProps {
  testId: string;                                   // `dist-device-<ref>-<slot>`, slot ∈ isolator | protection | device
  label: string;                                    // legend, e.g. "Isolator", "Fuse or breaker", "Bus-tie switch"
  kinds: readonly [DeviceKind, ...DeviceKind[]];    // SLOT_KINDS[slot]
  device: DistributionDevice | undefined;
  optional: boolean;                                // optional: "Add <label>" when absent, "Remove <label>" when present
  path: string;                                     // schema path of the device, e.g. "strings.0.protection"
  issues: Readonly<Record<string, string[]>>;
  catalogue: DistributionCatalogue;
  onChange: (device: DistributionDevice | undefined) => void;
}

// Class strings copied from EquipmentFormSection.tsx:29–31 (LABEL, FIELD, STATUS); that file is not imported here.
const LABEL = "block text-xs text-slate-400 mb-1";
const FIELD = "w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-1.5 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none";
const STATUS = "text-xs text-slate-400";
type FieldKey = keyof typeof DEVICE_FIELD_LABELS;
type SetField = (key: FieldKey | "componentId", value: string | number | undefined) => void;
const FIELD_KEYS = Object.keys(DEVICE_FIELD_LABELS) as FieldKey[];
const TEXT_KEYS: ReadonlySet<FieldKey> = new Set(["manufacturer", "model", "trip_characteristic"]);

/** One hand-entry field. Text is controlled; a rating is uncontrolled so "16o" stays as typed while it stores NaN (J8). */
function HandEntryField({ testId, field, d, issue, set }: {
  testId: string; field: FieldKey; d: DistributionDevice; issue: string[] | undefined; set: SetField;
}): React.ReactElement {
  const v = d[field];
  const id = `${testId}-field-${field}`;
  return (
    <label className={LABEL}>{DEVICE_FIELD_LABELS[field]}
      {TEXT_KEYS.has(field) ? (
        <input data-testid={id} className={FIELD} value={typeof v === "string" ? v : ""}
          onChange={(e) => set(field, field === "model" || e.target.value !== "" ? e.target.value : undefined)} />
      ) : (
        <input data-testid={id} className={FIELD} inputMode="decimal" defaultValue={typeof v === "number" && !Number.isNaN(v) ? String(v) : ""}
          onChange={(e) => set(field, ratingFromText(e.target.value))} />
      )}
      {typeof v === "number" && Number.isNaN(v) && <span className={STATUS}>{NOT_A_NUMBER}</span>}
      {issue && <span className={STATUS}>{issue.join("; ")}</span>}
    </label>
  );
}

/** One device slot. Every write goes through `set`, which deletes a key set to undefined (omit, never undefined). */
export function TopologyDeviceFields(props: TopologyDeviceFieldsProps): React.ReactElement {
  const { testId, label, kinds, device: d, optional, path, issues, catalogue, onChange } = props;
  const [browsing, setBrowsing] = useState(false);
  // A required slot never receives undefined from schema-valid data; offering Add anyway is the safe fallback.
  if (d === undefined) {
    return <button type="button" data-testid={`${testId}-add`} onClick={() => onChange(blankDevice(kinds[0]))}>Add {label.toLowerCase()}</button>;
  }
  // Keys appended out of order are harmless: the schema re-orders them on parse (topology-schema.ts:72).
  const set: SetField = (key, value) => {
    const next: Record<string, unknown> = { ...d, [key]: value };
    if (value === undefined) delete next[key];
    onChange(next as DistributionDevice);
  };
  const pickKind = (value: string): void => {
    const k = kinds.find((x) => x === value);
    if (k) { setBrowsing(false); onChange(blankDevice(k)); } // J6
  };
  const pickSource = (value: string): void => {
    setBrowsing(value === "catalogue");
    if (value === "hand" && d.componentId !== undefined) set("componentId", undefined); // J7: keeps the copied values
  };
  const type = CATALOGUE_TYPE_OF_KIND[d.kind];
  const slotIssues = [...(issues[path] ?? []), ...(issues[`${path}.componentId`] ?? [])];
  return (
    <fieldset data-testid={testId}>
      <legend>{label}</legend>
      {kinds.length > 1 && <select data-testid={`${testId}-kind`} aria-label="Kind" value={d.kind} className={FIELD}
        onChange={(e) => pickKind(e.target.value)}>{kinds.map((k) => <option key={k} value={k}>{DEVICE_KIND_LABELS[k]}</option>)}</select>}
      {type !== null && <select data-testid={`${testId}-source`} aria-label="Source" className={FIELD}
        value={browsing || d.componentId !== undefined ? "catalogue" : "hand"} onChange={(e) => pickSource(e.target.value)}>
        <option value="hand">Hand entry</option><option value="catalogue">Catalogue row</option>
      </select>}
      {browsing && type !== null ? (
        <DeviceCatalogueSelect testId={testId} kind={d.kind} catalogue={catalogue} onPick={(p) => { setBrowsing(false); onChange(p); }} />
      ) : d.componentId !== undefined ? (
        <p data-testid={`${testId}-picked`} className={STATUS}>{deviceModel(d)}: {ratingsAsEntered(d)} (copied from catalogue row {d.componentId})</p>
      ) : ( // the key resets every uncontrolled rating input on a kind change (a pick unmounts them)
        <div key={d.kind}>
          <p className={STATUS}>{HAND_ENTRY_NOTE}</p>
          {FIELD_KEYS.map((f) => <HandEntryField key={f} testId={testId} field={f} d={d} issue={issues[`${path}.${f}`]} set={set} />)}
        </div>
      )}
      {slotIssues.length > 0 && <p className={STATUS}>{slotIssues.join("; ")}</p>}
      {optional && <button type="button" data-testid={`${testId}-remove`}
        onClick={() => { setBrowsing(false); onChange(undefined); }}>Remove {label}</button>}
    </fieldset>
  );
}
