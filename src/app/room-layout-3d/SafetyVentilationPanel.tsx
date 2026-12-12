"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import type { Room3D } from "@/lib/3d/vent-port-geometry";
import { DEFAULT_INLET_HEIGHT_M, outletHeightM } from "@/lib/3d/vent-port-geometry";
import type {
  ConcentrationGrid,
  ConcentrationZone,
  H2VisualizationResult,
  VentilationPort,
} from "@/lib/h2-visualization/types";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { HydrogenVentingResult } from "@/lib/calculations/shared/types";
import { batteryZoneFromScene } from "@/lib/3d/scene-battery-zone";
import type { SceneData } from "@/lib/3d/scene-types";
import { ZONE_COLORS, ZONE_LABELS } from "@/lib/h2-visualization/constants";
import type { TemperatureRange } from "@/lib/project-context/types";
import {
  DEFAULT_VENTILATION_TEMPERATURE_C,
  VENTILATION_TEMPERATURE_SOURCE_LABELS,
  ventilationTemperatureFromProject,
} from "./ventilation-temperature";

export interface SafetyVentilationPanelProps {
  room: Room3D;
  /** project.ventPorts — placed via the existing VentPortPanel (EBATT-247). */
  ports: VentilationPort[];
  /** The drawn scene (effectiveScene): drags and unsaved generates included (#1534). */
  scene: SceneData;
  /** project.h2VentResult — source of the H₂ production rate + air changes. */
  h2VentResult: unknown | null;
  /** project.temperatureRangeC — its max is the ventilation design temperature (EBATT-555). */
  temperatureRangeC: TemperatureRange | null;
  /** Push the transient grid to SceneData.h2Grid (overlay render). */
  onH2Grid: (grid: ConcentrationGrid | null) => void;
  /**
   * Persist via buildSafetyVentilationPatch. Wired into the panel in Sprint 3/4;
   * declared here so the interface is stable for the Sprint-4 mount.
   */
  onSave: (
    h2: H2VisualizationResult | null,
    vent: VentilationDesignResult | null,
  ) => Promise<void>;
}

/** Render order for the legend / summary, lowest → highest severity. */
const ZONE_ORDER: ConcentrationZone[] = ["safe", "caution", "warning", "danger"];

/**
 * Stack-effect height difference (m) between the lowest inlet and the highest
 * outlet of the placed vent ports. Pure; deterministic. Feeds the optional
 * `heightDifference` field of the ventilation-design engine.
 *
 * - low  = min inlet heightM  (fallback DEFAULT_INLET_HEIGHT_M)
 * - high = max outlet heightM (fallback outletHeightM(roomHeight))
 * - returns the diff clamped to the schema bound [0.1, 10]; `undefined` when
 *   the diff is below 0.1 m or there is no inlet or no outlet (caller then
 *   omits the field and the engine applies its own default stack height).
 */
export function heightDifferenceFromPorts(
  ports: VentilationPort[],
  roomHeight: number,
): number | undefined {
  const inlets = ports.filter((p) => p.type === "inlet");
  const outlets = ports.filter((p) => p.type === "outlet");
  if (inlets.length === 0 || outlets.length === 0) return undefined;
  const low = Math.min(...inlets.map((p) => p.heightM ?? DEFAULT_INLET_HEIGHT_M));
  const high = Math.max(
    ...outlets.map((p) => p.heightM ?? outletHeightM(roomHeight)),
  );
  const diff = high - low;
  return diff >= 0.1 ? Math.min(diff, 10) : undefined;
}

