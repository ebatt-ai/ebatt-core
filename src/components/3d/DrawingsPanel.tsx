"use client";

/**
 * DrawingsPanel — studio Output-area CTA that generates the P07 drawing set
 * (EBATT-252 Sprint 1). Renders a "Generate drawings" button and a status row
 * per document (Layout Plan / Elevations; a 3D Snapshot row only once a generate
 * filed a FLOOR3D document, EBATT-758). On click it delegates
 * to `useGenerateDrawings`, which drives the EBATT-257 two-round-trip flow
 * (prepare → browser-render → multipart save → mismatch-retry) and returns the
 * saved documents; each row updates from that result.
 *
 * The panel consumes an explicit `DrawingsPanelProps` interface rather than
 * importing studio internals; `RoomLayout3DClient` supplies it at the mount.
 */
import { useCallback, useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import type { BatterySystemData } from "@/lib/3d/battery-system-schema";
import type {
  ElectricalInputs,
  EquipmentDrawingInputs,
  RackDrawingInputs,
  RoomPlanInputs,
} from "@/lib/drawings/sheet-composer";
import type { DistributionTopology } from "@/lib/distribution/topology-schema";
import { useGenerateDrawings } from "@/hooks/useGenerateDrawings";

/** §4 CompileDrawingsRequest body — room/electrical tightened to the composer's
 *  shared input shapes (EBATT-257 Sprint 3); the route Zod-parses them. */
export interface DrawingsPanelProps {
  projectId: string;
  systemData: BatterySystemData;
  room: RoomPlanInputs;
  electrical: ElectricalInputs;
  /** explicit ISO date — supplied by the caller (no Date.now() in the lib). */
  issueDate: string;
  /** null in cabinet mode — the panel omits the field from the compose body. */
  rack?: RackDrawingInputs | null;
  /** null for non-equipment scenes — the panel omits the field from the compose body. */
  equipment?: EquipmentDrawingInputs | null;
  /** EBATT-631: null or absent without a topology — the panel omits the field from the compose body. */
  distribution?: DistributionTopology | null;
}

type DocType = "FLOOR" | "ELEVATION_2D" | "FLOOR3D";
type RowState =
  | { kind: "idle" }
  | { kind: "generating" }
  | { kind: "generated"; docNumber: string; revisionLetter: string; docRegisterId: string }
  | { kind: "error"; message: string };

const ROWS: ReadonlyArray<{ docType: DocType; label: string }> = [
  { docType: "FLOOR", label: "Layout Plan" },
  { docType: "ELEVATION_2D", label: "Elevations" },
  { docType: "FLOOR3D", label: "3D Snapshot" },
];

/** EBATT-758 (DL-7): FLOOR3D is issued only with a 3D snapshot, so its row shows only once a generate filed one. */
function isShown(docType: DocType, state: RowState): boolean {
  return docType !== "FLOOR3D" || state.kind === "generated";
}

export default function DrawingsPanel({
  projectId,
  systemData,
  room,
  electrical,
  issueDate,
  rack,
  equipment,
  distribution,
}: DrawingsPanelProps): React.ReactElement {
  const [states, setStates] = useState<Record<DocType, RowState>>({
    FLOOR: { kind: "idle" },
    ELEVATION_2D: { kind: "idle" },
    FLOOR3D: { kind: "idle" },
  });
  const { generate, busy } = useGenerateDrawings();

  const handleGenerate = useCallback(async () => {
    setStates({
      FLOOR: { kind: "generating" },
      ELEVATION_2D: { kind: "generating" },
      FLOOR3D: { kind: "idle" },
    });
    try {
      // Omit-never-null (spec §4.6 hash contract): the hook's fields are
      // `rack?` / `equipment?` — a null prop must not reach the wire.
      const drawings = await generate({
        projectId,
        systemData,
        room,
        electrical,
        issueDate,
        ...(rack ? { rack } : {}),
        ...(equipment ? { equipment } : {}),
        ...(distribution ? { distribution } : {}),
      });
      const byType = new Map(drawings.map((d) => [d.docType, d]));
      setStates((prev) => {
        const next = { ...prev };
        for (const { docType } of ROWS) {
          const d = byType.get(docType);
          next[docType] = d
            ? { kind: "generated", docNumber: d.docNumber, revisionLetter: d.revisionLetter, docRegisterId: d.docRegisterId }
            : docType === "FLOOR3D"
              ? { kind: "idle" }
              : { kind: "error", message: "Not returned" };
        }
        return next;
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      setStates({
        FLOOR: { kind: "error", message },
        ELEVATION_2D: { kind: "error", message },
        FLOOR3D: { kind: "idle" },
      });
    }
  }, [generate, projectId, systemData, room, electrical, issueDate, rack, equipment, distribution]);

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-slate-200">Drawings</h3>
        <button
          onClick={handleGenerate}
          disabled={busy}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs text-emerald-400 hover:bg-emerald-500/10 transition-colors disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <FileText className="h-3 w-3" />}
          Generate drawings
        </button>
      </div>

      <ul className="text-xs">
        {ROWS.filter(({ docType }) => isShown(docType, states[docType])).map(({ docType, label }) => {
          const state = states[docType];
          return (
            <li key={docType} className="flex items-center justify-between border-b border-slate-800/50 py-1.5">
              <span className="text-slate-300">{label}</span>
              <span className="text-right">
                {state.kind === "idle" && <span className="text-slate-500">Idle</span>}
                {state.kind === "generating" && <span className="text-amber-400">Generating…</span>}
                {state.kind === "generated" && (
                  <a
                    href={`/api/v1/doc-register/${state.docRegisterId}/download?projectId=${encodeURIComponent(projectId)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-emerald-400 hover:underline font-mono text-[11px]"
                  >
                    {`${state.docNumber} Rev ${state.revisionLetter} · Preview`}
                  </a>
                )}
                {state.kind === "error" && <span className="text-red-400">{state.message}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
