"use client";

import React, { useState } from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";

/** Extracted battery from AI tool output. */
export interface ExtractedBattery {
  model_name: string;
  chemistry: string;
  nominal_voltage: number;
  nominal_capacity_ah: number;
  product_range?: string;
  cell_count?: number;
  weight_kg?: number;
  length_mm?: number;
  width_mm?: number;
  height_mm?: number;
  design_life_years?: number;
}

/** Extracted discharge rate from AI tool output. */
export interface ExtractedDischargeRate {
  model_name: string;
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

/** Output shape for extractUserBatteryData tool. */
export interface UserBatteryExtractionOutput {
  extractionId: string;
  manufacturer: { name: string; country?: string; website_url?: string } | string;
  batteries: ExtractedBattery[];
  dischargeRates: ExtractedDischargeRate[];
  confidence: number;
  warnings: string[];
  message: string;
}

/** Output shape for listUserBatteries tool. */
export interface UserBatteryListOutput {
  batteries: {
    id: string;
    manufacturer: string | null;
    modelName: string;
    chemistry: string;
    nominalVoltage: number;
    capacityAh: number;
    createdAt: number;
  }[];
  total: number;
  message: string;
}

/** Confidence level color mapping. */
export function getConfidenceColor(confidence: number): string {
  if (confidence >= 0.8) return "text-[--ok]";
  if (confidence >= 0.5) return "text-[--warn]";
  return "text-[--fault]";
}

/** Format confidence as percentage. */
export function formatConfidence(confidence: number): string {
  return `${Math.round(confidence * 100)}%`;
}

/** Extract manufacturer name string from either object or string shape. */
export function getManufacturerName(
  manufacturer: { name: string } | string | undefined | null,
): string {
  if (!manufacturer) return "Unknown";
  if (typeof manufacturer === "string") return manufacturer;
  return manufacturer.name ?? "Unknown";
}

/** Shape of a Zod issue (subset we rely on). */
export interface ZodIssueLike {
  path: (string | number)[];
  message: string;
  code?: string;
}

/**
 * Format Zod issues from the confirm endpoint into human-readable lines.
 * Battery-targeted issues are rendered as `Battery '<model_name>': <field> — <message>`,
 * falling back to `battery #<N>` when the model_name is blank/missing. Returns []
 * defensively when `issues` is not a real array.
 */
export function formatZodIssues(
  issues: unknown,
  batteries: ExtractedBattery[],
): string[] {
  if (!Array.isArray(issues)) return [];
  const out: string[] = [];
  for (const raw of issues) {
    if (!raw || typeof raw !== "object") continue;
    const issue = raw as Partial<ZodIssueLike>;
    const path = Array.isArray(issue.path) ? issue.path : [];
    const message = typeof issue.message === "string" ? issue.message : "Invalid";

    if (path[0] === "batteries" && typeof path[1] === "number") {
      const idx = path[1];
      const battery = batteries[idx];
      const rawName = battery?.model_name;
      const name =
        typeof rawName === "string" && rawName.trim().length > 0
          ? rawName
          : `battery #${idx + 1}`;
      const fieldSegments = path.slice(2).filter((s) => typeof s === "string") as string[];
      const field = fieldSegments[fieldSegments.length - 1] ?? "field";
      out.push(`Battery '${name}': ${field} — ${message}`);
    } else {
      const joined = path.map((s) => String(s)).join(".");
      out.push(`${joined || "(root)"}: ${message}`);
    }
  }
  return out;
}

function isPositiveFiniteNumber(v: unknown): boolean {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

function isNonEmptyString(v: unknown): boolean {
  return typeof v === "string" && v.length > 0;
}

/**
 * Pre-validate an extraction client-side against the four required per-battery
 * fields mirrored from confirmExtractionSchema. Returns human-readable messages
 * in the same format as formatZodIssues so the warning banner and error banner
 * can share rendering.
 */
export function validateExtractionClientSide(
  data: UserBatteryExtractionOutput,
): string[] {
  const out: string[] = [];
  const batteries = Array.isArray(data?.batteries) ? data.batteries : [];
  if (batteries.length === 0) {
    out.push("batteries: at least one battery required");
    return out;
  }

  const requiredStringFields: (keyof ExtractedBattery)[] = ["model_name", "chemistry"];
  const requiredNumberFields: (keyof ExtractedBattery)[] = [
    "nominal_voltage",
    "nominal_capacity_ah",
  ];

  batteries.forEach((battery, idx) => {
    const rawName = battery?.model_name;
    const name =
      typeof rawName === "string" && rawName.trim().length > 0
        ? rawName
        : `battery #${idx + 1}`;
    for (const field of requiredStringFields) {
      if (!isNonEmptyString(battery?.[field])) {
        out.push(`Battery '${name}': ${String(field)} — Required`);
      }
    }
    for (const field of requiredNumberFields) {
      if (!isPositiveFiniteNumber(battery?.[field])) {
        out.push(`Battery '${name}': ${String(field)} — Required`);
      }
    }
  });

  return out;
}

type CardState = "review" | "confirming" | "confirmed" | "discarded" | "error";

export function UserBatteryExtractionCard({
  data,
}: {
  data: UserBatteryExtractionOutput;
}): React.ReactElement {
  const [state, setState] = useState<CardState>("review");
  const [savedCount, setSavedCount] = useState(0);
  const [saveWarnings, setSaveWarnings] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const [errorIssues, setErrorIssues] = useState<string[]>([]);

  const clientIssues = validateExtractionClientSide(data);

  const handleConfirm = async (): Promise<void> => {
    setState("confirming");
    try {
      const response = await fetch("/api/v1/user-batteries/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          extractionId: data.extractionId,
          manufacturer: getManufacturerName(data.manufacturer),
          batteries: data.batteries,
          dischargeRates: data.dischargeRates,
        }),
      });

      if (!response.ok) {
        const err = await response
          .json()
          .catch(() => ({ error: { message: "Confirmation failed" } }));
        setErrorMessage(err?.error?.message ?? `Confirmation failed (${response.status})`);
        setErrorIssues(formatZodIssues(err?.error?.details?.issues, data.batteries));
        setState("error");
        return;
      }

      const result = await response.json();
      setSavedCount(result?.result?.savedCount ?? data.batteries.length);
      const nextWarnings = result?.result?.warnings;
      setSaveWarnings(Array.isArray(nextWarnings) ? nextWarnings : []);
      setState("confirmed");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Network error");
      setErrorIssues([]);
      setState("error");
    }
  };

  const handleDiscard = (): void => {
    setState("discarded");
  };

  // Confirmed state
  if (state === "confirmed") {
    return (
      <ToolCardShell toolName="extractUserBatteryData" status="ok">
      <div className="my-2 rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3">
        <div className="text-sm font-medium text-[--ok]">
          {savedCount} battery model(s) saved to your collection
        </div>
        <div className="mt-1 text-xs text-[--ok]/70">
          You can view them via &quot;My Batteries&quot; or ask me to list your batteries.
        </div>
        {saveWarnings.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-[--warn]/80">
            {saveWarnings.map((warning, i) => (
              <li key={i}>{warning}</li>
            ))}
          </ul>
        )}
      </div>
      </ToolCardShell>
    );
  }

  // Discarded state
  if (state === "discarded") {
    return (
      <ToolCardShell toolName="extractUserBatteryData" status="ok">
      <div className="my-2 rounded-lg border border-[--ink-2]/30 bg-[--bg-near]/50 p-3">
        <div className="text-sm text-[--ink-2]">Extraction discarded. You can upload another PDF to try again.</div>
      </div>
      </ToolCardShell>
    );
  }

  // Error state
  if (state === "error") {
    return (
      <ToolCardShell toolName="extractUserBatteryData" status="fault">
      <div className="my-2 rounded-lg border border-[--fault]/30 bg-[--fault]/10 p-3">
        <div className="text-sm font-medium text-[--fault]">Confirmation failed</div>
        <div className="mt-1 text-xs text-[--fault]/70">{errorMessage}</div>
        {errorIssues.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-[--fault]/70">
            {errorIssues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex gap-2">
          <button
            onClick={handleConfirm}
            className="rounded bg-[--ok] px-3 py-1 text-xs text-white hover:bg-[--ok]/80"
          >
            Retry
          </button>
          <button
            onClick={handleDiscard}
            className="rounded bg-[--bg-near] px-3 py-1 text-xs text-[--ink-2] hover:bg-[--bg-near]/80"
          >
            Discard
          </button>
        </div>
      </div>
      </ToolCardShell>
    );
  }

  // Review state (default)
  return (
    <ToolCardShell toolName="extractUserBatteryData" status="ok">
    <div className="my-2 rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-[--ok]">
          Extracted Battery Data
        </span>
        <span className={`text-xs ${getConfidenceColor(data.confidence)}`}>
          Confidence: {formatConfidence(data.confidence)}
        </span>
      </div>

      <div className="mb-1 text-xs text-[--ok]/70">
        Manufacturer: {getManufacturerName(data.manufacturer)}
      </div>

      {/* Battery table */}
      <div className="mb-2 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="border-b border-[--rim]/20 text-left text-[--ok]/70">
              <th className="px-1 py-1">Model</th>
              <th className="px-1 py-1">Chemistry</th>
              <th className="px-1 py-1">Voltage</th>
              <th className="px-1 py-1">Capacity</th>
              <th className="px-1 py-1">Weight</th>
            </tr>
          </thead>
          <tbody>
            {data.batteries.map((bat, i) => (
              <tr key={i} className="border-b border-[--bg-near]/50">
                <td className="px-1 py-1 text-[--ink]">{bat.model_name}</td>
                <td className="px-1 py-1 text-[--ink-2]">{bat.chemistry}</td>
                <td className="px-1 py-1 text-[--ink-2]">{bat.nominal_voltage}V</td>
                <td className="px-1 py-1 text-[--ink-2]">{bat.nominal_capacity_ah}Ah</td>
                <td className="px-1 py-1 text-[--ink-2]">
                  {bat.weight_kg ? `${bat.weight_kg}kg` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Discharge rates summary */}
      {data.dischargeRates.length > 0 && (
        <div className="mb-2 text-xs text-[--ok]/70">
          {data.dischargeRates.length} discharge rate data point(s) extracted
        </div>
      )}

      {/* Warnings */}
      {data.warnings.length > 0 && (
        <div className="mb-2 space-y-0.5">
          {data.warnings.map((w, i) => (
            <div key={i} className="text-xs text-[--warn]">⚠ {w}</div>
          ))}
        </div>
      )}

      {/* Client-side validation warning */}
      {clientIssues.length > 0 && (
        <div className="mb-2 rounded border border-[--warn]/40 bg-[--warn]/10 p-2">
          <div className="text-xs font-medium text-[--warn]">Missing required fields</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-5 text-xs text-[--warn]/70">
            {clientIssues.map((issue, i) => (
              <li key={i}>{issue}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Action buttons */}
      <div className="flex gap-2">
        <button
          onClick={handleConfirm}
          disabled={state === "confirming" || clientIssues.length > 0}
          title={
            clientIssues.length > 0
              ? "Re-run the extraction — some required fields are missing."
              : undefined
          }
          className="rounded bg-[--ok] px-3 py-1.5 text-xs font-medium text-white hover:bg-[--ok]/80 disabled:cursor-wait disabled:opacity-50"
        >
          {state === "confirming" ? "Saving…" : "Confirm & Save"}
        </button>
        <button
          onClick={handleDiscard}
          disabled={state === "confirming"}
          className="rounded bg-[--bg-near] px-3 py-1.5 text-xs text-[--ink-2] hover:bg-[--bg-near]/80 disabled:opacity-50"
        >
          Discard
        </button>
      </div>
    </div>
    </ToolCardShell>
  );
}

export function UserBatteryListCard({
  data,
}: {
  data: UserBatteryListOutput;
}): React.ReactElement {
  if (data.batteries.length === 0) {
    return (
      <ToolCardShell toolName="listUserBatteries" status="ok">
      <div className="my-2 rounded-lg border border-[--ink-2]/30 bg-[--bg-near]/50 p-3">
        <div className="text-sm text-[--ink-2]">{data.message}</div>
      </div>
      </ToolCardShell>
    );
  }

  return (
    <ToolCardShell toolName="listUserBatteries" status="ok">
    <div className="my-2 rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-[--ok]">Your Batteries</span>
        <span className="text-xs text-[--ink-2]">{data.total} total</span>
      </div>
      <div className="space-y-1.5">
        {data.batteries.map((bat) => (
          <div
            key={bat.id}
            className="flex items-center justify-between rounded border border-[--rim]/20 bg-[--bg-near]/50 px-2 py-1.5"
          >
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium text-[--ink]">
                {bat.modelName}
              </div>
              <div className="flex items-center gap-2 text-xs text-[--ink-2]">
                {bat.manufacturer && <span>{bat.manufacturer}</span>}
                <span>{bat.chemistry}</span>
                <span>{bat.nominalVoltage}V</span>
                <span>{bat.capacityAh}Ah</span>
              </div>
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2 text-xs text-[--ok]/70">{data.message}</div>
    </div>
    </ToolCardShell>
  );
}