export default function SafetyVentilationPanel({
  room,
  ports,
  scene,
  h2VentResult,
  temperatureRangeC,
  onH2Grid,
  onSave,
}: SafetyVentilationPanelProps): React.ReactElement {
  const [result, setResult] = useState<H2VisualizationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // --- Ventilation-design state (parallel to the H₂ state — NOT shared) -------
  const [ventResult, setVentResult] = useState<VentilationDesignResult | null>(
    null,
  );
  const [ventLoading, setVentLoading] = useState(false);
  const [ventError, setVentError] = useState<string | null>(null);
  // EBATT-555 (#1240): open at the project's design temperature and follow it while the user
  // has not typed one (the project resolves asynchronously); a typed value stays.
  const heldTemperature = ventilationTemperatureFromProject(temperatureRangeC, h2VentResult);
  const heldTemperatureC = heldTemperature?.temperatureC ?? null;
  const [temperatureC, setTemperatureC] = useState(
    heldTemperatureC ?? DEFAULT_VENTILATION_TEMPERATURE_C,
  );
  const [temperatureEdited, setTemperatureEdited] = useState(false);
  useEffect(() => {
    if (!temperatureEdited) setTemperatureC(heldTemperatureC ?? DEFAULT_VENTILATION_TEMPERATURE_C);
  }, [heldTemperatureC, temperatureEdited]);
  const [altitudeM, setAltitudeM] = useState(0);

  // --- Input derivation (scene + ProjectContext → calculator inputs) ---------
  const batteryZone = useMemo(() => batteryZoneFromScene(scene), [scene]);
  const vent = (h2VentResult ?? {}) as Partial<HydrogenVentingResult>;
  const hydrogenProductionRate = vent.hydrogenProduction ?? 0;
  const airChangesPerHour = vent.airChangesPerHour ?? 0;

  // --- Run guards (mirror the route's server-side validation) ----------------
  // /api/v1/h2-zones/calculate requires 1–4 ports and batteryZone ⊆ room (origin ≥ 0, far edges ≤ room, #1534 D2).
  // Gate review 2026-06-13: ALSO require real H₂ production data — a zero rate
  // yields a near-zero grid and a misleadingly green compliance badge on an
  // EN 50272-2 safety surface.
  const portsOk = ports.length >= 1 && ports.length <= 4;
  const layoutOk =
    batteryZone != null &&
    batteryZone.x >= 0 &&
    batteryZone.y >= 0 &&
    batteryZone.x + batteryZone.width <= room.length &&
    batteryZone.y + batteryZone.depth <= room.width;
  const hasProduction = hydrogenProductionRate > 0;
  const canRunH2 = portsOk && layoutOk && hasProduction;

  // Production-data gate takes priority — it is the EN 50272-2 safety message.
  const disabledReason = !hasProduction
    ? "No H₂ production data — run the Hydrogen Venting calculation first"
    : !canRunH2
      ? "Place 1–4 vent ports and generate a layout first"
      : null;

  const runH2 = useCallback(async () => {
    if (!canRunH2 || batteryZone == null) return;
    setLoading(true);
    setError(null);

    // The route's ventilationPortSchema accepts only {id,wall,offset,type};
    // strip heightM explicitly (zod would otherwise drop it).
    const ventilationPorts = ports.map((p) => ({
      id: p.id,
      wall: p.wall,
      offset: p.offset,
      type: p.type,
    }));

    try {
      const res = await fetch("/api/v1/h2-zones/calculate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          room: { length: room.length, width: room.width, height: room.height },
          batteryZone: {
            x: batteryZone.x,
            y: batteryZone.y,
            width: batteryZone.width,
            depth: batteryZone.depth,
          },
          ventilationPorts,
          hydrogenProductionRate,
          airChangesPerHour,
        }),
      });

      if (res.status === 401) {
        setError("Session expired. Please log in again.");
        return;
      }
      if (res.status === 429) {
        setError(
          "Rate limit reached. Please wait a moment before calculating again.",
        );
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      // API returns a { success, result, metadata } envelope.
      if (!data.success || !data.result) {
        throw new Error(data.error?.message ?? "No calculation result returned");
      }
      const calcResult = data.result as H2VisualizationResult;
      setResult(calcResult);
      onH2Grid(calcResult.grid);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to calculate H2 zones");
    } finally {
      setLoading(false);
    }
  }, [
    canRunH2,
    batteryZone,
    ports,
    room,
    hydrogenProductionRate,
    airChangesPerHour,
    onH2Grid,
  ]);

  // --- Ventilation-design run gate -------------------------------------------
  // The design engine needs the H₂ production rate and the base ventilation
  // flow, both sourced from the H₂-venting result. Match the route schema bounds
  // (hydrogenProductionRate 0.0001–10, ventilationFlow ≥ 0.01).
  const ventilationFlow = vent.ventilationFlow ?? 0;
  const canRunVent =
    hydrogenProductionRate >= 0.0001 &&
    hydrogenProductionRate <= 10 &&
    ventilationFlow >= 0.01;
  const ventDisabledReason = !canRunVent
    ? "Run the Hydrogen Venting calculation first (needs H₂ production + ventilation flow)"
    : null;

  const runVentilation = useCallback(async () => {
    if (!canRunVent) return;
    setVentLoading(true);
    setVentError(null);

    // heightDifference is optional; compute once and omit when undefined so the
    // engine applies its own default stack height.
    const heightDiff = heightDifferenceFromPorts(ports, room.height);

    try {
      const res = await fetch("/api/v1/ventilation/design", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({
          hydrogenProductionRate,
          ventilationFlow,
          roomHeight: room.height,
          temperatureCelsius: temperatureC,
          altitudeMeters: altitudeM,
          ...(heightDiff !== undefined ? { heightDifference: heightDiff } : {}),
        }),
      });

      if (res.status === 401) {
        setVentError("Session expired. Please log in again.");
        return;
      }
      if (res.status === 429) {
        setVentError(
          "Rate limit reached. Please wait a moment before calculating again.",
        );
        return;
      }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      // API returns a { success, result, metadata } envelope.
      if (!data.success || !data.result) {
        throw new Error(data.error?.message ?? "No ventilation result returned");
      }
      setVentResult(data.result as VentilationDesignResult);
    } catch (err) {
      setVentError(
        err instanceof Error ? err.message : "Failed to design ventilation",
      );
    } finally {
      setVentLoading(false);
    }
  }, [
    canRunVent,
    hydrogenProductionRate,
    ventilationFlow,
    room,
    temperatureC,
    altitudeM,
    ports,
  ]);

  // --- Save state (persist H₂/ventilation results to the project) -------------
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // A fresh calculation invalidates a prior "Saved" affirmation: the on-screen
  // result no longer matches what was persisted, so re-enable saving.
  useEffect(() => {
    setSaved(false);
    setSaveError(null);
  }, [result, ventResult]);

  // Nothing to persist until at least one result exists. Mirrors the run
  // buttons' disabled-reason pattern.
  const canSave = (result != null || ventResult != null) && !saving;
  const saveDisabledReason =
    result == null && ventResult == null
      ? "Run the H₂ zone analysis or ventilation design first"
      : null;

  const handleSave = useCallback(async () => {
    if (result == null && ventResult == null) return;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave(result, ventResult);
      setSaved(true);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Failed to save");
    } finally {
      setSaving(false);
    }
  }, [onSave, result, ventResult]);

  // EBATT-549 (#1140): name what this save wrote — the layout and the rest of the studio are
  // not part of it. `saved` resets on a new result (see the effect above), so the results on
  // screen are the ones that were saved.
  const savedWhat =
    result != null && ventResult != null
      ? "H₂ zone analysis and ventilation design"
      : result != null
        ? "H₂ zone analysis"
        : "Ventilation design";

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-slate-300">H₂ zone analysis</h3>
      </div>

      <button
        type="button"
        onClick={runH2}
        disabled={!canRunH2 || loading}
        className="w-full rounded border border-orange-500/50 bg-orange-500/10 px-2 py-1.5 text-xs font-medium text-orange-200 hover:border-orange-400 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
      >
        {loading ? "Calculating…" : "Run H₂ zone analysis"}
      </button>

      {disabledReason && !loading && (
        <p className="text-xs text-slate-500">{disabledReason}</p>
      )}

      {error && (
        <p role="alert" className="text-xs text-red-400">
          {error}
        </p>
      )}

      {/* Legend — swatch + text label (WCAG 2.2 AA: colour is decoration only). */}
      <ul className="flex flex-wrap gap-x-3 gap-y-1">
        {ZONE_ORDER.map((zone) => (
          <li key={zone} className="flex items-center gap-1.5 text-xs text-slate-400">
            <span
              aria-hidden="true"
              className="inline-block h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: ZONE_COLORS[zone] }}
            />
            <span>{ZONE_LABELS[zone]}</span>
          </li>
        ))}
      </ul>

      {result && (
        <div className="space-y-3">
          <div className="flex items-center gap-3 text-xs">
            <span
              className={
                result.isCompliant
                  ? "rounded border border-green-500/40 bg-green-500/10 px-2 py-0.5 font-medium text-green-300"
                  : "rounded border border-red-500/40 bg-red-500/10 px-2 py-0.5 font-medium text-red-300"
              }
            >
              {result.isCompliant ? "Compliant" : "Non-compliant"}
            </span>
            <span className="text-slate-400">
              Max H₂{" "}
              <span className="text-slate-200">
                {result.grid.maxConcentration.toFixed(3)}%
              </span>
            </span>
          </div>

          <ul className="space-y-1">
            {result.zoneSummary.map((zs) => (
              <li
                key={zs.zone}
                className="flex items-center gap-2 text-xs text-slate-400"
              >
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 rounded-sm"
                  style={{ backgroundColor: ZONE_COLORS[zs.zone] }}
                />
                <span className="w-20 capitalize text-slate-300">{zs.zone}</span>
                <span className="text-slate-200">{zs.areaPercent.toFixed(1)}%</span>
                <span className="text-slate-500">({zs.cellCount} cells)</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* --- Ventilation design (EN 50272-2) ----------------------------------- */}
      <div className="space-y-3 border-t border-slate-700 pt-3">
        <h3 className="text-xs font-medium text-slate-300">Ventilation design</h3>

        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Temperature (°C)
            <input
              type="number"
              min={-40}
              max={60}
              value={temperatureC}
              onChange={(e) => {
                setTemperatureEdited(true);
                setTemperatureC(Number(e.target.value));
              }}
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-slate-400">
            Altitude (m)
            <input
              type="number"
              min={-200}
              max={3000}
              value={altitudeM}
              onChange={(e) => setAltitudeM(Number(e.target.value))}
              className="rounded border border-slate-700 bg-slate-800 px-2 py-1 text-xs text-slate-200"
            />
          </label>
        </div>
        {heldTemperature && !temperatureEdited && (
          <p data-testid="vent-temperature-source" className="text-xs text-slate-500">
            From the project: {VENTILATION_TEMPERATURE_SOURCE_LABELS[heldTemperature.source]}.
          </p>
        )}

        <button
          type="button"
          onClick={runVentilation}
          disabled={!canRunVent || ventLoading}
          className="w-full rounded border border-sky-500/50 bg-sky-500/10 px-2 py-1.5 text-xs font-medium text-sky-200 hover:border-sky-400 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
        >
          {ventLoading ? "Designing…" : "Run ventilation design"}
        </button>

        {ventDisabledReason && !ventLoading && (
          <p className="text-xs text-slate-500">{ventDisabledReason}</p>
        )}

        {ventError && (
          <p role="alert" className="text-xs text-red-400">
            {ventError}
          </p>
        )}

        {ventResult && (
          <div className="space-y-1.5 text-xs text-slate-400">
            <div>
              Required airflow{" "}
              <span className="text-slate-200">
                {ventResult.correctedVentilationFlow.toFixed(1)} m³/h
              </span>
            </div>
            <div>
              Hybrid split{" "}
              <span className="text-slate-200">
                {ventResult.hybridSplit.naturalPercentage.toFixed(0)}% natural
              </span>{" "}
              /{" "}
              <span className="text-slate-200">
                {ventResult.hybridSplit.forcedPercentage.toFixed(0)}% forced
              </span>
            </div>
            <div>
              Fans{" "}
              <span className="text-slate-200">
                {ventResult.fanSystem.totalFans}
              </span>{" "}
              <span className="text-slate-500">
                ({ventResult.fanSystem.baseFans} base +{" "}
                {ventResult.fanSystem.redundancy} redundancy, N+1)
              </span>
            </div>
            <div>
              Aperture{" "}
              <span className="text-slate-200">
                {ventResult.apertureArea.toFixed(0)} cm²
              </span>{" "}
              <span className="text-slate-500">
                (⌀ {ventResult.equivalentDiameter.toFixed(0)} mm)
              </span>
            </div>
            {ventResult.warnings.length > 0 && (
              <ul className="space-y-1 pt-1">
                {ventResult.warnings.map((w, i) => (
                  <li key={i} className="text-amber-300">
                    ⚠ {w}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="space-y-2 border-t border-slate-700 pt-3">
        <button
          type="button"
          onClick={handleSave}
          disabled={!canSave}
          className="w-full rounded bg-emerald-600 px-2 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
        >
          Save to project
        </button>

        {saveDisabledReason && !saving && (
          <p className="text-xs text-slate-500">{saveDisabledReason}</p>
        )}
        {saving && <p className="text-xs text-slate-400">Saving…</p>}
        {saved && !saving && (
          <p role="status" className="text-xs text-emerald-300">
            ✓ {savedWhat} saved to project
          </p>
        )}
        {saveError && (
          <p role="alert" className="text-xs text-red-400">
            {saveError}
          </p>
        )}
      </div>
    </div>
  );
}
