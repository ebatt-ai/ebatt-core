"use client";

/**
 * MechanicalOptimizationCard — Chat card for optimizeMechanicalLayout AI tool.
 * Shows 3 packing profiles (tight/optimal/generous) with compliance status.
 *
 * EBATT-055 Sprint 4.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

interface ProfileOutput {
  mode: string;
  cabinetName: string;
  cabinetsRequired: number;
  blocksPerCabinet: number;
  cabinetFootprintMeters: { width: number; depth: number; height: number };
  roomCompliant: boolean;
  roomWarnings: string[];
  fallbackAttempts: number;
  failedCabinets: string[];
}

export interface MechanicalOptimizationOutput {
  success: boolean;
  profiles?: ProfileOutput[];
  bestProfileMode?: string | null;
  candidateCabinetsEvaluated?: number;
  validationMode?: string;
  processingTimeMs?: number;
  error?: string;
}

function ComplianceBadge({ compliant }: { compliant: boolean }): React.ReactElement {
  return compliant ? (
    <span className="inline-flex items-center rounded-full bg-[--ok]/15 px-2 py-0.5 text-xs font-medium text-[--ok]">
      Compliant
    </span>
  ) : (
    <span className="inline-flex items-center rounded-full bg-[--fault]/15 px-2 py-0.5 text-xs font-medium text-[--fault]">
      Non-compliant
    </span>
  );
}

function ProfileRow({
  profile,
  isBest,
}: {
  profile: ProfileOutput;
  isBest: boolean;
}): React.ReactElement {
  const modeLabel = profile.mode.charAt(0).toUpperCase() + profile.mode.slice(1);
  const fp = profile.cabinetFootprintMeters;

  return (
    <div
      className={`rounded-lg border p-3 ${
        isBest
          ? "border-[--rim]/30 bg-[--rim]/10"
          : "border-rim-hair bg-[--bg-near]"
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-medium text-sm text-[--ink-bright]">{modeLabel}</span>
          {isBest && (
            <span className="text-xs font-medium text-[--rim] bg-[--rim]/15 rounded px-1.5 py-0.5">
              Recommended
            </span>
          )}
        </div>
        <ComplianceBadge compliant={profile.roomCompliant} />
      </div>

      <div className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-[--ink-2]">
        <div>Cabinet: <span className="text-[--ink-bright]">{profile.cabinetName}</span></div>
        <div>Count: <span className="text-[--ink-bright]">{profile.cabinetsRequired}</span></div>
        <div>Blocks/cabinet: <span className="text-[--ink-bright]">{profile.blocksPerCabinet}</span></div>
        <div>
          Footprint: <span className="text-[--ink-bright]">
            {fp.width.toFixed(2)} x {fp.depth.toFixed(2)} x {fp.height.toFixed(2)}m
          </span>
        </div>
      </div>

      {profile.fallbackAttempts > 0 && (
        <p className="mt-1.5 text-xs text-[--warn]">
          Auto-resolved after {profile.fallbackAttempts} fallback attempt{profile.fallbackAttempts > 1 ? "s" : ""}
        </p>
      )}

      {!profile.roomCompliant && profile.roomWarnings.length > 0 && (
        <ul className="mt-1.5 space-y-0.5">
          {profile.roomWarnings.map((w, i) => (
            <li key={i} className="text-xs text-[--fault]">{w}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MechanicalOptimizationCard({
  data,
}: {
  data: MechanicalOptimizationOutput;
}): React.ReactElement {
  if (!data.success || !data.profiles) {
    return (
      <ToolCardShell toolName="optimizeMechanicalLayout" status="fault">
        <p className="text-sm font-medium text-[--fault]">Mechanical Optimization Failed</p>
        <p className="mt-1 text-xs text-[--fault]">{data.error ?? "Unknown error"}</p>
      </ToolCardShell>
    );
  }

  const hasAnyCompliant = data.profiles.some((p) => p.roomCompliant);

  return (
    <ToolCardShell toolName="optimizeMechanicalLayout" status={hasAnyCompliant ? "ok" : "warn"}>
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[--ink-bright]">Mechanical Layout Optimization</h3>
          {data.processingTimeMs != null && (
            <span className="text-xs text-[--ink-2]">{data.processingTimeMs}ms</span>
          )}
        </div>

        <div className="space-y-2">
          {data.profiles.map((profile) => (
            <ProfileRow
              key={profile.mode}
              profile={profile}
              isBest={profile.mode === data.bestProfileMode}
            />
          ))}
        </div>

        <div className="flex items-center justify-between text-xs text-[--ink-2]">
          <span>{data.candidateCabinetsEvaluated} cabinets evaluated</span>
          <span>Mode: {data.validationMode}</span>
        </div>

        {!hasAnyCompliant && (
          <p className="text-xs text-[--warn] bg-[--warn]/10 rounded p-2">
            No profiles are room-compliant. Consider larger room dimensions or fewer batteries.
          </p>
        )}
      </div>
    </ToolCardShell>
  );
}
