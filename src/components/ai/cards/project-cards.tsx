"use client";

/**
 * ProjectSpecCard — Chat card for analyzeProjectSpec AI tool.
 * Sections: project type badge, key parameters grid, standards pills,
 * special requirements, confidence bar, missing fields amber highlight.
 */
import React from "react";
import { ScoreBar } from "@/components/shared/ScoreBar";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

export interface MomentaryLoad {
  description: string;
  amps: number;
  durationMs: number;
}

export interface ProjectSpecOutput {
  projectType: string;
  dcVoltage: number | null;
  backupDuration: { hours: number; minutes: number } | null;
  continuousLoad: { amps: number } | null;
  momentaryLoads: MomentaryLoad[];
  environment: {
    indoor: boolean;
    temperatureC: number | null;
    seismicZone: string | null;
  };
  standards: string[];
  chemistryPreference: string | null;
  /** EBATT-778: absent on tool outputs stored before this spec. */
  acceptableChemistries?: string[];
  roomDimensions: { lengthM: number; widthM: number; heightM: number } | null;
  specialRequirements: string[];
  confidence: number;
  missingFields: string[];
}

const PROJECT_TYPE_COLORS: Record<string, { bg: string; text: string }> = {
  substation: { bg: "bg-[--rim]/20", text: "text-[--rim]" },
  telecom: { bg: "bg-[--ok]/20", text: "text-[--ok]" },
  ups: { bg: "bg-[--rim]/20", text: "text-[--rim]" },
  data_center: { bg: "bg-[--ink-2]/20", text: "text-[--ink-2]" },
  industrial: { bg: "bg-[--warn]/20", text: "text-[--warn]" },
  renewable: { bg: "bg-[--ok]/20", text: "text-[--ok]" },
  other: { bg: "bg-[--ink-2]/20", text: "text-[--ink-2]" },
};

export function getProjectTypeColor(type: string): { bg: string; text: string } {
  return PROJECT_TYPE_COLORS[type] ?? PROJECT_TYPE_COLORS.other;
}

export function getProjectTypeLabel(type: string): string {
  switch (type) {
    case "data_center": return "Data Center";
    case "ups": return "UPS";
    default: return type.charAt(0).toUpperCase() + type.slice(1);
  }
}

export function formatDuration(d: { hours: number; minutes: number }): string {
  if (d.hours > 0 && d.minutes > 0) return `${d.hours}h ${d.minutes}m`;
  if (d.hours > 0) return `${d.hours}h`;
  return `${d.minutes}m`;
}

export function formatRoomDimensions(r: { lengthM: number; widthM: number; heightM: number }): string {
  return `${r.lengthM} × ${r.widthM} × ${r.heightM} m`;
}

/** EBATT-778 (PRD A2): the one chemistry, or the options when the specification permits several. */
export function formatChemistry(
  d: Pick<ProjectSpecOutput, "chemistryPreference" | "acceptableChemistries">,
): string | null {
  const options = d.acceptableChemistries ?? [];
  if (d.chemistryPreference) {
    return options.length > 0 ? `${d.chemistryPreference} (acceptable: ${options.join(", ")})` : d.chemistryPreference;
  }
  return options.length > 0 ? `Any of: ${options.join(", ")}` : null;
}

function ParameterRow({ label, value }: { label: string; value: string | null }): React.ReactElement | null {
  if (!value) return null;
  return (
    <div className="flex justify-between items-center py-1 border-b border-[--ink-2]/30 last:border-0">
      <span className="text-xs text-[--ink-2]">{label}</span>
      <span className="text-xs text-[--ink] font-mono">{value}</span>
    </div>
  );
}

