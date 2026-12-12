"use client";

import React from "react";
import dynamic from "next/dynamic";
import { Plate } from "@/components/ui/Plate";
import { DcConfiguratorStack } from "@/components/tools/DcConfiguratorStack";
import {
  DcRecommendationCards,
  DcRequirementPanel,
} from "@/components/tools/DcRecommendationCards";
import { useDcConfiguratorState } from "@/hooks/useDcConfiguratorState";
import {
  escalateToStudio,
  ESCALATE_FAILED_COPY,
  ESCALATE_NOT_PUBLISHED_COPY,
  ESCALATE_SIGNED_OUT_COPY,
} from "@/lib/dc-systems/escalate-client";
import type { DcSendChoice } from "@/lib/dc-systems/send-to-studio";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
// EBATT-330 Sprint 4 — visible save chip + shared attach-to-project modal, and
// the Sprint-2 mapping helpers that turn the live recommend result into the
// persisted snapshot / stage-3 patch / DCSC_REPORT PDF props.
import { SaveChip } from "@/components/projects/SaveChip";
import { AttachToProjectModal } from "@/components/projects/AttachToProjectModal";
import { usePendingSave } from "@/hooks/usePendingSave";
import { useSaveToProject } from "@/hooks/useSaveToProject";
import { useProjectContext } from "@/hooks/useProjectContext";
// EBATT-546 (#1132): open with the values the project holds.
import { openDcConfiguratorForm } from "@/lib/project-context/calculator-hydrate";
import type { DcConfiguratorOpen, DcPrefillField } from "@/lib/project-context/calculator-hydrate";
import {
  buildDcSystemResult,
  buildDcSystemPatch,
  buildDcReportProps,
  hasMomentaryLoad,
} from "@/lib/dc-systems/dc-persistence";
import type { DcLoadFormRow } from "@/lib/dc-systems/configurator-form";
// EBATT-336 Sprint 3 — DCSC → RFQ card action (mirrors the IEEE 485 path).
import { useRequestQuote, buildDcscQuoteTitle, serializeDcscSourceData } from "@/hooks/useRequestQuote";
import type { DcscQuoteChoice } from "@/hooks/useRequestQuote";
import { dcscPickSourceFields, dcscSizingPremises } from "@/lib/quotes/dcsc-source-data";
import { buildCalculationInput } from "@/lib/dc-systems/configurator-form";

/** EBATT-684: the copy shown for each failed escalation outcome. */
const ESCALATE_COPY: Record<"signed_out" | "not_published" | "failed", string> = {
  signed_out: ESCALATE_SIGNED_OUT_COPY,
  not_published: ESCALATE_NOT_PUBLISHED_COPY,
  failed: ESCALATE_FAILED_COPY,
};

/** EBATT-546: how the pre-fill note names each field. */
const PREFILL_LABELS: Record<DcPrefillField, string> = {
  nominalBatteryVoltage: "nominal battery voltage",
  batteryTemperatureDegreesC: "battery temperature",
  designMarginPercent: "design margin",
  loads: "load profile",
  loadDuration: "load duration (backup time)", // EBATT-554
};

/**
 * DC System Configurator (EBATT-305, flattened 2026-08-14) — pure pass-through
 * over useDcConfiguratorState: the hook owns form state, auth, and both API
 * flows. The form is the shared single-scroll DcConfiguratorStack — every
 * input (nominal voltage included) visible with no section navigation; the
 * CalculatorShell stepper this replaced hid the environment step behind a
 * rail item that rendered pre-checked, which users read as "already done".
 * This page keeps the DCSC-only surfaces on top of the stack: requirement
 * side panel, Send-to-Studio, RFQ, save-to-project.
 */
