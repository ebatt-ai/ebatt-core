"use client";

import { type RefObject, useCallback, useState } from "react";
import { Download, Loader2 } from "lucide-react";

import type { SceneControllerHandle } from "./canvas/SceneController";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import { sceneToRoomPlan } from "@/lib/3d/scene-to-room-plan";
import { UnsupportedRotationError } from "@/lib/3d/unit-front";

type ExportButtonOverlayProps = {
  controllerRef: RefObject<SceneControllerHandle | null>;
  /** EBATT-312: when present, renders the "Export DXF" button.
   *  EBATT-632: systemVoltage keys enclosed units' front working space (absent ⇒ no key). */
  dxf?: { projectId: string; sceneData: SceneData; systemVoltage?: number };
};

/**
 * Export button rendered as a plain HTML overlay anchored to the canvas
 * wrapper (NOT inside the R3F Canvas). BUG-FIX-144.
 */
export default function ExportButtonOverlay({
  controllerRef,
  dxf,
}: ExportButtonOverlayProps): React.ReactElement {
  const [exporting, setExporting] = useState(false);
  const [dxfExporting, setDxfExporting] = useState(false);
  const [dxfError, setDxfError] = useState<string | null>(null);

  const handleExport = useCallback(async (): Promise<void> => {
    const controller = controllerRef.current;
    if (!controller) return;

    setExporting(true);
    try {
      await controller.exportScene();
    } catch {
      // Export failure is non-critical — user sees loading state end
    } finally {
      setExporting(false);
    }
  }, [controllerRef]);

  // EBATT-312: serialize server-side (the serializer must NOT be imported
  // client-side — bundle budget, spec §7) — fetch → blob → <a download>
  // (the gltf-exporter.ts link-click pattern).
  const handleDxfExport = useCallback(async (): Promise<void> => {
    if (!dxf || dxfExporting) return;

    setDxfExporting(true);
    setDxfError(null);
    try {
      const room = sceneToRoomPlan(dxf.sceneData, dxf.systemVoltage);
      const res = await fetch(`/api/v1/projects/${dxf.projectId}/drawings/dxf`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ room }),
      });
      if (!res.ok) {
        setDxfError(`DXF export failed (HTTP ${res.status}). Try again.`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `floor-plan-${dxf.projectId}.dxf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      // EBATT-767 (OD-3): an unsupported turn is the user's to see (no request was sent).
      if (err instanceof UnsupportedRotationError) setDxfError(err.message);
      // EBATT-817 (D3): every other failure is visible too — no silent reset, no bare catch.
      else setDxfError("DXF export failed before the server answered. Try again.");
    } finally {
      setDxfExporting(false);
    }
  }, [dxf, dxfExporting]);

  return (
    <div
      data-testid="export-button"
      className="flex flex-col gap-2"
      style={{
        position: "absolute",
        top: 80,
        right: 16,
        pointerEvents: "auto",
        zIndex: 10,
      }}
    >
      <button
        onClick={handleExport}
        disabled={exporting}
        className="flex items-center gap-2 rounded-lg bg-slate-800/90 border border-slate-600 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors backdrop-blur-sm shadow-lg"
      >
        {exporting ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Exporting...
          </>
        ) : (
          <>
            <Download className="h-4 w-4" />
            Export 3D
          </>
        )}
      </button>
      {dxf && (
        <>
          <button
            onClick={handleDxfExport}
            disabled={dxfExporting}
            data-testid="export-dxf-button"
            className="flex items-center gap-2 rounded-lg bg-slate-800/90 border border-slate-600 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-700/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors backdrop-blur-sm shadow-lg"
          >
            {dxfExporting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Exporting...
              </>
            ) : (
              <>
                <Download className="h-4 w-4" />
                Export DXF
              </>
            )}
          </button>
          {dxfError && (
            <p role="alert" data-testid="export-dxf-error"
              className="max-w-xs rounded bg-slate-900/90 px-2 py-1 text-xs text-red-400">{dxfError}</p>
          )}
        </>
      )}
    </div>
  );
}
