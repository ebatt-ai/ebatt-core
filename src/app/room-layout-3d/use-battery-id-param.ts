"use client";
/**
 * BATTID (programme dsc-battery-identity, D2 + D3; #1119, #1120): a `batteryId` URL param (the AI chat's layout link,
 * tool-action-footer.tsx buildLayoutUrl) names a catalogue battery. Its nominal voltage replaces a URL-derived block
 * voltage, and its model and manufacturer fill the identity. GET /api/v1/batteries/:id needs a session
 * ([id]/route.ts authenticateRequest), so for an anonymous visitor the lookup is null and the URL's values stand.
 */
import { useEffect } from "react";
import type { ProjectContext } from "@/lib/project-context/types";
import type { FormState } from "./DesignFormPanel";

export interface CatalogBatteryIdentity {
  batteryId: string;
  model: string;
  manufacturer: string;
  nominalVoltageV: number;
  /** EBATT-820: the catalogue row's chemistry, or null when the body carries none. */
  chemistry: string | null;
}

/** The param when the by-id route would accept it (its idSchema: a positive integer), else null. */
export function batteryIdParam(params: URLSearchParams): string | null {
  const raw = params.get("batteryId");
  return raw !== null && /^[1-9]\d{0,9}$/.test(raw) ? raw : null;
}

/** The catalogue battery, or null on a non-2xx (401 anonymous, 404 unknown), a malformed body or a network error. */
export async function fetchCatalogBattery(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<CatalogBatteryIdentity | null> {
  try {
    const res = await fetchImpl(`/api/v1/batteries/${id}`, { cache: "no-store", credentials: "same-origin" });
    if (!res.ok) return null;
    const data = (await res.json()) as { success?: boolean; result?: { battery?: Record<string, unknown> } };
    const b = data.result?.battery;
    if (data.success !== true || typeof b?.model_name !== "string" || typeof b.manufacturer !== "string") return null;
    const v = b.nominal_voltage;
    if (typeof v !== "number" || !Number.isFinite(v) || !(v > 0)) return null;
    const chemistry = typeof b.chemistry === "string" && b.chemistry !== "" ? b.chemistry : null;
    return { batteryId: id, model: b.model_name, manufacturer: b.manufacturer, nominalVoltageV: v, chemistry };
  } catch {
    return null; // network error or a non-JSON body: the URL's own values stand (J3)
  }
}

/** The form once the lookup lands. A battery another catalogue source already set (a pick, the hand-off) is kept
 *  whole; otherwise the catalogue voltage replaces the URL-derived or default value (D2). */
export function catalogBatteryFields(prev: FormState, c: CatalogBatteryIdentity): FormState {
  if (prev.batteryVoltageSource?.kind === "catalog") return prev;
  return {
    ...prev,
    batteryNominalVoltage: String(c.nominalVoltageV),
    batteryVoltageSource: { kind: "catalog", catalogV: c.nominalVoltageV },
    batteryId: c.batteryId,
    batteryModel: c.model,
    batteryManufacturer: c.manufacturer,
    batteryChemistry: c.chemistry ?? undefined,
  };
}

/** Without a project only (ProjectContext wins, use3DHydration.ts:8-9). A project that resolves mid-flight, or an
 *  unmount, drops the result. */
export function useBatteryIdParam(
  project: ProjectContext | null,
  setForm: React.Dispatch<React.SetStateAction<FormState>>,
): void {
  useEffect(() => {
    if (project) return;
    const id = batteryIdParam(new URLSearchParams(window.location.search));
    if (!id) return;
    let cancelled = false;
    void fetchCatalogBattery(id).then((c) => {
      if (c && !cancelled) setForm((prev) => catalogBatteryFields(prev, c));
    });
    return () => { cancelled = true; };
  }, [project, setForm]);
}
