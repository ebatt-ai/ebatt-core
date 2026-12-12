"use client";

import type { VentilationPort, PortType, PortAirflow } from "@/lib/h2-visualization/types";
import { portTag } from "@/lib/3d/vent-port-geometry";
import { ventPortLabels, ventSeparationWarnings } from "@/lib/ventilation/vent-port-labels";

/** Active placement mode: which port type an "Add" button has armed, or null. */
export type PlacementMode = "inlet" | "outlet" | null;

interface VentPortPanelProps {
  ports: VentilationPort[];
  placementMode: PlacementMode;
  onArm: (type: Exclude<PlacementMode, null>) => void;
  onAutoPlace: () => void;
  onUpdate: (id: string, patch: Partial<Pick<VentilationPort, "offset" | "heightM" | "airflow">>) => void;
  onDelete: (id: string) => void;
  /** EBATT-818: stored corrected flow (m³/h) or null; absent ⇒ no flow label (the warning still shows). */
  ventilationFlowM3h?: number | null;
}

// Accent colors match the 3D marker palette (VentPortMarker.tsx); the text
// badge is the carrier of inlet/outlet, color is decoration only (WCAG).
const BADGE_CLASSES: Record<PortType, string> = {
  inlet: "border-[#3b82f6]/40 bg-[#3b82f6]/10 text-[#3b82f6]",
  outlet: "border-[#f59e0b]/40 bg-[#f59e0b]/10 text-[#f59e0b]",
};

const BADGE_LABELS: Record<PortType, string> = {
  inlet: "Inlet",
  outlet: "Outlet",
};

/** Parse an input value; only finite, non-negative numbers are committable. */
function parseCommit(value: string): number | null {
  const num = parseFloat(value);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function armButtonClass(armed: boolean): string {
  return armed
    ? "rounded border border-sky-400 bg-sky-500/20 px-2 py-1 text-xs font-medium text-sky-200"
    : "rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:border-slate-400";
}

export default function VentPortPanel({
  ports,
  placementMode,
  onArm,
  onAutoPlace,
  onUpdate,
  onDelete,
  ventilationFlowM3h,
}: VentPortPanelProps): React.ReactElement {
  const labels = ventPortLabels(ports, ventilationFlowM3h ?? null);
  const warnings = ventSeparationWarnings(ports);
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/60 p-3 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-slate-300">Ventilation ports</h3>
        <div className="flex gap-1.5">
          <button
            type="button"
            aria-pressed={placementMode === "inlet"}
            onClick={() => onArm("inlet")}
            className={armButtonClass(placementMode === "inlet")}
          >
            Add inlet
          </button>
          <button
            type="button"
            aria-pressed={placementMode === "outlet"}
            onClick={() => onArm("outlet")}
            className={armButtonClass(placementMode === "outlet")}
          >
            Add outlet
          </button>
          <button
            type="button"
            onClick={onAutoPlace}
            className="rounded border border-slate-600 bg-slate-800 px-2 py-1 text-xs text-slate-300 hover:border-slate-400"
          >
            Auto-place
          </button>
        </div>
      </div>

      {placementMode !== null && (
        <p className="text-xs text-sky-300">
          Click a wall in the 3D view to place the {placementMode}.
        </p>
      )}

      {ports.length === 0 ? (
        <p className="text-xs text-slate-500">No ports placed</p>
      ) : (
        <ul className="space-y-1.5">
          {ports.map((port, index) => {
            const tag = portTag(index);
            const label = labels[index];
            return (
              <li
                key={port.id}
                className="flex items-center gap-2 rounded bg-slate-800/60 px-2 py-1.5 text-xs"
              >
                <span className="w-6 font-medium text-slate-200">{tag}</span>
                <span
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${BADGE_CLASSES[port.type]}`}
                >
                  {BADGE_LABELS[port.type]}
                </span>
                <span className="w-12 capitalize text-slate-400">{port.wall}</span>
                <label className="flex items-center gap-1 text-slate-400">
                  Offset
                  <input
                    type="number"
                    aria-label={`${tag} offset (m)`}
                    value={port.offset}
                    min="0"
                    step="0.1"
                    onChange={(e) => {
                      const num = parseCommit(e.target.value);
                      if (num !== null) onUpdate(port.id, { offset: num });
                    }}
                    className="w-16 rounded bg-slate-900 border border-slate-600 px-1.5 py-0.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1 text-slate-400">
                  Height
                  <input
                    type="number"
                    aria-label={`${tag} height (m)`}
                    // Undefined heightM renders empty: the geometry lib applies
                    // the type default at marker render; never coerce to 0 here.
                    value={port.heightM ?? ""}
                    placeholder="auto"
                    min="0"
                    step="0.1"
                    onChange={(e) => {
                      const num = parseCommit(e.target.value);
                      if (num !== null) onUpdate(port.id, { heightM: num });
                    }}
                    className="w-16 rounded bg-slate-900 border border-slate-600 px-1.5 py-0.5 text-xs text-slate-200 focus:border-sky-400 focus:outline-none"
                  />
                </label>
                <label className="flex items-center gap-1 text-slate-400">
                  Airflow
                  <select
                    aria-label={`${tag} airflow`}
                    value={port.airflow ?? ""}
                    onChange={(e) => onUpdate(port.id, {
                      airflow: e.target.value === "" ? undefined : (e.target.value as PortAirflow),
                    })}
                    className="rounded bg-slate-900 border border-slate-600 px-1.5 py-0.5 text-xs text-slate-200"
                  >
                    <option value="">Unspecified</option>
                    <option value="natural">Natural</option>
                    <option value="fan">Fan</option>
                  </select>
                </label>
                {label && (
                  <span data-testid={`vent-port-label-${port.id}`} className="text-[11px] text-sky-300">{label}</span>
                )}
                <button
                  type="button"
                  aria-label={`Delete ${tag}`}
                  onClick={() => onDelete(port.id)}
                  className="ml-auto rounded border border-slate-600 px-1.5 py-0.5 text-xs text-slate-400 hover:border-red-400 hover:text-red-300"
                >
                  ✕
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {warnings.map((w) => (
        <p key={w} role="status" data-testid="vent-separation-warning" className="text-xs text-amber-300">{w}</p>
      ))}
    </div>
  );
}
