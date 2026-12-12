"use client";

/**
 * Room Layout Designer — interactive 2D floor plan visualization.
 * Users enter room and battery dimensions, call the optimize API,
 * and see battery positions, clearance zones, and compliance indicators.
 */
import React, { useState, useCallback, useEffect } from "react";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { Loader2, AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";
import RoomLayoutSVG from "@/components/spatial/RoomLayoutSVG";
import type { LayoutOptimizationResult, LayoutCandidate } from "@/lib/spatial/types";
import { ScoreBar } from "@/components/shared/ScoreBar";
import BatteryReviewStatusLine from "@/components/batteries/BatteryReviewStatusLine";
import { useProjectContext } from "@/hooks/useProjectContext";
import { useSaveAiDeliverable } from "@/hooks/useSaveAiDeliverable";
import FloorPlanPDF from "@/components/tools/FloorPlanPDF";
import type { SharedReportMetadata } from "@/lib/reports/types";
import {
  hydrateRoomLayoutFromProject,
  buildRoomLayoutPatch,
} from "@/lib/project-context/calculator-hydrate";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
import DeprecationBanner from "@/components/layout/DeprecationBanner";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

/**
 * Subset of BatteryRow used for the read-only "From selected battery" card.
 * Dimensions are in millimetres on the API; we convert to metres in the form.
 */
interface SelectedBatterySummary {
  manufacturer: string;
  model_name: string;
  widthM: number;
  depthM: number;
  heightM: number;
}

// Floor plan PDF download (EBATT-045 Sprint 1)
const FloorPlanDownload = dynamic(
  () => import("@/components/tools/FloorPlanDownload"),
  { ssr: false },
);

/** Voltage options for the select input. */
const VOLTAGE_OPTIONS = [24, 48, 108, 125, 250, 480] as const;


interface FormState {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  batteryWidth: string;
  batteryDepth: string;
  batteryHeight: string;
  batteryCount: string;
  systemVoltage: number;
}

const INITIAL_FORM: FormState = {
  roomLength: "10",
  roomWidth: "6",
  roomHeight: "3",
  batteryWidth: "0.6",
  batteryDepth: "0.4",
  batteryHeight: "0.2",
  batteryCount: "10",
  systemVoltage: 125,
};

/** Read URL search params and return form overrides (if any). */
function parsePrefillParams(params: URLSearchParams): Partial<FormState> | null {
  const overrides: Partial<FormState> = {};
  let hasAny = false;
  const stringFields: (keyof FormState)[] = [
    "roomLength", "roomWidth", "roomHeight",
    "batteryWidth", "batteryDepth", "batteryHeight", "batteryCount",
  ];
  for (const field of stringFields) {
    const val = params.get(field);
    if (val && !isNaN(parseFloat(val))) {
      overrides[field] = val as string & number;
      hasAny = true;
    }
  }
  const voltage = params.get("systemVoltage");
  if (voltage) {
    const v = parseInt(voltage, 10);
    if (VOLTAGE_OPTIONS.includes(v as (typeof VOLTAGE_OPTIONS)[number])) {
      overrides.systemVoltage = v;
      hasAny = true;
    }
  }
  return hasAny ? overrides : null;
}

export default function RoomLayoutClient(): React.ReactElement {
  const { project, patchContext, advanceStage } = useProjectContext();
  const { saveDeliverable: saveFloor, saving: savingFloor } = useSaveAiDeliverable();
  const [floorSaveState, setFloorSaveState] = useState<
    | { kind: "idle" }
    | { kind: "saved"; docNumber: string; revisionLetter: string }
    | { kind: "error"; message: string }
  >({ kind: "idle" });
  const searchParams = useSearchParams();
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [result, setResult] = useState<LayoutOptimizationResult | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [violationsOpen, setViolationsOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [selectedBatteryRow, setSelectedBatteryRow] =
    useState<SelectedBatterySummary | null>(null);
  // EBATT-223 Sprint 3: Confirm-layout flag drives the NextStepCard render.
  const [confirmed, setConfirmed] = useState(false);

  // Pre-fill form from URL query params or sessionStorage (AI chat → room layout bridge)
  useEffect(() => {
    // Priority 1: URL query params (existing behavior)
    const overrides = parsePrefillParams(searchParams);
    if (overrides) {
      setForm((prev) => ({ ...prev, ...overrides }));
      setHydrated(true); // URL prefill wins; skip ProjectContext hydration
      return;
    }
    // Priority 2: sessionStorage fallback (BUG-FIX-14 — handles AI suggestNextActions links without params)
    try {
      const stored = sessionStorage.getItem("ebatt:layout-prefill");
      if (!stored) return;
      const data = JSON.parse(stored) as Record<string, unknown>;
      // Expire after 30 minutes
      if (typeof data.savedAt === "number" && Date.now() - data.savedAt > 30 * 60 * 1000) {
        sessionStorage.removeItem("ebatt:layout-prefill");
        return;
      }
      const synthetic = new URLSearchParams();
      const room = data.room as Record<string, unknown> | undefined;
      if (room?.length) synthetic.set("roomLength", String(room.length));
      if (room?.width) synthetic.set("roomWidth", String(room.width));
      if (room?.height) synthetic.set("roomHeight", String(room.height));
      if (data.batteryWidth) synthetic.set("batteryWidth", String(data.batteryWidth));
      if (data.batteryDepth) synthetic.set("batteryDepth", String(data.batteryDepth));
      if (data.batteryHeight) synthetic.set("batteryHeight", String(data.batteryHeight));
      if (data.batteryCount) synthetic.set("batteryCount", String(data.batteryCount));
      if (data.systemVoltage) synthetic.set("systemVoltage", String(data.systemVoltage));
      const ssOverrides = parsePrefillParams(synthetic);
      if (ssOverrides) {
        setForm((prev) => ({ ...prev, ...ssOverrides }));
        setHydrated(true); // sessionStorage prefill wins; skip ProjectContext hydration
      }
      sessionStorage.removeItem("ebatt:layout-prefill");
    } catch { /* sessionStorage unavailable — no-op */ }
  }, [searchParams]);

  // ProjectContext hydration — runs once when `project` first becomes non-null.
  // URL / sessionStorage prefill wins (marks hydrated=true above).
  useEffect(() => {
    if (hydrated || !project) return;
    const h = hydrateRoomLayoutFromProject(project, {
      roomLength: INITIAL_FORM.roomLength,
      roomWidth: INITIAL_FORM.roomWidth,
      roomHeight: INITIAL_FORM.roomHeight,
      cabinetCount: null,
      batteryId: null,
    });
    setForm((f) => ({
      ...f,
      roomLength: h.roomLength,
      roomWidth: h.roomWidth,
      roomHeight: h.roomHeight,
      batteryCount: h.cabinetCount != null ? String(h.cabinetCount) : f.batteryCount,
    }));
    setHydrated(true);
  }, [project, hydrated]);

  // Battery-row fetch: when selectedBattery.batteryId changes, fetch the row
  // and hydrate batteryWidth/batteryDepth/batteryHeight (converting mm → m).
  // Envelope (verified 2026-04-17 via src/app/api/v1/batteries/[id]/route.ts):
  //   { success, result: { battery: BatteryRow, discharge_rates }, metadata }
  // BatteryRow.dimensions = { length_mm, width_mm, height_mm } — MILLIMETRES.
  useEffect(() => {
    const id = project?.selectedBattery?.batteryId;
    if (!id) {
      setSelectedBatteryRow(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/v1/batteries/${encodeURIComponent(id)}`, {
      cache: "no-store",
      credentials: "same-origin",
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.success) return;
        const battery = data?.result?.battery as
          | {
              manufacturer?: string;
              model_name?: string;
              dimensions?: { length_mm?: number; width_mm?: number; height_mm?: number };
            }
          | null;
        if (!battery?.dimensions) return;
        const widthM = (battery.dimensions.width_mm ?? 0) / 1000;
        const depthM = (battery.dimensions.length_mm ?? 0) / 1000;
        const heightM = (battery.dimensions.height_mm ?? 0) / 1000;
        setSelectedBatteryRow({
          manufacturer: battery.manufacturer ?? "",
          model_name: battery.model_name ?? "",
          widthM,
          depthM,
          heightM,
        });
        setForm((f) => ({
          ...f,
          batteryWidth: widthM > 0 ? String(widthM) : f.batteryWidth,
          batteryDepth: depthM > 0 ? String(depthM) : f.batteryDepth,
          batteryHeight: heightM > 0 ? String(heightM) : f.batteryHeight,
        }));
      })
      .catch((err) => {
        console.warn(
          `[room-layout] battery fetch failed for id=${id}:`,
          err instanceof Error ? err.message : err,
        );
      });
    return () => {
      cancelled = true;
    };
  }, [project?.selectedBattery?.batteryId]);

  const updateField = useCallback((field: keyof FormState, value: string | number): void => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);

  /**
   * Writes the selected candidate's placements + clearance back to the active
   * project. Candidate shape (LayoutCandidate) uses `positions` and
   * `violations` + `isValid` — ProjectContext stores both as `unknown`, so the
   * pass-through is type-safe.
   */
  const writeCandidateToProject = useCallback(
    (candidate: LayoutCandidate): void => {
      if (!project) return;
      const patch = buildRoomLayoutPatch({
        roomDimensions: {
          lengthM: parseFloat(form.roomLength) || null,
          widthM: parseFloat(form.roomWidth) || null,
          heightM: parseFloat(form.roomHeight) || null,
        },
        cabinetPlacements: candidate.positions,
        clearanceValidation: {
          isValid: candidate.isValid,
          violations: candidate.violations,
          scores: candidate.scores,
          arrangement: candidate.arrangement,
          rackCount: candidate.rackCount,
        },
        priorStage: project.stage,
      });
      void patchContext(patch).catch((err) => {
        console.warn(
          "[room-layout] patchContext failed:",
          err instanceof Error ? err.message : err,
        );
      });
    },
    [project, form.roomLength, form.roomWidth, form.roomHeight, patchContext],
  );

  const onSelectCandidate = useCallback(
    (index: number): void => {
      setSelectedIndex(index);
      const candidate = result?.candidates[index];
      if (candidate) writeCandidateToProject(candidate);
    },
    [result, writeCandidateToProject],
  );

  /**
   * EBATT-223 Sprint 3: explicit "Confirm layout" CTA (separate from the
   * per-select draft writes). Re-runs the same buildRoomLayoutPatch flow,
   * awaits patchContext, then advanceStage(9). The provider's Math.max
   * early-return makes the advance a no-op when stage is already ≥9.
   */
  const handleConfirmLayout = useCallback(
    async (): Promise<void> => {
      if (!project || !result) return;
      const candidate = result.candidates[selectedIndex];
      if (!candidate) return;
      const patch = buildRoomLayoutPatch({
        roomDimensions: {
          lengthM: parseFloat(form.roomLength) || null,
          widthM: parseFloat(form.roomWidth) || null,
          heightM: parseFloat(form.roomHeight) || null,
        },
        cabinetPlacements: candidate.positions,
        clearanceValidation: {
          isValid: candidate.isValid,
          violations: candidate.violations,
          scores: candidate.scores,
          arrangement: candidate.arrangement,
          rackCount: candidate.rackCount,
        },
        priorStage: project.stage,
      });
      await patchContext(patch);
      await advanceStage(9);
      setConfirmed(true);
    },
    [project, result, selectedIndex, form.roomLength, form.roomWidth, form.roomHeight, patchContext, advanceStage],
  );

  const handleOptimize = useCallback(async (): Promise<void> => {
    setError(null);
    setLoading(true);
    setResult(null);
    setSelectedIndex(0);

    const roomLength = parseFloat(form.roomLength);
    const roomWidth = parseFloat(form.roomWidth);
    const roomHeight = parseFloat(form.roomHeight);
    const batteryWidth = parseFloat(form.batteryWidth);
    const batteryDepth = parseFloat(form.batteryDepth);
    const batteryHeight = parseFloat(form.batteryHeight);
    const batteryCount = parseInt(form.batteryCount, 10);

    if ([roomLength, roomWidth, roomHeight, batteryWidth, batteryDepth, batteryHeight].some((v) => isNaN(v) || v <= 0)) {
      setError("All dimensions must be positive numbers.");
      setLoading(false);
      return;
    }
    if (isNaN(batteryCount) || batteryCount < 1 || batteryCount > MAX_DESIGN_BATTERY_COUNT) {
      setError(`Battery count must be between 1 and ${MAX_DESIGN_BATTERY_COUNT}.`);
      setLoading(false);
      return;
    }

    try {
      const res = await fetch("/api/v1/spatial/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          room: { length: roomLength, width: roomWidth, height: roomHeight },
          batteryWidth,
          batteryDepth,
          batteryHeight,
          batteryCount,
          systemVoltage: form.systemVoltage,
        }),
      });

      if (res.status === 401) {
        setError("Session expired. Please log in again.");
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      // CRITICAL: API returns { success, result, metadata } envelope
      if (!data.success || !data.result) {
        throw new Error(data.error?.message ?? "No layout result returned");
      }
      const optimizationResult = data.result as LayoutOptimizationResult;
      setResult(optimizationResult);
      // Write the auto-selected (best) candidate back to ProjectContext.
      const best = optimizationResult.candidates?.[0];
      if (best) writeCandidateToProject(best);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to optimize layout");
    } finally {
      setLoading(false);
    }
  }, [form, writeCandidateToProject]);

  const selected: LayoutCandidate | null = result?.candidates[selectedIndex] ?? null;
  const roomAnalysis = result?.roomAnalysis ?? null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      <div className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
        <DeprecationBanner
          targetHref="/design-studio?view=plan"
          storageKey="ebatt:deprecation-banner:room-layout"
        />
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white">Room Layout Designer</h1>
          <p className="mt-1 text-sm text-slate-400">
            Enter room and battery dimensions to generate optimized layouts with IEEE 484/NEC 480 compliance.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Input Form — left panel */}
          <div className="lg:col-span-1 space-y-4">
            <InputSection title="Room Dimensions">
              <NumberField label="Length (m)" value={form.roomLength} onChange={(v) => updateField("roomLength", v)} step="0.1" />
              <NumberField label="Width (m)" value={form.roomWidth} onChange={(v) => updateField("roomWidth", v)} step="0.1" />
              <NumberField label="Height (m)" value={form.roomHeight} onChange={(v) => updateField("roomHeight", v)} step="0.1" />
            </InputSection>

            <InputSection title="Battery Rack Dimensions">
              {selectedBatteryRow ? (
                <div className="rounded border border-slate-700 bg-slate-800/60 p-3 text-sm">
                  <div className="mb-1 font-medium text-slate-200">
                    From selected battery
                  </div>
                  <div className="text-slate-300">
                    {selectedBatteryRow.manufacturer} {selectedBatteryRow.model_name}
                  </div>
                  <div className="mt-1 text-xs text-slate-400">
                    {selectedBatteryRow.widthM.toFixed(3)}m W ×{" "}
                    {selectedBatteryRow.depthM.toFixed(3)}m D ×{" "}
                    {selectedBatteryRow.heightM.toFixed(3)}m H
                  </div>
                  <BatteryReviewStatusLine batteryId={project?.selectedBattery?.batteryId} className="mt-2 text-xs text-slate-400" />
                </div>
              ) : (
                <>
                  <NumberField label="Width (m)" value={form.batteryWidth} onChange={(v) => updateField("batteryWidth", v)} step="0.01" />
                  <NumberField label="Depth (m)" value={form.batteryDepth} onChange={(v) => updateField("batteryDepth", v)} step="0.01" />
                  <NumberField label="Height (m)" value={form.batteryHeight} onChange={(v) => updateField("batteryHeight", v)} step="0.01" />
                </>
              )}
            </InputSection>

            <InputSection title="Configuration">
              <NumberField label="Battery Count" value={form.batteryCount} onChange={(v) => updateField("batteryCount", v)} step="1" min="1" max={String(MAX_DESIGN_BATTERY_COUNT)} />
              <div>
                <label className="block text-xs text-slate-400 mb-1">System Voltage</label>
                <select
                  value={form.systemVoltage}
                  onChange={(e) => updateField("systemVoltage", parseInt(e.target.value, 10))}
                  className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
                >
                  {VOLTAGE_OPTIONS.map((v) => (
                    <option key={v} value={v}>{v}V</option>
                  ))}
                </select>
              </div>
            </InputSection>

            <button
              onClick={handleOptimize}
              disabled={loading}
              className="w-full rounded-lg bg-emerald-600 px-4 py-3 text-sm font-medium text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Optimizing...
                </>
              ) : (
                "Optimize Layout"
              )}
            </button>

            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
          </div>

          {/* Results — right panel */}
          <div className="lg:col-span-2 space-y-4">
            {!result && !loading && (
              <div className="flex h-64 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/50">
                <p className="text-sm text-slate-500">Enter room dimensions and battery specs to generate a layout.</p>
              </div>
            )}

            {loading && (
              <div className="flex h-64 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/50">
                <div className="text-center">
                  <Loader2 className="h-8 w-8 animate-spin text-emerald-400 mx-auto mb-2" />
                  <p className="text-sm text-slate-400">Optimizing layout...</p>
                </div>
              </div>
            )}

            {result && selected && (
              <>
                {/* Candidate tabs */}
                <div className="flex gap-2 flex-wrap">
                  {result.candidates.map((c, i) => (
                    <button
                      key={c.id}
                      onClick={() => onSelectCandidate(i)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        i === selectedIndex
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-800 text-slate-400 hover:bg-slate-700 hover:text-slate-200"
                      }`}
                    >
                      {c.arrangement} — {Math.round(c.scores.composite * 100)}%
                    </button>
                  ))}
                </div>

                {/* SVG floor plan */}
                <RoomLayoutSVG
                  room={{ length: parseFloat(form.roomLength), width: parseFloat(form.roomWidth) }}
                  positions={selected.positions}
                  rackWidth={selected.effectiveRackWidth}
                  rackDepth={selected.effectiveRackDepth}
                  violations={selected.violations}
                />

                {/* Battery count warning */}
                {selected.requestedCount > selected.rackCount && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-300 flex items-start gap-2">
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                    <span>
                      {selected.rackCount} of {selected.requestedCount} requested batteries placed — room physical limit reached.
                    </span>
                  </div>
                )}

                {/* Layout summary */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <StatCard label="Racks Placed" value={String(selected.rackCount)} />
                  <StatCard label="Arrangement" value={selected.arrangement.replace("_", " ")} />
                  <StatCard label="Valid" value={selected.isValid ? "Yes" : "No"} color={selected.isValid ? "text-green-400" : "text-red-400"} />
                  <StatCard label="Violations" value={String(selected.violations.length)} color={selected.violations.length === 0 ? "text-green-400" : "text-amber-400"} />
                </div>

                {/* Score breakdown */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 space-y-2">
                  <h3 className="text-sm font-medium text-slate-300 mb-2">Score Breakdown</h3>
                  <ScoreBar label="Composite" value={selected.scores.composite * 100} suffix="%" />
                  <ScoreBar label="Space Utilization" value={selected.scores.spaceUtilization * 100} suffix="%" />
                  <ScoreBar label="Accessibility" value={selected.scores.accessibility * 100} suffix="%" />
                  <ScoreBar label="Compliance" value={selected.scores.compliance * 100} suffix="%" />
                </div>

                {/* Violations */}
                {selected.violations.length > 0 && (
                  <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
                    <button
                      onClick={() => setViolationsOpen(!violationsOpen)}
                      className="flex items-center gap-2 text-sm font-medium text-amber-300 w-full"
                    >
                      <AlertTriangle className="h-4 w-4" />
                      {selected.violations.length} Clearance Violation{selected.violations.length > 1 ? "s" : ""}
                      {violationsOpen ? <ChevronUp className="ml-auto h-4 w-4" /> : <ChevronDown className="ml-auto h-4 w-4" />}
                    </button>
                    {violationsOpen && (
                      <div className="mt-3 space-y-2">
                        {selected.violations.map((v, i) => (
                          <div key={`v-${i}`} className="rounded bg-slate-800/50 p-2 text-xs">
                            <div className="flex justify-between text-slate-300">
                              <span className="font-medium">{v.placementLabel} — {v.direction}</span>
                              <span className="text-slate-500">{v.standard}</span>
                            </div>
                            <div className="text-slate-400 mt-1">
                              Required: {(v.requiredClearance * 1000).toFixed(0)}mm | Actual: {(v.actualClearance * 1000).toFixed(0)}mm
                            </div>
                            <div className="text-amber-400/80 mt-1">{v.suggestion}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Room analysis */}
                {roomAnalysis && (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
                    <h3 className="text-sm font-medium text-slate-300 mb-2">Room Analysis</h3>
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-400">
                      <span>Aspect Ratio</span>
                      <span className="text-slate-200">{roomAnalysis.aspectRatio.toFixed(2)}</span>
                      <span>Usable Area</span>
                      <span className="text-slate-200">{roomAnalysis.usableArea.toFixed(1)} m&sup2;</span>
                      <span>Recommended</span>
                      <span className="text-slate-200">{roomAnalysis.recommendedArrangement.replace("_", " ")}</span>
                      <span>Max Batteries (est.)</span>
                      <span className="text-slate-200">{roomAnalysis.maxBatteryCount}</span>
                    </div>
                  </div>
                )}

                {/* Floor Plan PDF download (EBATT-045 Sprint 1) */}
                <FloorPlanDownload
                  floorPlanInput={{
                    room: { length: parseFloat(form.roomLength), width: parseFloat(form.roomWidth) },
                    positions: selected.positions,
                    rackWidth: selected.effectiveRackWidth,
                    rackDepth: selected.effectiveRackDepth,
                    violations: selected.violations,
                  }}
                />

                {/* Save floor plan to project (EBATT-226 Sprint 4) — hidden without an active project. */}
                {project?.id && (
                  <div className="mt-2 flex items-center gap-3">
                    <button
                      type="button"
                      data-testid="floor-save-button"
                      onClick={async () => {
                        setFloorSaveState({ kind: "idle" });
                        const metadata: SharedReportMetadata = {
                          title: "Battery Room Floor Plan",
                          reportType: "floor_plan",
                          generatedAt: new Date().toISOString(),
                          reportId: `floor-plan-${Date.now()}`,
                        };
                        try {
                          const result = await saveFloor({
                            pdfComponent: (
                              <FloorPlanPDF
                                metadata={metadata}
                                floorPlanInput={{
                                  room: { length: parseFloat(form.roomLength), width: parseFloat(form.roomWidth) },
                                  positions: selected.positions,
                                  rackWidth: selected.effectiveRackWidth,
                                  rackDepth: selected.effectiveRackDepth,
                                  violations: selected.violations,
                                }}
                                pro={false}
                              />
                            ),
                            docType: "FLOOR",
                            title: "Battery Room Floor Plan",
                          });
                          setFloorSaveState({
                            kind: "saved",
                            docNumber: result.docNumber,
                            revisionLetter: result.revisionLetter,
                          });
                        } catch (e) {
                          const msg = e instanceof Error ? e.message : String(e);
                          setFloorSaveState({ kind: "error", message: msg });
                        }
                      }}
                      disabled={savingFloor}
                      className="px-3 py-1.5 rounded text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white transition-colors"
                    >
                      {savingFloor ? "Saving…" : "Save Floor Plan to Project"}
                    </button>
                    {floorSaveState.kind === "saved" && (
                      <span role="status" className="text-xs text-emerald-400">
                        Saved as {floorSaveState.docNumber} Rev {floorSaveState.revisionLetter}
                      </span>
                    )}
                    {floorSaveState.kind === "error" && (
                      <span role="alert" className="text-xs text-red-400">
                        {floorSaveState.message}
                      </span>
                    )}
                  </div>
                )}

                {/* EBATT-223 Sprint 3: Confirm layout CTA — gates stage-9 advance. */}
                {project && (
                  <button
                    type="button"
                    data-testid="room-layout-confirm"
                    onClick={() => { void handleConfirmLayout(); }}
                    className="w-full rounded-lg bg-emerald-600 px-4 py-3 text-sm font-medium text-white hover:bg-emerald-500 transition-colors"
                  >
                    {confirmed ? "Layout confirmed ✓" : "Confirm layout"}
                  </button>
                )}

                {confirmed && project ? (() => {
                  const next = getNextStepFor(
                    project.id,
                    Math.max(project.stage, 9),
                    project.ieee485Result != null,
                    project.h2VentResult != null,
                    project.selectedBattery?.batteryId != null,
                    true,
                    project.h2ZoneResult != null,
                  );
                  return next ? (
                    <NextStepCard
                      projectId={project.id}
                      fromStage={9}
                      recommendedNext={next.recommendedNext}
                      alsoOption={next.alsoOption}
                    />
                  ) : null;
                })() : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Input section with title. */
function InputSection({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
      <h3 className="text-sm font-medium text-slate-300 mb-3">{title}</h3>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

/** Labeled number input field. */
function NumberField({
  label,
  value,
  onChange,
  step,
  min,
  max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  step: string;
  min?: string;
  max?: string;
}): React.ReactElement {
  return (
    <div>
      <label className="block text-xs text-slate-400 mb-1">{label}</label>
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        step={step}
        min={min ?? "0"}
        max={max}
        className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-emerald-500 focus:outline-none"
      />
    </div>
  );
}

/** Small stat card. */
function StatCard({ label, value, color }: { label: string; value: string; color?: string }): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 text-center">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-sm font-medium mt-1 ${color ?? "text-slate-200"}`}>{value}</div>
    </div>
  );
}
