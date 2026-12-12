"use client";

/**
 * Shared display sub-components for project document cards.
 * Extracted from project-document-cards.tsx to stay under the 300-line gate.
 */
import React from "react";
import type { FieldEvidence } from "@/lib/project-documents/page-text/quote-locator";

/** Pinned labels for a value the locator could not verify. No other wording is used. */
export const EVIDENCE_LABELS = {
  not_found: "not found in the document text — confirm",
  scanned: "read from a scanned page — confirm",
  not_checked: "not checked against the document text — confirm",
} as const;

/** Source attribution for a single field value. */
export interface FieldSourceInfo {
  value: unknown;
  source: string;
  uploadId: string;
}

/** Conflict between two document sources. */
export interface ConflictInfo {
  field: string;
  sources: FieldSourceInfo[];
}

/** Gap analysis result from the tool. */
export interface GapAnalysisInfo {
  criticalGaps: Array<{ field: string; severity: string; description: string }>;
  optionalGaps: Array<{ field: string; severity: string; description: string }>;
  completenessPercent: number;
  canStartWorkflow: boolean;
}

export const PROJECT_TYPE_LABELS: Record<string, string> = {
  substation: "Substation",
  data_center: "Data Center",
  telecom_ups: "Telecom / UPS",
  renewable: "Renewable Energy",
  general: "General",
};

export function getConfidenceColor(confidence: number): { bg: string; text: string; border: string } {
  if (confidence >= 0.8) return { bg: "bg-[--ok]/20", text: "text-[--ok]", border: "border-[--ok]" };
  if (confidence >= 0.5) return { bg: "bg-[--warn]/20", text: "text-[--warn]", border: "border-[--warn]" };
  return { bg: "bg-[--fault]/20", text: "text-[--fault]", border: "border-[--fault]" };
}

export const STATUS_COLORS: Record<string, { bg: string; text: string }> = {
  review: { bg: "bg-[--rim]/20", text: "text-[--rim]" },
  confirmed: { bg: "bg-[--ok]/20", text: "text-[--ok]" },
  rejected: { bg: "bg-[--fault]/20", text: "text-[--fault]" },
  error: { bg: "bg-[--fault]/20", text: "text-[--fault]" },
  pending: { bg: "bg-[--ink-2]/20", text: "text-[--ink-2]" },
  extracting: { bg: "bg-[--warn]/20", text: "text-[--warn]" },
};

export interface FieldDef {
  key: string;
  label: string;
  unit?: string;
}

export const ELECTRICAL_FIELDS: FieldDef[] = [
  { key: "systemVoltage", label: "System Voltage", unit: "V" },
  { key: "backupDuration", label: "Backup Duration", unit: "hrs" },
  { key: "totalContinuousLoad", label: "Total Continuous Load", unit: "A" },
];

export const SPATIAL_FIELDS: FieldDef[] = [
  { key: "roomLength", label: "Room Length", unit: "m" },
  { key: "roomWidth", label: "Room Width", unit: "m" },
  { key: "roomHeight", label: "Room Height", unit: "m" },
];

export const ENVIRONMENTAL_FIELDS: FieldDef[] = [
  // EBATT-544 (#1124): the stated range and the sizing basis are separate values; Confirm saves
  // ambientTemperature as sizingTemperatureC (extraction-to-requirements.ts).
  { key: "ambientTemperatureMin", label: "Ambient Min", unit: "°C" },
  { key: "ambientTemperatureMax", label: "Ambient Max", unit: "°C" },
  { key: "ambientTemperature", label: "Sizing Temperature", unit: "°C" },
  { key: "seismicZone", label: "Seismic Zone" },
  { key: "altitude", label: "Altitude", unit: "m" },
];