export function ProjectSpecCard({ data }: { data: ProjectSpecOutput }): React.ReactElement {
  const typeColors = getProjectTypeColor(data.projectType);

  return (
    <ToolCardShell toolName="extractProjectSpec" status="ok">
    <div className="space-y-3">
      {/* Header with project type badge */}
      <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
        <div className="flex items-center justify-between mb-2">
          <h4 className="text-sm font-semibold text-[--ink]">Project Requirements</h4>
          <span className={`inline-block px-2.5 py-0.5 rounded text-xs font-bold ${typeColors.bg} ${typeColors.text}`}>
            {getProjectTypeLabel(data.projectType)}
          </span>
        </div>

        {/* Confidence bar */}
        <ScoreBar label="Extraction Confidence" value={Math.round(data.confidence * 100)} suffix="%" />
      </div>

      {/* Key parameters grid */}
      <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
        <h4 className="text-sm font-semibold text-[--ink-2] mb-2">Key Parameters</h4>
        <div className="space-y-0.5">
          <ParameterRow
            label="DC Voltage"
            value={data.dcVoltage ? `${data.dcVoltage} V` : null}
          />
          <ParameterRow
            label="Backup Duration"
            value={data.backupDuration ? formatDuration(data.backupDuration) : null}
          />
          <ParameterRow
            label="Continuous Load"
            value={data.continuousLoad ? `${data.continuousLoad.amps} A` : null}
          />
          <ParameterRow
            label="Chemistry"
            value={formatChemistry(data)}
          />
          <ParameterRow
            label="Environment"
            value={data.environment.indoor ? "Indoor" : "Outdoor"}
          />
          <ParameterRow
            label="Temperature"
            value={data.environment.temperatureC != null ? `${data.environment.temperatureC}°C` : null}
          />
          <ParameterRow
            label="Seismic Zone"
            value={data.environment.seismicZone}
          />
          <ParameterRow
            label="Room"
            value={data.roomDimensions ? formatRoomDimensions(data.roomDimensions) : null}
          />
        </div>
      </div>

      {/* Momentary loads */}
      {data.momentaryLoads.length > 0 && (
        <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
          <h4 className="text-sm font-semibold text-[--ink-2] mb-2">
            Momentary Loads ({data.momentaryLoads.length})
          </h4>
          <div className="space-y-1">
            {data.momentaryLoads.map((load, idx) => (
              <div key={idx} className="flex items-center justify-between text-xs">
                <span className="text-[--ink-2]">{load.description}</span>
                <span className="text-[--ink] font-mono">
                  {load.amps}A / {load.durationMs}ms
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Standards pills */}
      {data.standards.length > 0 && (
        <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
          <h4 className="text-sm font-semibold text-[--ink-2] mb-2">Referenced Standards</h4>
          <div className="flex flex-wrap gap-1.5">
            {data.standards.map((std, idx) => (
              <span key={idx} className="inline-block px-2 py-0.5 rounded text-xs bg-[--rim]/20 text-[--rim] border border-[--rim]/30">
                {std}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Special requirements */}
      {data.specialRequirements.length > 0 && (
        <div className="rounded-lg border border-[--ink-2]/30 bg-[--bg-near] p-3">
          <h4 className="text-sm font-semibold text-[--ink-2] mb-2">Special Requirements</h4>
          <ul className="space-y-1">
            {data.specialRequirements.map((req, idx) => (
              <li key={idx} className="text-xs text-[--ink-2] flex items-start gap-1.5">
                <span className="text-[--rim] mt-0.5 shrink-0">•</span>
                <span>{req}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Missing fields — warn highlight */}
      {data.missingFields.length > 0 && (
        <div className="rounded-lg border border-[--warn]/30 bg-[--warn]/10 p-3">
          <h4 className="text-sm font-semibold text-[--warn] mb-2">Missing Information</h4>
          <ul className="space-y-1">
            {data.missingFields.map((field, idx) => (
              <li key={idx} className="text-xs text-[--warn] flex items-start gap-1.5">
                <span className="text-[--warn] mt-0.5 shrink-0">!</span>
                <span>{field}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
    </ToolCardShell>
  );
}
