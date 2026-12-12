"use client";
/**
 * useDcSystemSave — EBATT-335 Sprint 2 (spec §4.3).
 *
 * Reusable accept→persist hook that factors P07's DCSC save orchestration
 * (verified against CosmicDcSystemConfigurator.tsx:67-128) so the Add Charger
 * drawer stays small and P07's B1-proof component is left byte-unchanged.
 *
 * The one difference from P07: the caller (the drawer) already holds a RESOLVED
 * projectId (threaded from the IEEE 485 parent's pcProject), so `saveToProject`
 * takes it as an explicit argument — no `usePendingSave`, no
 * `AttachToProjectModal` here. Same persistence path: build the snapshot, render
 * the DCSC_REPORT PDF client-side via a DYNAMIC `@react-pdf/renderer` import
 * (never hoisted to a top-level import — keeps the react-pdf chunk lazy and
 * guard:worker clean; plan R2), save it as DCSC_REPORT/S0 through
 * useSaveToProject, then PATCH the ProjectContext with the P07 patch
 * (dcSystemResult + stage). Throws on a non-ok PATCH so the drawer can keep its
 * modal open on failure.
 */
import React from "react";
import { useSaveToProject } from "@/hooks/useSaveToProject";
import {
  buildDcSystemResult,
  buildDcSystemPatch,
  buildDcReportProps,
} from "@/lib/dc-systems/dc-persistence";
import type {
  DcConfiguratorFormState,
  DcRecommendApiResult,
} from "@/lib/dc-systems/configurator-form";

/** The charger rating + battery capacity surfaced to the parent chip. */
export interface DcSystemSaveResult {
  chargerRatingA: number; // result.requirement.optimumChargerContinuousRatingA
  batteryCapacityAh: number; // result.requirement.optimumBatteryCapacityAh
}

export interface UseDcSystemSaveReturn {
  saveToProject: (args: {
    projectId: string;
    projectName?: string | null;
    form: DcConfiguratorFormState;
    result: DcRecommendApiResult;
  }) => Promise<DcSystemSaveResult>;
  saving: boolean;
  error: string | null;
}

export function useDcSystemSave(): UseDcSystemSaveReturn {
  const { save } = useSaveToProject();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const saveToProject = React.useCallback(
    async (args: {
      projectId: string;
      projectName?: string | null;
      form: DcConfiguratorFormState;
      result: DcRecommendApiResult;
    }): Promise<DcSystemSaveResult> => {
      const { projectId, projectName, form, result } = args;
      setSaving(true);
      setError(null);
      try {
        const savedAt = new Date().toISOString();
        const snapshot = buildDcSystemResult(form, result, savedAt);
        const props = buildDcReportProps(snapshot, {
          projectName: projectName ?? undefined,
          generatedAt: savedAt,
        });
        // Client-side PDF render (DYNAMIC import — @react-pdf never loads until
        // the first save and never runs server-side, so guard:worker stays
        // clean; plan R2 — MUST remain `await import`, never a top-level import).
        const { pdf } = await import("@react-pdf/renderer");
        const { default: DcSystemConfigReportPDF } = await import(
          "@/components/tools/DcSystemConfigReportPDF"
        );
        // pdf() is typed for ReactElement<DocumentProps>; the report is that
        // Document typed by its own props — `as never` bridges without `any`.
        const blob = await pdf(
          React.createElement(DcSystemConfigReportPDF, props) as never,
        ).toBlob();
        await save({
          pdfBlob: blob,
          projectId,
          docType: "DCSC_REPORT",
          status: "S0",
          title: "DC System Configuration",
        });
        const patch = buildDcSystemPatch({
          snapshot,
          priorStage: 0,
        });
        const res = await fetch(
          `/api/v1/projects/${encodeURIComponent(projectId)}`,
          {
            method: "PATCH",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(patch),
          },
        );
        if (!res.ok) throw new Error(`project patch failed: ${res.status}`);
        return {
          chargerRatingA: result.requirement.optimumChargerContinuousRatingA,
          batteryCapacityAh: result.requirement.optimumBatteryCapacityAh,
        };
      } catch (e) {
        // Surface a human-readable message for the drawer, then rethrow so the
        // caller's onAccept can decide whether to close (it keeps the modal
        // open on failure). Not swallowed — no bare catch (quality gate).
        setError(e instanceof Error ? e.message : "Failed to save charger");
        throw e;
      } finally {
        setSaving(false);
      }
    },
    [save],
  );

  return { saveToProject, saving, error };
}