export const COMPLIANCE_FIELDS: FieldDef[] = [
  { key: "complianceStandards", label: "Standards" },
  { key: "designLifeYears", label: "Design Life", unit: "yrs" },
  { key: "designMarginPercent", label: "Design Margin", unit: "%" },
  { key: "agingFactor", label: "Aging Factor" },
  { key: "endOfDischargeVpc", label: "End-of-Discharge Voltage", unit: "V/cell" },
];

export const PREFERENCE_FIELDS: FieldDef[] = [
  { key: "preferredChemistry", label: "Preferred Chemistry" },
  // EBATT-778 (PRD A2): the chemistries a document permits; Confirm reports them as not saved (no project field).
  { key: "acceptableChemistries", label: "Acceptable Chemistries" },
  { key: "preferredManufacturer", label: "Preferred Manufacturer" },
  // EBATT-799 (PRD B): the extracted value is a document requirement about the charger and no
  // sizing code reads it (Confirm reports it "Not saved"). On the template card the default is
  // pinned to the engine's charge-voltage compensation (EBATT-787 case 10) — still not a sizing input.
  { key: "temperatureCompensation", label: "Charger temperature compensation required (not used in sizing)" },
];

export function formatValue(value: unknown, unit?: string): string {
  if (value === null || value === undefined) return "\u2014";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  const str = String(value);
  return unit ? `${str} ${unit}` : str;
}

function FieldRow({
  field,
  value,
  isGap,
  sourceInfo,
  evidence,
}: {
  field: FieldDef;
  value: unknown;
  isGap: boolean;
  sourceInfo?: FieldSourceInfo;
  evidence?: FieldEvidence;
}): React.ReactElement {
  const missing = value === null || value === undefined;
  return (
    <div
      data-testid={`extraction-field-${field.key}`}
      className={`py-1 px-2 rounded ${isGap ? "bg-[--warn]/10" : ""}`}
    >
      <div className="flex justify-between items-center">
        <span className={`text-xs ${isGap ? "text-[--warn]" : "text-[--ink-2]"}`}>
          {field.label}
          {isGap && <span className="ml-1 text-[--warn] text-[10px]">MISSING</span>}
        </span>
        <div className="flex items-center gap-1.5">
          <span className={`text-xs font-mono ${missing ? "text-[--ink-2]/50" : "text-[--ink]"}`}>
            {formatValue(value, field.unit)}
          </span>
          {sourceInfo && !missing && (
            <span className="text-[10px] text-[--ink-2] truncate max-w-[100px]" title={sourceInfo.source}>
              &mdash; {sourceInfo.source}
            </span>
          )}
        </div>
      </div>
      {!missing && evidence && (
        <p
          className="text-[10px] text-[--ink-2]/80 pl-2"
          data-testid={`extraction-evidence-${field.key}`}
        >
          {evidence.status === "verified"
            ? `p.${evidence.page} · “${evidence.quote}”`
            : EVIDENCE_LABELS[evidence.status]}
        </p>
      )}
    </div>
  );
}

export function FieldGroup({
  title,
  fields,
  params,
  gaps,
  sourceMap,
  evidence,
}: {
  title: string;
  fields: FieldDef[];
  params: Record<string, unknown>;
  gaps: string[];
  sourceMap?: Record<string, FieldSourceInfo>;
  evidence?: Record<string, FieldEvidence>;
}): React.ReactElement | null {
  const hasAnyValue = fields.some((f) => params[f.key] !== undefined && params[f.key] !== null);
  const hasAnyGap = fields.some((f) => gaps.includes(f.key));
  if (!hasAnyValue && !hasAnyGap) return null;

  return (
    <div>
      <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide mb-1">{title}</h5>
      <div className="space-y-0.5">
        {fields.map((field) => (
          <FieldRow
            key={field.key}
            field={field}
            value={params[field.key]}
            isGap={gaps.includes(field.key)}
            sourceInfo={sourceMap?.[field.key]}
            evidence={evidence?.[field.key]}
          />
        ))}
      </div>
    </div>
  );
}

