"use client";

/**
 * LogisticsCard — Chat card for calculateShippingLogistics AI tool.
 * Three conditional sections: Hazmat (amber), Containerization (blue), Landed Cost (green).
 */
import React from "react";
import dynamic from "next/dynamic";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { formatDutyRate, formatVatRate } from "@/lib/logistics/hs-codes";

export interface HazmatOutput {
  unNumber: string;
  properShippingName: string;
  hazardClass: string;
  packingGroup: string | null;
  requiredLabels: string[];
  requiredDocuments: string[];
  specialProvisions: string[];
}

export interface ContainerizationOutput {
  containerType: string;
  batteriesPerPallet: number;
  stackingLevels: number;
  palletsRequired: number;
  containersRequired: number;
  totalBatteriesLoaded: number;
  volumeUtilizationPercent: number;
  weightUtilizationPercent: number;
  palletsPerContainer: number;
  wastedCapacity: number;
}

export interface LandedCostLineItemOutput {
  component: string;
  amount: number | null;
  description: string;
}

export interface LandedCostOutput {
  lineItems: LandedCostLineItemOutput[];
  totalLandedCostUsd: number | null;
  currency: string;
  hsCode: string;
  dutyRatePercent: number;
  taxRatePercent: number;
  disclaimer: string;
}

export interface LogisticsOutput {
  hazmat: HazmatOutput;
  containerization: ContainerizationOutput;
  landedCost?: LandedCostOutput;
  inputSummary?: {
    chemistry: string;
    batteryWeightKg: number;
    quantity: number;
    batteryDimensions: { lengthMm: number; widthMm: number; heightMm: number };
    transportMode: string;
    originCountry?: string;
    destinationCountry?: string;
  };
}

const LogisticsReportDownload = dynamic(
  () => import('./LogisticsReportDownload'),
  { ssr: false }
);

function UtilizationBar({ label, percent }: { label: string; percent: number }): React.ReactElement {
  const clamped = Math.min(100, Math.max(0, percent));
  const color = clamped > 85 ? "bg-[--ok]" : clamped > 60 ? "bg-[--rim]" : "bg-[--warn]";
  return (
    <div className="mb-1">
      <div className="flex justify-between text-xs text-[--ink-2] mb-0.5">
        <span>{label}</span>
        <span>{percent.toFixed(1)}%</span>
      </div>
      <div className="h-2 bg-[--bg-near] rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${clamped}%` }} />
      </div>
    </div>
  );
}

