"use client";

import React from "react";
import { DcscSourceDetails, DetailRow, type SourceDataDcsc } from "./DcscSourceDetails";
import {
  PREMISES_NOT_RECORDED,
  checkSizingPremises,
  isSizingSourceType,
} from "@/lib/quotes/sizing-premises";

interface SourceDataIeee485 {
  calculationType: "ieee485";
  systemVoltage: number;
  requiredCapacityAh?: number;
  cellsPerString?: number;
  chemistry: string;
  temperatureFactor?: number;
  agingFactor?: number;
  designMarginFactor?: number;
  // BUG-FIX-48: RFQ fields manufacturers need to verify the sizing calc.
  durationMinutes?: number;
  endVoltagePerCell?: number;
  designLifeYears?: number;
  temperatureC?: number;
  applicationType?: string;
  loadProfile?: unknown[];
}

interface SourceDataH2Venting {
  calculationType: "h2_venting";
  roomVolume: number;
  batteryChemistry: string;
  chargingCurrent: number;
  ventilationRequirement: number;
  safetyDistance?: number;
}

interface SourceDataAiDesign {
  calculationType: "ai_design";
  conversationSummary: string;
}

interface SourceDataManual {
  calculationType: "manual";
}

type SourceData =
  | SourceDataIeee485
  | SourceDataH2Venting
  | SourceDataAiDesign
  | SourceDataManual
  | SourceDataDcsc;

interface QuoteSourceCardProps {
  sourceType: string;
  sourceDataJson: string | null;
}

function parseSourceData(json: string | null): SourceData | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as SourceData;
  } catch {
    return null;
  }
}

/** EBATT-766: a stored sizing RFQ that lacks its premises says so, never renders blank. */
function PremisesNotRecorded(): React.ReactElement {
  return (
    <p data-testid="rfq-premises-not-recorded" className="mb-2 text-xs text-amber-300">
      {PREMISES_NOT_RECORDED}
    </p>
  );
}

function SourceTypeBadge({ sourceType }: { sourceType: string }): React.ReactElement {
  const labels: Record<string, { label: string; color: string }> = {
    ieee485_calculator: { label: "IEEE 485 Calculator", color: "text-blue-300 bg-blue-500/20" },
    h2_venting_calculator: { label: "H2 Venting Calculator", color: "text-cyan-300 bg-cyan-500/20" },
    ai_design: { label: "AI Design", color: "text-purple-300 bg-purple-500/20" },
    manual: { label: "Manual Entry", color: "text-slate-300 bg-slate-500/20" },
    dcsc_configurator: { label: "DC System Configurator", color: "text-emerald-300 bg-emerald-500/20" },
    equipment_rack: { label: "Equipment rack", color: "text-orange-300 bg-orange-500/20" },
  };
  const style = labels[sourceType] ?? labels.manual;
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${style.color}`}>
      {style.label}
    </span>
  );
}

export default function QuoteSourceCard({ sourceType, sourceDataJson }: QuoteSourceCardProps): React.ReactElement {
  const data = parseSourceData(sourceDataJson);
  // EBATT-766: a sizing source type must carry its premises; say so when it does not.
  const sizing = isSizingSourceType(sourceType);
  const premisesMissing = sizing && !checkSizingPremises(sourceType, data).ok;

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-medium text-slate-300">Source Data</h3>
        <SourceTypeBadge sourceType={sourceType} />
      </div>
      {premisesMissing && <PremisesNotRecorded />}

      {data?.calculationType === "ieee485" && (
        <div className="space-y-3">
          <div className="space-y-1.5">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
              Sizing Inputs
            </h4>
            <DetailRow label="System Voltage" value={`${data.systemVoltage}V`} />
            <DetailRow
              label="Application Type"
              value={data.applicationType ?? "Not provided"}
            />
            <DetailRow label="Chemistry" value={data.chemistry} />
            <DetailRow
              label="Backup Duration"
              value={
                data.durationMinutes != null
                  ? `${data.durationMinutes} min`
                  : "Not provided"
              }
            />
            <DetailRow
              label="End Voltage / Cell"
              value={
                data.endVoltagePerCell != null
                  ? `${data.endVoltagePerCell.toFixed(2)} V/cell`
                  : "Not provided"
              }
            />
            <DetailRow
              label="Design Life"
              value={
                data.designLifeYears != null
                  ? `${data.designLifeYears} years`
                  : "Not provided"
              }
            />
            <DetailRow
              label="Design Temperature"
              value={
                data.temperatureC != null
                  ? `${data.temperatureC}°C`
                  : "Not provided"
              }
            />
            <DetailRow
              label="Load Profile"
              value={
                Array.isArray(data.loadProfile)
                  ? `${data.loadProfile.length} step(s)`
                  : "Not provided"
              }
            />
          </div>
          {(data.requiredCapacityAh != null ||
            data.cellsPerString != null ||
            data.temperatureFactor != null ||
            data.agingFactor != null) && (
            <div className="space-y-1.5 border-t border-slate-700 pt-3">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
                Calculator Output
              </h4>
              {data.requiredCapacityAh != null && (
                <DetailRow
                  label="Required Capacity"
                  value={`${data.requiredCapacityAh} Ah`}
                />
              )}
              {data.cellsPerString != null && (
                <DetailRow
                  label="Cells/String"
                  value={data.cellsPerString}
                />
              )}
              {data.temperatureFactor != null && (
                <DetailRow
                  label="Temperature Factor"
                  value={data.temperatureFactor.toFixed(3)}
                />
              )}
              {data.agingFactor != null && (
                <DetailRow
                  label="Aging Factor"
                  value={data.agingFactor.toFixed(2)}
                />
              )}
            </div>
          )}
        </div>
      )}

      {data?.calculationType === "h2_venting" && (
        <div className="space-y-1.5">
          <DetailRow label="Room Volume" value={`${data.roomVolume} m³`} />
          <DetailRow label="Chemistry" value={data.batteryChemistry} />
          <DetailRow label="Charging Current" value={`${data.chargingCurrent} A`} />
          <DetailRow label="Ventilation Req." value={`${data.ventilationRequirement} m³/h`} />
        </div>
      )}

      {data?.calculationType === "dcsc_configurator" && <DcscSourceDetails data={data} />}

      {data?.calculationType === "ai_design" && (
        <div className="text-sm text-slate-300">
          <p className="line-clamp-3">{data.conversationSummary}</p>
        </div>
      )}

      {((!data && !sizing) || data?.calculationType === "manual") && (
        <p className="text-sm text-slate-400">Manually entered quote request.</p>
      )}
    </div>
  );
}
