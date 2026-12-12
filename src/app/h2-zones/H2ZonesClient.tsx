"use client";

/**
 * H2 Zone Visualization — interactive SVG heatmap of hydrogen concentration.
 * Users enter room dimensions, battery zone, ventilation ports, and H2 params.
 * Calls POST /api/v1/h2-zones/calculate and renders a color-coded grid.
 */
import React, { useState, useCallback, useEffect } from "react";
import { Loader2, AlertTriangle, Plus, Trash2 } from "lucide-react";
import H2ZonesSVG from "@/components/spatial/H2ZonesSVG";
import type {
  H2VisualizationResult,
  VentilationPort,
  WallPosition,
  PortType,
  ZoneSummary,
} from "@/lib/h2-visualization/types";
import { ZONE_COLORS } from "@/lib/h2-visualization/constants";
import { useProjectContext } from "@/hooks/useProjectContext";
import {
  hydrateH2ZonesFromProject,
  buildH2ZonePatch,
  type H2ZonesHydration,
} from "@/lib/project-context/calculator-hydrate";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
import DeprecationBanner from "@/components/layout/DeprecationBanner";

interface FormState {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  batteryX: string;
  batteryY: string;
  batteryWidth: string;
  batteryDepth: string;
  hydrogenRate: string;
  airChanges: string;
}

interface PortFormEntry {
  id: string;
  wall: WallPosition;
  offset: string;
  type: PortType;
}

const INITIAL_FORM: FormState = {
  roomLength: "10",
  roomWidth: "8",
  roomHeight: "3",
  batteryX: "1",
  batteryY: "1",
  batteryWidth: "3",
  batteryDepth: "2",
  hydrogenRate: "0.05",
  airChanges: "5",
};

const INITIAL_PORTS: PortFormEntry[] = [
  { id: "port-1", wall: "north", offset: "2", type: "outlet" },
  { id: "port-2", wall: "south", offset: "6", type: "inlet" },
];

const WALL_OPTIONS: WallPosition[] = ["north", "south", "east", "west"];

let nextPortId = 3;