/** USD to the cent; an em dash for a line the engine could not estimate (matches the PDF). */
function formatUsd(amount: number | null): string {
  if (amount == null) return '—';
  return `$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function LogisticsCard({ data }: { data: LogisticsOutput }): React.ReactElement {
  const { hazmat, containerization, landedCost } = data;

  return (
    <ToolCardShell toolName="calculateShippingLogistics" status="warn">
      <div className="space-y-3">
        {/* Hazmat Section */}
        <div className="rounded-lg border border-[--warn]/50 bg-[--warn]/10 p-3">
          <h4 className="text-sm font-semibold text-[--warn] mb-2">Hazmat Classification</h4>
          <div className="flex flex-wrap gap-2 mb-2">
            <span className="inline-block px-2 py-0.5 rounded text-xs font-mono font-bold bg-[--warn]/10 text-[--warn] border border-[--warn]/60">
              {hazmat.unNumber}
            </span>
            <span className="inline-block px-2 py-0.5 rounded text-xs bg-[--bg-near] text-[--ink-2]">
              Class {hazmat.hazardClass}
            </span>
            {hazmat.packingGroup && (
              <span className="inline-block px-2 py-0.5 rounded text-xs bg-[--bg-near] text-[--ink-2]">
                PG {hazmat.packingGroup}
              </span>
            )}
          </div>
          <p className="text-xs text-[--ink-2] mb-2">{hazmat.properShippingName}</p>
          {hazmat.requiredLabels.length > 0 && (
            <div className="mb-1">
              <span className="text-xs text-[--ink-2]">Labels: </span>
              <span className="text-xs text-[--ink-2]">{hazmat.requiredLabels.join(', ')}</span>
            </div>
          )}
          {hazmat.requiredDocuments.length > 0 && (
            <div>
              <span className="text-xs text-[--ink-2]">Documents: </span>
              <span className="text-xs text-[--ink-2]">{hazmat.requiredDocuments.join(', ')}</span>
            </div>
          )}
        </div>

        {/* Containerization Section */}
        <div className="rounded-lg border border-[--rim]/50 bg-[--rim]/10 p-3">
          <h4 className="text-sm font-semibold text-[--rim] mb-2">Containerization</h4>
          <div className="flex flex-wrap gap-2 mb-2">
            <span className="inline-block px-2 py-0.5 rounded text-xs font-mono bg-[--rim]/10 text-[--rim] border border-[--rim]/60">
              {containerization.containerType}
            </span>
            <span className="inline-block px-2 py-0.5 rounded text-xs bg-[--bg-near] text-[--ink-2]">
              {containerization.containersRequired} container{containerization.containersRequired !== 1 ? 's' : ''}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs mb-2">
            <span className="text-[--ink-2]">Batteries/pallet</span>
            <span className="text-[--ink-2]">{containerization.batteriesPerPallet}</span>
            <span className="text-[--ink-2]">Stacking levels</span>
            <span className="text-[--ink-2]">{containerization.stackingLevels}</span>
            <span className="text-[--ink-2]">Pallets required</span>
            <span className="text-[--ink-2]">{containerization.palletsRequired}</span>
            <span className="text-[--ink-2]">Pallets/container</span>
            <span className="text-[--ink-2]">{containerization.palletsPerContainer}</span>
            <span className="text-[--ink-2]">Total loaded</span>
            <span className="text-[--ink-2]">{containerization.totalBatteriesLoaded}</span>
            {containerization.wastedCapacity > 0 && (
              <>
                <span className="text-[--ink-2]">Wasted capacity</span>
                <span className="text-[--warn]">{containerization.wastedCapacity} batteries</span>
              </>
            )}
          </div>
          <UtilizationBar label="Volume" percent={containerization.volumeUtilizationPercent} />
          <UtilizationBar label="Weight" percent={containerization.weightUtilizationPercent} />
        </div>

        {/* Landed Cost Section (conditional) */}
        {landedCost && (
          <div className="rounded-lg border border-[--ok]/50 bg-[--ok]/10 p-3">
            <h4 className="text-sm font-semibold text-[--ok] mb-2">Landed Cost Estimate</h4>
            <div className="flex flex-wrap gap-2 mb-2 text-xs">
              <span className="inline-block px-2 py-0.5 rounded bg-[--bg-near] text-[--ink-2]">
                HS {landedCost.hsCode}
              </span>
              <span className="inline-block px-2 py-0.5 rounded bg-[--bg-near] text-[--ink-2]">
                {`Duty ${formatDutyRate(landedCost.dutyRatePercent, data.inputSummary?.destinationCountry)}`}
              </span>
              <span className="inline-block px-2 py-0.5 rounded bg-[--bg-near] text-[--ink-2]">
                {`Tax ${formatVatRate(landedCost.taxRatePercent, data.inputSummary?.destinationCountry)}`}
              </span>
            </div>
            <table className="w-full text-xs mb-2">
              <thead>
                <tr className="text-[--ink-2] border-b border-rim-hair">
                  <th className="text-left py-1 font-normal">Component</th>
                  <th className="text-right py-1 font-normal">Amount</th>
                </tr>
              </thead>
              <tbody>
                {landedCost.lineItems.map((item, idx) => (
                  <tr key={idx} className="border-b border-rim-hair">
                    <td className="py-1 text-[--ink-2]" title={item.description}>{item.component}</td>
                    <td className="py-1 text-right text-[--ink-2]">{formatUsd(item.amount)}</td>
                  </tr>
                ))}
                <tr className="font-semibold">
                  <td className="py-1 text-[--ok]">Total landed cost</td>
                  <td className="py-1 text-right text-[--ok]">{formatUsd(landedCost.totalLandedCostUsd)}</td>
                </tr>
              </tbody>
            </table>
            <p className="text-xs text-[--ink-2] italic">{landedCost.disclaimer}</p>
          </div>
        )}

        {/* Download Report (conditional on inputSummary presence) */}
        {data.inputSummary && (
          <LogisticsReportDownload
            result={data}
            inputSummary={data.inputSummary}
          />
        )}
      </div>
    </ToolCardShell>
  );
}
