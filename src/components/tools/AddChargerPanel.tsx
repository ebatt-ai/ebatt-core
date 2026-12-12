"use client";
/**
 * AddChargerPanel — EBATT-335 Sprint 2 (spec §4.4).
 *
 * The Add Charger drawer: mounts the DCSC modular sections (load profile,
 * environment) prefilled from live IEEE 485 sizing state, drives the existing
 * recommend flow, and on accept persists the result through the reusable
 * useDcSystemSave hook (DCSC_REPORT PDF + stage-3 ProjectContext patch, via P07).
 *
 * The parent mounts this only when open (Sprint 3: `{open && result && <.../>}`),
 * so useDcConfiguratorState's auth/calculate effects run only while the drawer is
 * actually open. The form itself is the shared DcConfiguratorStack — one layout
 * for this drawer and the standalone DCSC page (2026-08-14 flatten). This entry
 * point still mounts DcRecommendationCards with no onSend — the studio bridge is
 * not part of it (§4.4).
 */
import React from "react";
import { Modal } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { DcConfiguratorStack } from "@/components/tools/DcConfiguratorStack";
import { DcRecommendationCards } from "@/components/tools/DcRecommendationCards";
import { useDcConfiguratorState } from "@/hooks/useDcConfiguratorState";
import { useDcSystemSave } from "@/hooks/useDcSystemSave";
import type { DcSystemSaveResult } from "@/hooks/useDcSystemSave";
import { prefillToFormState } from "@/lib/dc-systems/ieee485-charger-prefill";
import type { DcChargerPrefill } from "@/lib/dc-systems/ieee485-charger-prefill";
import {
  DESIGN_AID_NOTE,
  PROCUREMENT_FIGURE_NOTE,
  PROCUREMENT_FLOOR_WARNING,
} from "@/lib/calculations/shared/reference-only-parameters";

export interface AddChargerPanelProps {
  open: boolean;
  onClose: () => void;
  prefill: DcChargerPrefill;
  projectId: string | null;
  projectName: string | null;
  onAccepted: (r: DcSystemSaveResult) => void;
}

export function AddChargerPanel({
  open,
  onClose,
  prefill,
  projectId,
  projectName,
  onAccepted,
}: AddChargerPanelProps): React.JSX.Element | null {
  // Seed the form on mount from the IEEE 485 prefill (one continuous row at the
  // standing-load watts, snapped voltage, C/10-or-C/5 recharge). The parent
  // conditionally mounts this component, so the hook (and its auth/calculate
  // effects) only runs while the drawer is open.
  const s = useDcConfiguratorState(prefillToFormState(prefill));
  const dcSave = useDcSystemSave();

  const onAccept = React.useCallback(async (): Promise<void> => {
    if (!projectId || s.recommendStatus !== "ready" || !s.recommendation) return;
    try {
      const r = await dcSave.saveToProject({
        projectId,
        projectName,
        form: s.form,
        result: s.recommendation,
      });
      onAccepted(r); // charger rating → parent chip
      onClose(); // only after a resolved save
    } catch {
      // Save failed — the hook has set dcSave.error (rendered below). Keep the
      // modal open (no onClose) so the engineer can retry; nothing to rethrow.
    }
  }, [
    projectId,
    projectName,
    s.form,
    s.recommendation,
    s.recommendStatus,
    dcSave,
    onAccepted,
    onClose,
  ]);

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add Charger"
      widthClass="max-w-3xl"
    >
      <div className="space-y-4">
        {/* EBATT-486 Sprint 2 (#721) — ADR-017 ruling (e), owner 2026-09-02: the
            IEEE 485 engine's capacity IS the procurement figure and the DCSC's
            energy-method capacity is not. This block previously said the inverse.
            PROCUREMENT_FIGURE_NOTE is referenced by SYMBOL, never pasted — a
            retyped literal is how this drawer's claim drifted from the ruling in
            the first place (SPEC §1.5 Correction A). */}
        <div className="space-y-1 text-xs text-ink-3">
          <p data-testid="add-charger-procurement-figure">
            IEEE 485 required capacity:{" "}
            <span className="font-mono tabular-nums text-ink">
              {prefill.requiredCapacityAh} Ah
            </span>{" "}
            — {PROCUREMENT_FIGURE_NOTE}
          </p>
          {prefill.voltageSnapped && (
            <p>
              Sized bus {prefill.rawSystemVoltage} V snapped to the nearest
              catalog voltage {prefill.nominalBatteryVoltage} V — no catalog
              systems exist at the exact sized voltage.
            </p>
          )}
        </div>

        {/* The shared single-scroll form (load table + environment + recommend
            button) — one implementation for this drawer and the standalone
            DCSC page (2026-08-14 flatten). */}
        <DcConfiguratorStack state={s} showSignInHint />

        {s.recommendStatus === "ready" && s.recommendation && (
          <div className="space-y-2">
            {/* EBATT-486 Sprint 3 — PRD §9.2 ruling (2)
                (docs/prds/IEEE485-DCSC-RELATIONSHIP.md:422-452), owner
                2026-08-17: the DCSC never supersedes IEEE 485. A DISCLOSURE,
                not a filter — this changes no selection logic and touches
                nothing under src/lib/calculations/server/dc-system/ (owner
                decision 5(c) scopes the warning to this drawer only).
                Strict `<`: equality is NOT a violation — a DCSC requirement
                exactly at the IEEE 485 figure satisfies the floor, and warning
                there would train engineers to ignore the line.
                PROCUREMENT_FLOOR_WARNING by SYMBOL, never pasted, for the same
                reason as PROCUREMENT_FIGURE_NOTE above. */}
            {s.recommendation.requirement.optimumBatteryCapacityAh <
              prefill.requiredCapacityAh && (
              <p
                role="note"
                data-testid="add-charger-procurement-floor"
                className="p-3 rounded border border-warn/30 bg-warn/10 text-sm text-ink-2"
              >
                {PROCUREMENT_FLOOR_WARNING}
              </p>
            )}
            <DcRecommendationCards result={s.recommendation} />
            {/* EBATT-486 Sprint 2 — ADR-017 (e)'s other half, on the DCSC side of
                the drawer. STATIC and input-independent, the sibling of the label
                DcRequirementPanel renders on the standalone page
                (DcRecommendationCards.tsx:232). The drawer never mounts that panel
                (SPEC §1.5 Correction A), so before this spec it carried NO
                design-aid disclosure at all. By SYMBOL — see the disclosure
                guard's case A-3, which scans registered surfaces for the sentence
                as a raw literal. */}
            <p data-testid="add-charger-design-aid" className="text-xs text-ink-3">
              {DESIGN_AID_NOTE}
            </p>
          </div>
        )}

        {/* Accept gate + no-project affordance (parallel to the IEEE 485
            H₂-vent save affordance, §3 step 5 / §4.4). */}
        <div className="space-y-2 border-t border-rim-hair pt-3">
          {projectId === null ? (
            <p className="text-sm text-ink-3">
              Set an active project to save this charger.
            </p>
          ) : (
            <>
              <Button
                variant="primary"
                disabled={dcSave.saving || s.recommendStatus !== "ready"}
                onClick={() => {
                  void onAccept();
                }}
              >
                {dcSave.saving ? "Saving…" : "Accept & save charger"}
              </Button>
              {dcSave.error !== null && (
                <p className="text-sm text-fault">{dcSave.error}</p>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