export default function H2ZonesClient(): React.ReactElement {
  const { project, patchContext, advanceStage } = useProjectContext();
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [ports, setPorts] = useState<PortFormEntry[]>(INITIAL_PORTS);
  const [result, setResult] = useState<H2VisualizationResult | null>(null);
  const [selectedCell, setSelectedCell] = useState<{ row: number; col: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // EBATT-207 Sprint 1: PC hydration (single-shot, same pattern as
  // EBATT-204/205/206 Sprint 1 — avoids clobbering user edits on re-render).
  const [hydrated, setHydrated] = useState(false);
  const [autoMode, setAutoMode] = useState(false);
  const [chemistryIsH2Producing, setChemistryIsH2Producing] = useState(true);
  // EBATT-223 Sprint 3: track the last save's stage stamp for NextStepCard render.
  const [lastSavedStage, setLastSavedStage] = useState<number | null>(null);

  useEffect(() => {
    if (hydrated || !project) return;
    const hydrationDefaults: H2ZonesHydration = {
      roomLength: INITIAL_FORM.roomLength,
      roomWidth: INITIAL_FORM.roomWidth,
      roomHeight: INITIAL_FORM.roomHeight,
      batteryBounds: null,
      chemistryIsH2Producing: true,
    };
    const h = hydrateH2ZonesFromProject(project, hydrationDefaults);
    setForm((prev) => ({
      ...prev,
      roomLength: h.roomLength,
      roomWidth: h.roomWidth,
      roomHeight: h.roomHeight,
      batteryX: h.batteryBounds ? String(h.batteryBounds.x) : prev.batteryX,
      batteryY: h.batteryBounds ? String(h.batteryBounds.y) : prev.batteryY,
      batteryWidth: h.batteryBounds ? String(h.batteryBounds.width) : prev.batteryWidth,
      batteryDepth: h.batteryBounds ? String(h.batteryBounds.depth) : prev.batteryDepth,
    }));
    setAutoMode(h.batteryBounds !== null);
    setChemistryIsH2Producing(h.chemistryIsH2Producing);
    setHydrated(true);
  }, [project, hydrated]);

  const updateField = useCallback((field: keyof FormState, value: string): void => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);

  const addPort = useCallback((): void => {
    if (ports.length >= 4) return;
    setPorts((prev) => [
      ...prev,
      { id: `port-${nextPortId++}`, wall: "east", offset: "3", type: "inlet" },
    ]);
  }, [ports.length]);

  const removePort = useCallback((id: string): void => {
    if (ports.length <= 1) return;
    setPorts((prev) => prev.filter((p) => p.id !== id));
  }, [ports.length]);

  const updatePort = useCallback(
    (id: string, field: keyof PortFormEntry, value: string): void => {
      setPorts((prev) =>
        prev.map((p) => (p.id === id ? { ...p, [field]: value } : p)),
      );
    },
    [],
  );

  const handleCellClick = useCallback((row: number, col: number): void => {
    setSelectedCell((prev) =>
      prev?.row === row && prev?.col === col ? null : { row, col },
    );
  }, []);

  const handleCalculate = useCallback(async (): Promise<void> => {
    setError(null);
    setLoading(true);
    setResult(null);
    setSelectedCell(null);

    const roomLength = parseFloat(form.roomLength);
    const roomWidth = parseFloat(form.roomWidth);
    const roomHeight = parseFloat(form.roomHeight);
    const batteryX = parseFloat(form.batteryX);
    const batteryY = parseFloat(form.batteryY);
    const batteryWidth = parseFloat(form.batteryWidth);
    const batteryDepth = parseFloat(form.batteryDepth);
    const hydrogenRate = parseFloat(form.hydrogenRate);
    const airChanges = parseFloat(form.airChanges);

    if (
      [roomLength, roomWidth, roomHeight].some((v) => isNaN(v) || v <= 0) ||
      [batteryX, batteryY, batteryWidth, batteryDepth].some((v) => isNaN(v) || v < 0) ||
      batteryWidth <= 0 || batteryDepth <= 0
    ) {
      setError("All dimensions must be positive numbers.");
      setLoading(false);
      return;
    }

    if (batteryX + batteryWidth > roomLength || batteryY + batteryDepth > roomWidth) {
      setError("Battery zone must fit within the room dimensions.");
      setLoading(false);
      return;
    }

    if (isNaN(hydrogenRate) || hydrogenRate < 0 || isNaN(airChanges) || airChanges < 0) {
      setError("H2 production rate and air changes must be non-negative numbers.");
      setLoading(false);
      return;
    }

    const ventilationPorts: VentilationPort[] = ports.map((p) => ({
      id: p.id,
      wall: p.wall,
      offset: parseFloat(p.offset) || 0,
      type: p.type,
    }));

    try {
      const res = await fetch("/api/v1/h2-zones/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          room: { length: roomLength, width: roomWidth, height: roomHeight },
          batteryZone: { x: batteryX, y: batteryY, width: batteryWidth, depth: batteryDepth },
          ventilationPorts,
          hydrogenProductionRate: hydrogenRate,
          airChangesPerHour: airChanges,
        }),
      });

      if (res.status === 401) {
        setError("Session expired. Please log in again.");
        return;
      }
      if (res.status === 429) {
        setError("Rate limit reached. Please wait a moment before calculating again.");
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      // CRITICAL: API returns { success, result, metadata } envelope
      if (!data.success || !data.result) {
        throw new Error(data.error?.message ?? "No calculation result returned");
      }
      const calcResult = data.result as H2VisualizationResult;
      setResult(calcResult);

      // EBATT-207 Sprint 1: write-back to ProjectContext on success.
      if (project) {
        try {
          await patchContext(
            buildH2ZonePatch({
              h2ZoneResult: calcResult,
              priorStage: project.stage,
            }),
          );
          // EBATT-223 Sprint 3: explicit advance(9). Idempotent — provider's
          // Math.max early-return makes this a no-op when stage is already ≥9.
          await advanceStage(9);
          setLastSavedStage(9);
        } catch (err) {
          console.warn(
            "[h2-zones] patchContext failed:",
            err instanceof Error ? err.message : err,
          );
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to calculate H2 zones");
    } finally {
      setLoading(false);
    }
  }, [form, ports, project, patchContext, advanceStage]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-200">
      <div className="max-w-7xl mx-auto px-4 py-6 sm:px-6 lg:px-8">
        <DeprecationBanner
          targetHref="/design-studio?panel=safety"
          storageKey="ebatt:deprecation-banner:h2-zones"
        />
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white">H2 Zone Visualization</h1>
          <p className="mt-1 text-sm text-slate-400">
            Visualize hydrogen concentration zones in battery rooms per EN 50272-2. Enter room dimensions, battery zone placement, and ventilation parameters.
          </p>
        </div>

        {!chemistryIsH2Producing && (
          <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-5 mb-4">
            <h2 className="text-base font-medium text-sky-200 mb-2">
              No H₂ zone required — lithium chemistry
            </h2>
            <p className="text-sm text-sky-100/80 mb-1">
              Selected chemistry:{" "}
              <span className="font-medium">
                {project?.chemistryPreference ?? "lithium"}
              </span>
            </p>
            <p className="text-sm text-sky-100/80">
              Lithium chemistries do not produce hydrogen during charging.
              EN 50272-2 zone classification does not apply.
            </p>
          </div>
        )}

        {chemistryIsH2Producing && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Input Form — left panel */}
          <div className="lg:col-span-1 space-y-4">
            <InputSection title="Room Dimensions">
              <NumberField label="Length (m)" value={form.roomLength} onChange={(v) => updateField("roomLength", v)} step="0.1" />
              <NumberField label="Width (m)" value={form.roomWidth} onChange={(v) => updateField("roomWidth", v)} step="0.1" />
              <NumberField label="Height (m)" value={form.roomHeight} onChange={(v) => updateField("roomHeight", v)} step="0.1" />
            </InputSection>

            {autoMode ? (
              <InputSection title="Battery Zone (auto from layout)">
                <div className="space-y-1.5 text-xs text-slate-300">
                  <div>
                    Position:{" "}
                    <span className="text-slate-100">
                      ({parseFloat(form.batteryX).toFixed(2)}m, {parseFloat(form.batteryY).toFixed(2)}m)
                    </span>
                  </div>
                  <div>
                    Size:{" "}
                    <span className="text-slate-100">
                      {parseFloat(form.batteryWidth).toFixed(2)}m × {parseFloat(form.batteryDepth).toFixed(2)}m
                    </span>
                  </div>
                  <button
                    onClick={() => setAutoMode(false)}
                    className="mt-2 text-xs text-blue-400 hover:text-blue-300 transition-colors min-h-[44px]"
                  >
                    Override and enter manually
                  </button>
                </div>
              </InputSection>
            ) : (
              <InputSection title="Battery Zone">
                <div className="grid grid-cols-2 gap-2">
                  <NumberField label="X Position (m)" value={form.batteryX} onChange={(v) => updateField("batteryX", v)} step="0.1" />
                  <NumberField label="Y Position (m)" value={form.batteryY} onChange={(v) => updateField("batteryY", v)} step="0.1" />
                  <NumberField label="Width (m)" value={form.batteryWidth} onChange={(v) => updateField("batteryWidth", v)} step="0.1" />
                  <NumberField label="Depth (m)" value={form.batteryDepth} onChange={(v) => updateField("batteryDepth", v)} step="0.1" />
                </div>
              </InputSection>
            )}

            <InputSection title="H₂ Parameters">
              <NumberField
                label="H₂ Production Rate (m³/h)"
                value={form.hydrogenRate}
                onChange={(v) => updateField("hydrogenRate", v)}
                step="0.001"
                helpText="Typical range: 0.001–0.5 m³/h"
              />
              <NumberField
                label="Air Changes per Hour (ACH)"
                value={form.airChanges}
                onChange={(v) => updateField("airChanges", v)}
                step="0.5"
                helpText="Typical range: 2–20 ACH"
              />
            </InputSection>

            <InputSection title="Ventilation Ports">
              {ports.map((port) => (
                <PortRow
                  key={port.id}
                  port={port}
                  canRemove={ports.length > 1}
                  onUpdate={updatePort}
                  onRemove={removePort}
                />
              ))}
              {ports.length < 4 && (
                <button
                  onClick={addPort}
                  className="flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 transition-colors min-h-[44px]"
                >
                  <Plus className="h-3 w-3" />
                  Add Port
                </button>
              )}
            </InputSection>

            <button
              onClick={handleCalculate}
              disabled={loading}
              className="w-full rounded-lg bg-orange-600 px-4 py-3 text-sm font-medium text-white hover:bg-orange-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Calculating...
                </>
              ) : (
                "Calculate H₂ Zones"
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
                <p className="text-sm text-slate-500">
                  Enter room parameters and click Calculate to see H₂ concentration zones.
                </p>
              </div>
            )}

            {loading && (
              <div className="flex h-64 items-center justify-center rounded-lg border border-slate-800 bg-slate-900/50">
                <div className="text-center">
                  <Loader2 className="h-8 w-8 animate-spin text-orange-400 mx-auto mb-2" />
                  <p className="text-sm text-slate-400">Calculating concentration zones...</p>
                </div>
              </div>
            )}

            {result && (
              <>
                {/* SVG heatmap */}
                <H2ZonesSVG
                  room={{ length: parseFloat(form.roomLength), width: parseFloat(form.roomWidth) }}
                  grid={result.grid}
                  batteryZone={{
                    x: parseFloat(form.batteryX),
                    y: parseFloat(form.batteryY),
                    width: parseFloat(form.batteryWidth),
                    depth: parseFloat(form.batteryDepth),
                  }}
                  ventilationPorts={ports.map((p) => ({
                    id: p.id,
                    wall: p.wall,
                    offset: parseFloat(p.offset) || 0,
                    type: p.type,
                  }))}
                  selectedCell={selectedCell}
                  onCellClick={handleCellClick}
                />

                {/* Compliance badge + stats */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <StatCard
                    label="Compliance"
                    value={result.isCompliant ? "COMPLIANT" : "NON-COMPLIANT"}
                    color={result.isCompliant ? "text-green-400" : "text-red-400"}
                  />
                  <StatCard label="Safe Area" value={`${result.safeAreaPercent.toFixed(1)}%`} color="text-green-400" />
                  <StatCard label="Max H₂" value={`${result.grid.maxConcentration.toFixed(3)}%`} color={result.grid.maxConcentration >= 2 ? "text-red-400" : "text-amber-400"} />
                  <StatCard label="Grid" value={`${result.grid.rows}×${result.grid.cols}`} />
                </div>

                {/* Zone summary table */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
                  <h3 className="text-sm font-medium text-slate-300 mb-3">Zone Summary</h3>
                  <div className="space-y-2">
                    {result.zoneSummary.map((zs: ZoneSummary) => (
                      <ZoneSummaryRow key={zs.zone} summary={zs} />
                    ))}
                  </div>
                </div>

                {/* Concentration stats */}
                <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
                  <h3 className="text-sm font-medium text-slate-300 mb-2">Concentration Statistics</h3>
                  <div className="grid grid-cols-3 gap-x-6 gap-y-1 text-xs text-slate-400">
                    <span>Minimum</span>
                    <span className="text-slate-200 col-span-2">{result.grid.minConcentration.toFixed(4)}% H₂</span>
                    <span>Maximum</span>
                    <span className="text-slate-200 col-span-2">{result.grid.maxConcentration.toFixed(4)}% H₂</span>
                    <span>Danger Area</span>
                    <span className={`col-span-2 ${result.dangerAreaPercent > 0 ? "text-red-400" : "text-green-400"}`}>
                      {result.dangerAreaPercent.toFixed(1)}%
                    </span>
                  </div>
                </div>

                {/* Recommendations */}
                {result.recommendations.length > 0 && (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
                    <h3 className="text-sm font-medium text-slate-300 mb-2">Recommendations</h3>
                    <ul className="space-y-1.5">
                      {result.recommendations.map((rec, i) => (
                        <li key={`rec-${i}`} className="text-xs text-slate-400 flex items-start gap-2">
                          <span className="text-orange-400 mt-0.5">•</span>
                          <span>{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* EBATT-223 Sprint 3: NextStepCard after stage-9 save. */}
                {lastSavedStage != null && project ? (() => {
                  const next = getNextStepFor(
                    project.id,
                    Math.max(project.stage, lastSavedStage),
                    project.ieee485Result != null,
                    project.h2VentResult != null,
                    project.selectedBattery?.batteryId != null,
                    project.roomDimensions?.lengthM != null,
                    true,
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
        )}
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

/** Labeled number input field with optional help text. */
function NumberField({
  label,
  value,
  onChange,
  step,
  min,
  max,
  helpText,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  step: string;
  min?: string;
  max?: string;
  helpText?: string;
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
        className="w-full rounded-lg bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-orange-500 focus:outline-none"
      />
      {helpText && <p className="mt-0.5 text-[10px] text-slate-500">{helpText}</p>}
    </div>
  );
}

/** Ventilation port row with wall, offset, type, and remove button. */
function PortRow({
  port,
  canRemove,
  onUpdate,
  onRemove,
}: {
  port: PortFormEntry;
  canRemove: boolean;
  onUpdate: (id: string, field: keyof PortFormEntry, value: string) => void;
  onRemove: (id: string) => void;
}): React.ReactElement {
  return (
    <div className="flex items-end gap-2 border-b border-slate-800 pb-2 last:border-0">
      <div className="flex-1">
        <label className="block text-[10px] text-slate-500 mb-0.5">Wall</label>
        <select
          value={port.wall}
          onChange={(e) => onUpdate(port.id, "wall", e.target.value)}
          className="w-full rounded bg-slate-800 border border-slate-600 px-2 py-1.5 text-xs text-slate-200 focus:border-orange-500 focus:outline-none"
        >
          {WALL_OPTIONS.map((w) => (
            <option key={w} value={w}>{w.charAt(0).toUpperCase() + w.slice(1)}</option>
          ))}
        </select>
      </div>
      <div className="w-20">
        <label className="block text-[10px] text-slate-500 mb-0.5">Offset (m)</label>
        <input
          type="number"
          value={port.offset}
          onChange={(e) => onUpdate(port.id, "offset", e.target.value)}
          step="0.1"
          min="0"
          className="w-full rounded bg-slate-800 border border-slate-600 px-2 py-1.5 text-xs text-slate-200 focus:border-orange-500 focus:outline-none"
        />
      </div>
      <div className="flex-1">
        <label className="block text-[10px] text-slate-500 mb-0.5">Type</label>
        <select
          value={port.type}
          onChange={(e) => onUpdate(port.id, "type", e.target.value)}
          className="w-full rounded bg-slate-800 border border-slate-600 px-2 py-1.5 text-xs text-slate-200 focus:border-orange-500 focus:outline-none"
        >
          <option value="inlet">Inlet</option>
          <option value="outlet">Outlet</option>
        </select>
      </div>
      {canRemove && (
        <button
          onClick={() => onRemove(port.id)}
          className="text-red-400 hover:text-red-300 min-h-[44px] min-w-[44px] flex items-center justify-center"
          aria-label={`Remove ${port.id}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

/** Zone summary row with color swatch and area bar. */
function ZoneSummaryRow({ summary }: { summary: ZoneSummary }): React.ReactElement {
  const color = ZONE_COLORS[summary.zone];
  return (
    <div className="flex items-center gap-3 text-xs">
      <div
        className="w-3 h-3 rounded-sm shrink-0"
        style={{ backgroundColor: color, opacity: 0.8 }}
      />
      <span className="w-16 shrink-0 capitalize text-slate-300">{summary.zone}</span>
      <div className="flex-1 h-1.5 rounded-full bg-slate-700">
        <div
          className="h-full rounded-full"
          style={{ width: `${Math.min(100, summary.areaPercent)}%`, backgroundColor: color }}
        />
      </div>
      <span className="w-14 text-right text-slate-400">
        {summary.areaPercent.toFixed(1)}%
      </span>
      <span className="w-16 text-right text-slate-500">
        ({summary.cellCount} cells)
      </span>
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