export function CosmicDcSystemConfigurator(): React.JSX.Element {
  const s = useDcConfiguratorState();

  // EBATT-330 Sprint 4 — ProjectContext read, guarded so the tool still renders
  // without a provider (parallel to CosmicIEEE485SizingCalculator.tsx:185-190).
  let pcCtx: ReturnType<typeof useProjectContext> | null = null;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- intentional: try/catch lets the tool render without a provider (tests / provider-less routes)
  try { pcCtx = useProjectContext(); } catch { /* tool works without provider */ }

  // EBATT-546 (#1132, D-1): open once with the values the project holds. The provider fetches
  // the project after the first render, so this runs when it arrives. A form the user already
  // edited is kept: every hook op gives the form a new identity (useDcConfiguratorState.ts:73-94).
  const openedFormRef = React.useRef(s.form);
  const hydratedRef = React.useRef(false);
  const [prefill, setPrefill] = React.useState<{ open: DcConfiguratorOpen; projectName: string } | null>(null);
  const project = pcCtx?.project ?? null;
  React.useEffect(() => {
    if (hydratedRef.current || !project) return;
    hydratedRef.current = true;
    if (s.form !== openedFormRef.current) return;
    const open = openDcConfiguratorForm(project);
    if (open.fields.length === 0) return;
    s.patchForm(open.patch);
    setPrefill({ open, projectName: project.name });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: pre-fill once; re-running on form edits would overwrite user input
  }, [project]);

  // Save orchestration primitives (EBATT-328): `pending` runs the caller's save
  // immediately when a project is active, otherwise opens the shared attach
  // modal and runs the queued save against the id the modal resolves.
  const pending = usePendingSave();
  const { save } = useSaveToProject();
  const [saved, setSaved] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  // EBATT-765 Amendment 1: the loads the on-screen recommendation was asked for.
  const recommendedLoadsRef = React.useRef<DcLoadFormRow[]>([]);
  // EBATT-357 (row 23): surface for the request-quotes guard below, so the
  // handler can never return without either a POST or a visible reason.
  const [quoteGuardError, setQuoteGuardError] = React.useState<string | null>(null);

  // EBATT-330 Sprint 4 — SaveChip click handler (the load-bearing B1 fix).
  // The spec's §5 sample persists RA-1 via pcCtx.patchContext, which SILENTLY
  // DROPS the snapshot + stage-3 patch on the no-project→attach path: the action
  // re-runs after AttachToProjectModal.pick() has called activate(id), but the
  // captured pcCtx closure is still the old render's value (project === null),
  // so patchContext's `if (!project) return` guard no-ops. Instead we hand
  // requestSave a project-id-PARAMETERISED action and persist via a DIRECT PATCH
  // to /api/v1/projects/{resolvedId}. The server does stage = MAX(stage, ?), so
  // a zero prior stage is correct on BOTH the active-project and attach paths
  // (no branch on pcCtx.project). Mirrors the EBATT-328 Sprint-4
  // persistToProject fix.
  const onSaveClick = React.useCallback((): void => {
    const result = s.recommendation;
    if (!result) return;
    pending.requestSave(async (projectId: string): Promise<void> => {
      setSaving(true);
      try {
        const savedAt = new Date().toISOString();
        // EBATT-765 Amendment 1: the momentary flag follows the recommended loads, not the
        // form at save time (the hook keeps the recommendation across later form edits).
        const snapshot = buildDcSystemResult(
          { ...s.form, loads: recommendedLoadsRef.current },
          result,
          savedAt,
        );
        const props = buildDcReportProps(snapshot, {
          // May be blank on the attach path (only the resolved id is threaded,
          // not the name); persisted snapshot + stage are correct, and the chip
          // shows the right name after re-render. Non-blocking (plan R2).
          projectName: pcCtx?.project?.name ?? undefined,
          generatedAt: savedAt,
        });
        // Client-side PDF render (dynamic import — @react-pdf never loads until
        // the first save, and never runs server-side, so guard:worker stays clean).
        const { pdf } = await import("@react-pdf/renderer");
        const { default: DcSystemConfigReportPDF } = await import(
          "@/components/tools/DcSystemConfigReportPDF"
        );
        // pdf() is typed for ReactElement<DocumentProps>; the report is that
        // Document typed by its own props — `as never` bridges without `any`.
        const blob = await pdf(
          React.createElement(DcSystemConfigReportPDF, props) as never,
        ).toBlob();
        // RA-2: doc save against the RESOLVED projectId (never a stale closure).
        await save({
          pdfBlob: blob,
          projectId,
          docType: "DCSC_REPORT",
          status: "S0",
          title: "DC System Configuration",
        });
        // RA-1: persist snapshot + stage-3 patch against the RESOLVED projectId
        // via a direct PATCH — B1-proof (see the block comment above).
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
        // Refresh the provider so the chip name/id + workspace pill reflect the
        // save. Optional-chained — a provider-less render simply skips it.
        await pcCtx?.activate?.(projectId);
        // R6: flip to "Saved" ONLY after BOTH awaited ops resolve (never
        // Boolean(project)) — a failed PATCH throws above and leaves saved=false.
        setSaved(true);
      } finally {
        setSaving(false);
      }
    });
  }, [pending, save, s.form, s.recommendation, pcCtx]);

  // EBATT-684 (spec §4.7): persist the escalation on the project, then FULL navigation to the
  // studio with ?projectId= (A5) — the provider reads it before its stored id. No activate().
  const [escalateError, setEscalateError] = React.useState<string | null>(null);
  const activeProjectId = pcCtx?.project?.id ?? null;
  const handleSend = React.useCallback(
    async (rec: DcRecommendOptionPayload, choice: DcSendChoice): Promise<void> => {
      if (!s.recommendation) return;
      setEscalateError(null);
      const outcome = await escalateToStudio({
        projectId: activeProjectId, rec, choice, result: s.recommendation, form: s.form,
      });
      if (outcome.ok) {
        window.location.assign(`/design-studio?projectId=${encodeURIComponent(outcome.projectId)}`);
        return;
      }
      setEscalateError(ESCALATE_COPY[outcome.reason]);
    },
    [activeProjectId, s.form, s.recommendation],
  );

  // EBATT-336 Sprint 3 — DCSC → RFQ. Title is card-independent (requirement
  // only), so it lives in the hook config; the per-card payload is supplied per
  // click via requestDcQuote's override (Phase 2). Hook called unconditionally
  // at top level (no early return precedes it) — rules-of-hooks safe.
  const dcRequirement = s.requirement;
  // EBATT-766: the form cannot supply the premises (a field is ""), though a stale
  // requirement may still be set (useDcConfiguratorState never clears it).
  const quoteInputMissing = buildCalculationInput(s.form) === null;
  const { requestQuote: requestDcQuote } = useRequestQuote({
    sourceType: "dcsc_configurator",
    title: dcRequirement
      ? buildDcscQuoteTitle(
          s.form.nominalBatteryVoltage, // already a number (configurator-form.ts)
          dcRequirement.optimumBatteryCapacityAh,
          dcRequirement.optimumChargerContinuousRatingA,
        )
      : "",
    sourceDataJson: "", // per-click via override (Phase 2)
    projectId: pcCtx?.project?.id ?? null, // active project or null
  });

  const handleRequestQuotes = React.useCallback(
    (rec: DcRecommendOptionPayload, choice: DcscQuoteChoice): void => {
      const input = buildCalculationInput(s.form); // EBATT-766: the premises of this sizing
      if (!dcRequirement || input === null) {
        // EBATT-357 (row 23): never fail silently. A guard that returns with no
        // POST, no navigation and no message is what made row 23 undiagnosable.
        setQuoteGuardError(
          dcRequirement
            ? "Complete the load profile and environment before requesting quotes."
            : "The sizing requirement is still calculating — try again in a moment.",
        );
        return;
      }
      setQuoteGuardError(null);
      requestDcQuote({
        sourceDataJson: serializeDcscSourceData({
          nominalBatteryVoltage: s.form.nominalBatteryVoltage,
          requirement: dcRequirement,
          premises: dcscSizingPremises(input),
          choice,
          ...dcscPickSourceFields(rec), // EBATT-645/678/679/729 pick fields, one place
        }),
        // EBATT-679: dc_systems.id (one version). The server resolves version and publisher;
        // genericSystemId is a catalogue code, never the row id.
        standardSystemId: rec.system.id,
      });
    },
    [dcRequirement, requestDcQuote, s.form],
  );

  // EBATT-765 Amendment 1: remember the loads each recommendation was asked for, so the
  // saved momentary flag describes the numbers being saved, not the form at save time.
  // s.runRecommend reads this render's form, so the ref and the request share one snapshot.
  const stackState: typeof s = {
    ...s,
    runRecommend: (): Promise<void> => {
      recommendedLoadsRef.current = s.form.loads;
      return s.runRecommend();
    },
  };

  // Right panel, in priority order (plan D5): sign-in CTA → calculated
  // requirement → calculate error → idle/loading hint.
  let rightPanel: React.ReactNode;
  if (s.auth === "unauthenticated") {
    rightPanel = (
      <div className="space-y-2">
        <p className="text-sm text-ink-2">
          The sizing calculation runs server-side and requires an account.
          Building the load profile and environment works without one.
        </p>
        <a
          href="/auth/login?returnTo=/tools/dc-system-configurator"
          className="inline-block text-sm text-rim underline underline-offset-2 hover:text-rim-deep"
        >
          Sign in to run the sizing calculation
        </a>
      </div>
    );
  } else if (s.requirementStatus === "ready" && s.requirement) {
    // EBATT-765: "ready" implies every row was complete when this requirement was asked for
    // (useDcConfiguratorState sets "idle" otherwise), so the form's rows are the calculated ones.
    rightPanel = (
      <DcRequirementPanel requirement={s.requirement} momentaryLoadPresent={hasMomentaryLoad(s.form.loads)} />
    );
  } else if (s.requirementStatus === "error") {
    rightPanel = (
      <p className="text-sm text-fault">
        {s.errorMessage ?? "Calculation failed"}
      </p>
    );
  } else {
    rightPanel = (
      <p className="text-sm text-ink-3">
        {s.requirementStatus === "loading"
          ? "Calculating…"
          : "Complete the load profile and environment to see the calculated requirement."}
      </p>
    );
  }

  // Flatten (2026-08-14): no section switch remains, so scrolling the results
  // region into view is the "show me the result" gesture the old rail advance
  // provided. Optional call — jsdom has no scrollIntoView.
  const resultsRef = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (s.recommendStatus === "ready") {
      resultsRef.current?.scrollIntoView?.({
        behavior: "smooth",
        block: "nearest",
      });
    }
  }, [s.recommendStatus]);

  return (
    <div className="flex flex-col md:flex-row">
      {/* Main column — the shared single-scroll form, then the results. */}
      <div className="flex-1 min-w-0 md:pr-6">
        {/* EBATT-546: the pre-fill note. Not an <aside>: e2e/fixtures/dcsc-gate-state.ts
            reads the page's only <aside> (below). */}
        {prefill && (
          <div data-testid="dcsc-prefill-note" className="mb-4 space-y-1 text-xs text-ink-3">
            <p>
              Pre-filled from {prefill.projectName}:{" "}
              {prefill.open.fields
                .map((f) =>
                  f === "designMarginPercent" && prefill.open.marginFromIeee485
                    ? "design margin (IEEE 485 result)"
                    : PREFILL_LABELS[f],
                )
                .join(", ")}
              .
            </p>
            {prefill.open.voltageFrom !== null && (
              <p>
                Project voltage {prefill.open.voltageFrom} V snapped to the nearest catalog voltage{" "}
                {prefill.open.patch.nominalBatteryVoltage} V — no catalog systems exist at the exact
                project voltage.
              </p>
            )}
            {prefill.open.temperatureFrom !== null && (
              <p>
                Project temperature {prefill.open.temperatureFrom} °C is not a tabulated value;{" "}
                {prefill.open.patch.batteryTemperatureDegreesC} °C is selected.
              </p>
            )}
          </div>
        )}
        <DcConfiguratorStack state={stackState}>
          {/* EBATT-357 (row 23) — the request-quotes guard, made visible.
              Gated on dcRequirement === null as well (attempt-01 review finding
              C1): setQuoteGuardError(null) runs only on the success path, so
              without this gate the "still calculating" message outlives the
              condition it asserts once the requirement arrives — a claim the
              runtime no longer backs. A render gate rather than a clearing
              effect: it cannot fire out of order and has no dependency array to
              get wrong. The residual state value is inert — the next guard hit
              re-sets the identical string. EBATT-766: the gate covers both guard
              conditions, a missing requirement or a form that cannot supply the
              premises (quoteInputMissing). */}
          {quoteGuardError !== null && (dcRequirement === null || quoteInputMissing) && (
            <p className="text-sm text-fault">{quoteGuardError}</p>
          )}
        </DcConfiguratorStack>

        <div ref={resultsRef} className="mt-6">
          {s.recommendStatus === "ready" && s.recommendation ? (
            <>
              {/* R-t1: sending needs an account; signed out, the sign-in panel is the prompt. */}
              <DcRecommendationCards
                result={s.recommendation}
                onSend={s.auth === "unauthenticated" ? undefined : handleSend}
                onRequestQuotes={handleRequestQuotes}
              />
              {escalateError !== null && <p role="alert" className="mt-2 text-sm text-fault">{escalateError}</p>}
              {/* EBATT-330 Sprint 4 — persistent save-to-project chip below the cards */}
              <div className="mt-4">
                <SaveChip
                  saved={saved}
                  projectName={pcCtx?.project?.name ?? null}
                  projectId={pcCtx?.project?.id ?? null}
                  saveLabel="Save to project"
                  saving={saving}
                  onSave={onSaveClick}
                  testId="dcsc-save-chip"
                />
              </div>
              {/* Shared attach-to-project modal. Guarded mount (EBATT-328 Sprint-4
                  lesson): it calls the throwing useProjectContext() at mount and this
                  component previously had no provider consumer, so an always-mounted
                  modal would crash provider-less renders. attachOpen only flips true
                  after an in-provider click, so behaviour is identical for users. */}
              {pending.attachOpen && (
                <AttachToProjectModal
                  open={pending.attachOpen}
                  onClose={() => {
                    pending.cancelAttach();
                  }}
                  onAttached={pending.resolveAttach}
                />
              )}
            </>
          ) : (
            <p className="text-sm text-ink-3">
              Complete the form and select Get recommendations.
            </p>
          )}
        </div>
      </div>

      {/* Right panel — the page's ONLY <aside>: e2e/fixtures/dcsc-gate-state.ts
          reads it by that bare selector, so nothing else on this page may render
          an <aside>. Same Plate conventions CalculatorShell used. */}
      <aside className="shrink-0 p-4 md:w-72 border-t border-rim-hair md:border-t-0 md:border-l md:border-rim-hair">
        <Plate level={2} accent="rim">
          <div className="p-4">{rightPanel}</div>
        </Plate>
      </aside>
    </div>
  );
}

// ssr:false wrapper (plan D2): page.tsx statically imports this module, so a
// literal dynamic self-import() would buy no extra code splitting — what is
// load-bearing is that the wizard body (and zod) never server-renders and
// stays in this route's client chunk (spec §2.5, FR-calc-9 precedent).
const DcSystemConfigurator = dynamic(
  () => Promise.resolve({ default: CosmicDcSystemConfigurator }),
  { ssr: false, loading: () => null },
);

export default DcSystemConfigurator;