export function LoadsSection({ loads, loadSummary }: { loads?: unknown; loadSummary?: unknown }): React.ReactElement | null {
  // New format: loadSummary is a semicolon-separated string
  if (typeof loadSummary === 'string' && loadSummary.trim()) {
    return (
      <div>
        <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide mb-1">Load Summary</h5>
        <pre className="text-xs text-[--ink] bg-[--bg-near] rounded px-2 py-1.5 whitespace-pre-wrap font-mono">
          {loadSummary}
        </pre>
      </div>
    );
  }
  // Legacy format: loads is an array of objects (existing D1 data)
  if (!Array.isArray(loads) || loads.length === 0) return null;
  return (
    <div>
      <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide mb-1">Loads ({loads.length})</h5>
      <div className="space-y-1">
        {loads.map((load: Record<string, unknown>, idx: number) => (
          <div key={idx} className="flex items-center gap-2 text-xs bg-[--bg-near] rounded px-2 py-1">
            <span className="text-[--ink] font-medium truncate max-w-[120px]">{String(load.name ?? `Load ${idx + 1}`)}</span>
            <span className="text-[--ink-2]">{String(load.type ?? "")}</span>
            {load.ratingAmps != null ? <span className="text-[--rim] font-mono">{String(load.ratingAmps)}A</span> : null}
            {load.ratingWatts != null ? <span className="text-[--rim] font-mono">{String(load.ratingWatts)}W</span> : null}
            {load.durationMinutes != null ? <span className="text-[--ink-2]">{String(load.durationMinutes)} min</span> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Render conflict list with interactive resolution radio buttons. */
export function ConflictSection({
  conflicts,
  resolutions,
  onResolve,
  disabled,
}: {
  conflicts: ConflictInfo[];
  resolutions: Record<string, number>;
  onResolve: (field: string, sourceIndex: number) => void;
  disabled: boolean;
}): React.ReactElement | null {
  if (conflicts.length === 0) return null;
  return (
    <div className="rounded-lg border border-[--warn]/30 bg-[--warn]/10 p-3">
      <h4 className="text-sm font-semibold text-[--warn] mb-2">Value Conflicts ({conflicts.length})</h4>
      <div className="space-y-2">
        {conflicts.map((c) => (
          <div key={c.field} className="text-xs">
            <span className="text-[--warn] font-medium">{c.field}:</span>
            <div className="ml-2 mt-1 space-y-0.5">
              {c.sources.map((s, i) => {
                const selected = (resolutions[c.field] ?? c.sources.length - 1) === i;
                return (
                  <label
                    key={i}
                    className={`flex items-center gap-1.5 cursor-pointer rounded px-1.5 py-0.5 ${selected ? "bg-[--rim]/20" : ""}`}
                  >
                    <input
                      type="radio"
                      name={`conflict-${c.field}`}
                      checked={selected}
                      onChange={() => onResolve(c.field, i)}
                      disabled={disabled}
                      className="accent-[--rim]"
                    />
                    <span className="text-[--ink] font-mono">{formatValue(s.value)}</span>
                    <span className="text-[--ink-2]">({s.source?.trim() || "previous extraction"})</span>
                  </label>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Render completeness bar from gap analysis. */
export function CompletenessBar({ gapAnalysis }: { gapAnalysis: GapAnalysisInfo }): React.ReactElement {
  const pct = gapAnalysis.completenessPercent;
  const barColor = pct >= 80 ? "bg-[--ok]" : pct >= 50 ? "bg-[--warn]" : "bg-[--fault]";
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-[--ink-2]/20 rounded-full overflow-hidden">
        <div className={`h-full ${barColor} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs font-mono text-[--ink-2] shrink-0">{pct}%</span>
      {gapAnalysis.canStartWorkflow && (
        <span className="text-[10px] text-[--ok] shrink-0">Ready</span>
      )}
    </div>
  );
}
