"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useH2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";
import { CalculatorShell } from "@/components/ui/CalculatorShell";
import { Button } from "@/components/ui/Button";
import { Kicker } from "@/components/ui/Kicker";
import { Num } from "@/components/ui/Num";
import { Pill } from "@/components/ui/Pill";
import { Plate } from "@/components/ui/Plate";
import { ResultTable } from "@/components/ui/ResultTable";
import { NumberInput } from "@/components/ui/NumberInput";
import { useAuthenticatedPDFDownload } from "@/hooks/useAuthenticatedPDFDownload";
import {
  useCalculatorAutoSave,
  predictNextRevisionLetter,
} from "@/hooks/useCalculatorAutoSave";
import { TierSelectionModal } from "./TierSelectionModal";
import {
  BATTERY_TYPES_H2 as BATTERY_TYPES,
  H2_CELL_VOLTAGES as CELL_VOLTAGES,
  CHARGING_METHODS,
  VENTILATION_TYPES,
} from "@/lib/calculations/shared/constants-public";
import {
  SAFETY_MARGIN_BASIS, SAFETY_DISTANCE_LABEL, SAFETY_DISTANCE_CAVEAT,
  STACK_EFFECT_NOTE, VERIFICATION_CLAIM, VERIFICATION_HREF,
  capacityBasisLabel,
  capacityBasisNote,
} from "@/lib/calculations/shared/h2-venting-copy";
// EBATT-328 Sprint 4 — visible save chip + shared attach-to-project modal
// (verbatim mirror of the reviewed Sprint-3 IEEE 485 wiring). useActiveProject
// is null-safe (this file mounts on provider-less routes too); the chip's
// name/id read from it, and generatePDFBlob threads the resolved id into
// saveDraft so the no-project→attach→save path can't hit saveDraft's stale
// active-project guard (R1 / the Sprint-3 B1 fix pattern).
import { SaveChip } from "@/components/projects/SaveChip";
import { AttachToProjectModal } from "@/components/projects/AttachToProjectModal";
import { usePendingSave } from "@/hooks/usePendingSave";
import { useActiveProject, useProjectContext } from "@/hooks/useProjectContext";
import { reportFileStamp } from "@/lib/reports/report-date";
// EBATT-329 Sprint 1 — restore ProjectContext write-back + Request-quote parity
// with the sibling Cosmic IEEE 485 calculator (transcribed from
// CosmicIEEE485SizingCalculator.tsx:184-274, :504-534, :719-726).
import {
  buildH2VentPatch,
  openH2VentForm,
  sameH2VentInputs,
  sameH2VentRoom,
  type H2VentInputs,
  type H2VentOpen,
} from "@/lib/project-context/calculator-hydrate";
import {
  useRequestQuote,
  buildH2VentingQuoteTitle,
  serializeH2VentingSourceData,
} from "@/hooks/useRequestQuote";
// EBATT-329 Sprint 2 — restore "Get Expert Review" parity with the IEEE 485
// sibling (transcribed from CosmicIEEE485SizingCalculator.tsx:143-147,:450-505,
// :1614-1666). AskAnExpertModal is a DEFAULT export. F1: the live component has
// no `pcProject`; project DATA comes from the null-safe useActiveProject() (:233),
// so openAskExpert reads activeProject?.id, not the spec sample's pcProject.
import AskAnExpertModal from "@/components/expert/AskAnExpertModal";

// Dynamic import of pdf function and HydrogenReport document (mirrors Legacy L71).
const getPDFGenerator = () =>
  Promise.all([
    import("@react-pdf/renderer").then((mod) => mod.pdf),
    import("./HydrogenVentingPDFReport").then((mod) => mod.HydrogenReport),
  ]);

// EBATT-COSMIC-008A-2 Sprint 2 — functional cosmic H2 form body consuming
// useH2VentingCalculatorState (FR-form-1, FR-form-3). All Legacy input sections
// (battery configuration, room dimensions, ventilation parameters) are reproduced
// with cosmic primitives. Results + PDF/tier-selection flow land in Sprint 3.

// Bridge: the hook stores inputs as strings; cosmic NumberInput is numeric.
const toNum = (s: string): number | "" =>
  Number.isFinite(parseFloat(s)) ? parseFloat(s) : "";

const SECTIONS = [
  { id: "battery-config", label: "Battery configuration", status: "current" as const },
  { id: "room-config", label: "Room & ventilation", status: "pending" as const },
  { id: "results", label: "Compliance results", status: "pending" as const },
];

export function CosmicHydrogenVentingCalculator() {
  const {
    batteryType,
    chargingMethod,
    numCells,
    batteryCapacity,
    dilutionFactor,
    length,
    width,
    height,
    batteryVolume,
    ventilationType,
    fanFlowRate,
    fanFlowMargin,
    fansInParallel,
    fanRedundancy,
    heightDifference,
    useStackEffect,
    deltaT,
    ambientTemp,
    altitude,
    apiResult,
    // EBATT-478 Sprint 2 (D1): Cosmic is the DEFAULT UI (ui-flag.ts DEFAULT_FLAG),
    // so until this was destructured every API error an anonymous visitor hit was
    // discarded and the panel sat silently on "Edit an input to run a calculation."
    apiError,
    isCalculating,
    results,
    isAuthenticatedRef,
    hasUserInteracted,
    setHasUserInteracted,
    setBatteryType,
    setChargingMethod,
    setNumCells,
    setBatteryCapacity,
    setDilutionFactor,
    setLength,
    setWidth,
    setHeight,
    setVentilationType,
    setFanFlowMargin,
    setFansInParallel,
    setFanRedundancy,
    setHeightDifference,
    setUseStackEffect,
    setDeltaT,
    setAmbientTemp,
    setAltitude,
    withInteraction,
  } = useH2VentingCalculatorState();

  const [currentSectionId, setCurrentSectionId] = useState<string>("battery-config");
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Consumer-owned PDF metadata (NOT in the hook — see hook header). Cosmic body
  // keeps these blank; they remain wired for parity with Legacy's pdfProps shape.
  const [projectName] = useState("");
  const [location] = useState("");

  const nominalVoltage = (
    (parseFloat(numCells) || 0) * (CELL_VOLTAGES[batteryType] || 2.0)
  ).toFixed(1);

  // EBATT-543 (#1128): the form as H2VentInputs — what a result is filed with (as
  // h2VentResult.inputs) and what the D-5 and D-6 guards compare against.
  const h2Inputs = useMemo<H2VentInputs>(
    () => ({
      batteryType, chargingMethod, numCells, batteryCapacity, dilutionFactor, length, width, height,
      ventilationType, fanFlowMargin, fansInParallel, fanRedundancy, heightDifference, useStackEffect,
      deltaT, ambientTemp, altitude,
    }),
    [
      batteryType, chargingMethod, numCells, batteryCapacity, dilutionFactor, length, width, height,
      ventilationType, fanFlowMargin, fansInParallel, fanRedundancy, heightDifference, useStackEffect,
      deltaT, ambientTemp, altitude,
    ],
  );
  // The form as the page opened: the hook's defaults, replaced by the pre-filled form.
  const openedInputsRef = useRef<H2VentInputs>(h2Inputs);
  const userChangedRef = useRef<boolean>(false);
  const hydratedRef = useRef<boolean>(false);
  const [prefill, setPrefill] = useState<H2VentOpen | null>(null);
  // EBATT-543 (D-6): set once the user changes the room this visit; only then is it written.
  const roomChangedRef = useRef<boolean>(false);

  // ── PDF/payment plumbing (FR-pdf-1) — mirrors Legacy L291/482/540-676 ──
  const pdfFileName = useMemo(
    () =>
      `hydrogen-ventilation-report-${batteryType}-${numCells}cells-${reportFileStamp()}.pdf`,
    [batteryType, numCells],
  );

  const pdfProps = useMemo(
    () => ({
      projectName,
      location,
      batteryParams: {
        batteryType,
        chargingMethod,
        numCells: parseFloat(numCells) || 0,
        capacity: parseFloat(batteryCapacity) || 0,
        dilutionFactor: parseFloat(dilutionFactor) || 2,
        gasEvolutionCurrent: apiResult?.gasEvolutionCurrent ?? 0,
      },
      roomParams: {
        length: parseFloat(length) || 0,
        width: parseFloat(width) || 0,
        height: parseFloat(height) || 0,
        roomVolume: parseFloat(results.roomVolume) || 0,
        ventilationType,
        heightDifference: parseFloat(heightDifference) || 0,
        ambientTemp: parseFloat(ambientTemp) || 25,
        altitude: parseFloat(altitude) || 0,
      },
      fanConfig:
        ventilationType === "Hybrid"
          ? {
              fanFlowRate: parseFloat(fanFlowRate) || 0,
              fanFlowMargin: parseFloat(fanFlowMargin) || 20,
              fansInParallel: parseInt(fansInParallel) || 1,
              fanRedundancy: parseInt(fanRedundancy) || 0,
            }
          : undefined,
      results: { ...results, stackEffectApplied: useStackEffect },
    }),
    [
      projectName,
      location,
      batteryType,
      chargingMethod,
      numCells,
      batteryCapacity,
      dilutionFactor,
      length,
      width,
      height,
      results,
      useStackEffect,
      ventilationType,
      heightDifference,
      ambientTemp,
      altitude,
      apiResult,
      fanFlowRate,
      fanFlowMargin,
      fansInParallel,
      fanRedundancy,
    ],
  );

  const autoSave = useCalculatorAutoSave({ docType: "H2VENT" });

  const generatePDFBlob = useCallback(
    async (
      tier: "draft" | "submission" = "submission",
      projectIdOverride?: string,
    ): Promise<Blob | null> => {
      try {
        const [pdfFn, HydrogenReportComponent] = await getPDFGenerator();
        const { createElement } = await import("react");
        const isPro = tier === "submission";
        const saved = autoSave.saved;
        const predictedLetter =
          isPro && saved
            ? predictNextRevisionLetter(saved.revisionLetter)
            : saved?.revisionLetter;
        const element = createElement(HydrogenReportComponent, {
          ...pdfProps,
          tier,
          revisionLetter: predictedLetter,
          docNumber: saved?.docNumber,
          savedAt: new Date().toISOString(),
          status: isPro ? "S3" : "S0",
        }) as any;
        const blob = await pdfFn(element).toBlob();
        if (tier === "draft") {
          void autoSave.saveDraft(blob, projectIdOverride);
        } else {
          void autoSave.saveProUpgrade(blob);
        }
        return blob;
      } catch (_error) {
        return null;
      }
    },
    [pdfProps, autoSave],
  );

  // EBATT-328 Sprint 4 — save-to-project chip orchestration (mirror of the
  // reviewed IEEE 485 Sprint-3 wiring). `pending` runs the save immediately when
  // a project is active, otherwise opens the shared attach modal and runs the
  // queued save against the id the modal resolves — that id is threaded straight
  // into generatePDFBlob → saveDraft (bypassing saveDraft's stale active-project
  // closure), so the no-project→attach→save path can't silently drop the save.
  const pending = usePendingSave();
  const activeProject = useActiveProject();

  // EBATT-329 Sprint 2 — Get Expert Review state (mirror of the IEEE 485 sibling
  // :143-147). liveCredits is fetched at modal-open; null = unknown →
  // AskAnExpertModal fails open (the server 402 is authoritative).
  const [isAskExpertOpen, setIsAskExpertOpen] = useState(false);
  const [askExpertProjectId, setAskExpertProjectId] = useState<string | null>(null);
  const [liveCredits, setLiveCredits] = useState<number | null>(null);

  // EBATT-329 Sprint 1 — ProjectContext write-back (mirror of the IEEE 485
  // sibling, CosmicIEEE485SizingCalculator.tsx:184-274). The null-safe
  // useActiveProject above supplies the project DATA (.stage),
  // but not the patchContext / advanceStage ACTIONS; obtain those from the
  // throwing useProjectContext(), guarded by try/catch so the calculator still
  // renders on provider-less mounts (the idiom the sibling uses at :185-187).
  let pcCtx: ReturnType<typeof useProjectContext> | null = null;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- intentional: try/catch allows calculator without provider
  try { pcCtx = useProjectContext(); } catch { /* calculator works without provider */ }
  const pcPatch = pcCtx?.patchContext ?? null;
  const pcAdvanceStage = pcCtx?.advanceStage ?? null;
  const pcPatchedResultRef = useRef<typeof apiResult>(null);
  const stageAdvancedForResultRef = useRef<typeof apiResult>(null);

  // EBATT-543 (#1128): file a result with the form that produced it, and the room once the
  // user changed it (D-6). Used by the write-back and by Save (D-7).
  const writeH2Result = (result: NonNullable<typeof apiResult>): void => {
    if (!activeProject || !pcPatch) return;
    if (!sameH2VentRoom(h2Inputs, openedInputsRef.current)) roomChangedRef.current = true;
    void pcPatch(buildH2VentPatch({
      h2VentResult: result,
      inputs: h2Inputs,
      replaceRoom: roomChangedRef.current ? activeProject.roomDimensions : undefined,
      currentStage: activeProject.stage,
    }));
  };

  // Write-back — once per new apiResult (idempotent via a ref keyed to identity).
  // buildH2VentPatch writes h2VentResult with its form as `inputs`, the room once the user
  // changed it (D-6).
  useEffect(() => {
    if (!apiResult || apiResult === pcPatchedResultRef.current) return;
    if (!activeProject || !pcPatch) return;
    pcPatchedResultRef.current = apiResult;
    // EBATT-543 (D-5): a pre-filled open never writes. The first change the user makes
    // does, and every result after it. The stage advance below skips the same result.
    if (!sameH2VentInputs(h2Inputs, openedInputsRef.current)) userChangedRef.current = true;
    if (prefill && !userChangedRef.current) {
      stageAdvancedForResultRef.current = apiResult;
      return;
    }
    writeH2Result(apiResult);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: capture at result time only; dep array intentionally restricted to apiResult
  }, [apiResult]);

  // Stage pointer — advance to 4 (monotonic at the D1 layer; buildH2VentPatch
  // writes no stage, so the numeric stage is nudged here to keep the P01
  // rail truthful for a standalone H₂ run).
  useEffect(() => {
    if (!apiResult || !activeProject || !pcAdvanceStage) return;
    if (stageAdvancedForResultRef.current === apiResult) return;
    stageAdvancedForResultRef.current = apiResult;
    void pcAdvanceStage(4);
  }, [apiResult, activeProject, pcAdvanceStage]);

  // Request-quote — create a draft quote from the H₂ result and route to
  // /quotes/new?draftId=… (mirror of CosmicIEEE485SizingCalculator.tsx:504-534).
  const quoteSourceData = useMemo(
    () =>
      apiResult
        ? serializeH2VentingSourceData({
            batteryType,
            chargingMethod,
            numCells,
            batteryCapacity,
            roomLength: length,
            roomWidth: width,
            roomHeight: height,
            ventilationType,
            apiResult,
          })
        : "",
    [apiResult, batteryType, chargingMethod, numCells, batteryCapacity, length, width, height, ventilationType],
  );
  const quoteTitle = useMemo(
    () => (apiResult ? buildH2VentingQuoteTitle(batteryType, numCells) : ""),
    [apiResult, batteryType, numCells],
  );
  const { requestQuote, isLoading: quoteLoading, error: quoteError } = useRequestQuote({
    sourceType: "h2_venting_calculator",
    sourceDataJson: quoteSourceData,
    title: quoteTitle,
    projectId: activeProject?.id, // EBATT-783 (Q3): the draft is linked to the active project
  });

  const onSaveClick = (): void => {
    pending.requestSave((projectId) => {
      // EBATT-543 (D-7): Save also files the result and its inputs, so a reopen restores this
      // form even when the displayed result came from a pre-filled open and was never written.
      // Active project only — after attach, pcPatch is bound to the previous project.
      if (apiResult && projectId === activeProject?.id) writeH2Result(apiResult);
      void generatePDFBlob("draft", projectId);
    });
  };

  const inputsHash = useMemo(
    () =>
      JSON.stringify({
        batteryType,
        chargingMethod,
        numCells,
        batteryCapacity,
        dilutionFactor,
        length,
        width,
        height,
        batteryVolume,
        ventilationType,
        fanFlowRate,
        fanFlowMargin,
        fansInParallel,
        fanRedundancy,
        heightDifference,
        useStackEffect,
        deltaT,
        ambientTemp,
        altitude,
        projectName,
        location,
      }),
    [
      batteryType,
      chargingMethod,
      numCells,
      batteryCapacity,
      dilutionFactor,
      length,
      width,
      height,
      batteryVolume,
      ventilationType,
      fanFlowRate,
      fanFlowMargin,
      fansInParallel,
      fanRedundancy,
      heightDifference,
      useStackEffect,
      deltaT,
      ambientTemp,
      altitude,
      projectName,
      location,
    ],
  );

  const {
    authentication,
    credits,
    isGenerating,
    error: pdfError,
    showTierSelection,
    availableTiers,
    selectedTier,
    initiateDownload,
    selectTier,
    confirmDownload,
    handleAuthenticationRequired,
    closeTierSelection,
  } = useAuthenticatedPDFDownload({
    calculatorType: "h2-venting",
    generatePDF: generatePDFBlob,
    fileName: pdfFileName,
    inputsHash,
    calculationResults: apiResult
      ? {
          hydrogenProduction: results.hydrogenProduction,
          naturalVentFlow: results.naturalVentFlow,
          forcedVentFlow: results.forcedVentFlow,
          apertureArea: results.apertureArea,
          requiredDiameter: results.requiredDiameter,
          systemConfig: {
            batteryType,
            chargingMethod,
            numCells: parseFloat(numCells),
            batteryCapacity: parseFloat(batteryCapacity),
            roomVolume: parseFloat(results.roomVolume),
            ventilationType,
            ambientTemp: parseFloat(ambientTemp),
          },
        }
      : undefined,
  });

  isAuthenticatedRef.current = authentication.isAuthenticated;

  // EBATT-543 (#1128, D-3, D-9): open once with the project's values and this calculator's
  // saved inputs, then calculate for them. Signed-in only: the hook's anonymous-use gate
  // reads isAuthenticatedRef before its first calculation. A user who typed before the
  // project arrived keeps their form.
  useEffect(() => {
    if (hydratedRef.current || !activeProject || !authentication.isAuthenticated) return;
    hydratedRef.current = true;
    if (hasUserInteracted) return;
    const open = openH2VentForm(activeProject, h2Inputs);
    const f = open.form;
    setBatteryType(f.batteryType);
    setChargingMethod(f.chargingMethod);
    setNumCells(f.numCells);
    setBatteryCapacity(f.batteryCapacity);
    setDilutionFactor(f.dilutionFactor);
    setLength(f.length);
    setWidth(f.width);
    setHeight(f.height);
    setVentilationType(f.ventilationType);
    setFanFlowMargin(f.fanFlowMargin);
    setFansInParallel(f.fansInParallel);
    setFanRedundancy(f.fanRedundancy);
    setHeightDifference(f.heightDifference);
    setUseStackEffect(f.useStackEffect);
    setDeltaT(f.deltaT);
    setAmbientTemp(f.ambientTemp);
    setAltitude(f.altitude);
    openedInputsRef.current = f;
    setPrefill(open);
    // Nothing held and nothing saved: no calculation, as before (D-5).
    if (!sameH2VentInputs(f, h2Inputs)) setHasUserInteracted(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: pre-fill once; re-running on form edits would overwrite user input
  }, [activeProject, authentication.isAuthenticated]);

  // EBATT-543: where pre-filled values came from, so a project value replacing a typed one
  // on reopen (D-3) is not a surprise.
  const prefillParts = [
    prefill?.batterySource === "selectedBattery" && "cells and capacity (selected battery)",
    prefill?.batterySource === "ieee485" && "cells and capacity (IEEE 485 result)",
    prefill?.roomFromProject && "room",
  ].filter((p): p is string => typeof p === "string");

  // EBATT-329 Sprint 2 — Get Expert Review (transcribed from the IEEE 485 sibling
  // :450-505, F1 applied: activeProject?.id in place of the sample's pcProject).
  const askExpertPrefill = useMemo(() => {
    if (!apiResult) return "";
    return (
      `Hydrogen venting review (EN 50272-2). Room: ${length}m × ${width}m × ${height}m. ` +
      `Required natural ventilation flow: ${results.naturalVentFlow} m³/h, ` +
      `aperture: ${results.apertureArea} cm². Please review for code-compliance.`
    );
  }, [apiResult, length, width, height, results]);

  const openAskExpert = useCallback(async () => {
    if (!authentication.isAuthenticated) {
      handleAuthenticationRequired();
      return;
    }
    // EBATT-284: fetch the live credit balance before opening the modal so the
    // gate reflects the real balance, not the stale `0` in credits.balance
    // (#357 follow-up). null on any failure → modal fails open, server 402 wins.
    let live: number | null = null;
    try {
      const res = await fetch("/api/credits/balance", {
        credentials: "include",
        cache: "no-store",
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as
          | { balance?: { total_credits?: number } }
          | null;
        const tc = data?.balance?.total_credits;
        live = typeof tc === "number" ? tc : null;
      }
    } catch {
      live = null;
    }
    setLiveCredits(live);
    if (activeProject?.id) {
      setAskExpertProjectId(activeProject.id);
      setIsAskExpertOpen(true);
      return;
    }
    try {
      const res = await fetch("/api/v1/project-context/ensure-default", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("ensure_default_failed");
      const json = (await res.json().catch(() => null)) as
        | { result?: { id?: string } }
        | null;
      const id = json?.result?.id;
      if (!id) throw new Error("ensure_default_failed");
      setAskExpertProjectId(id);
      setIsAskExpertOpen(true);
    } catch (e) {
      console.error("[ask-expert] ensure-default failed", e);
    }
  }, [authentication.isAuthenticated, handleAuthenticationRequired, activeProject]);

  const isHybrid = ventilationType === "Hybrid";
  const safetyPill: Record<typeof results.safetyStatus, "ok" | "warn" | "fault"> = {
    safe: "ok",
    warning: "warn",
    danger: "fault",
  };

  const rightPanel = (
    <Plate level={2} accent="rim">
      <Kicker color="rim">RESULT · H2 VENTING</Kicker>
      <div className="mt-4 flex items-baseline gap-1">
        <Num size="xl" color="ink-bright" weight={600}>
          {apiResult ? results.naturalVentFlow : "—"}
        </Num>
        <span className="text-ink-2 text-sm ml-2">m³/h</span>
      </div>
      <p className="text-ink-3 text-sm mt-3">
        {isCalculating
          ? "Calculating…"
          : apiResult
            ? "Required natural ventilation flow."
            : "Edit an input to run a calculation."}
      </p>

      {/*
        EBATT-478 Sprint 2 (D1), narrowed in Sprint 3. Rendered whenever
        `apiError` is set: no message-substring filter, and no dependence on
        `apiResult`.

        Legacy's `!apiError.includes("Authentication required")` substring guard
        is deliberately NOT copied — message-substring matching is the fragility
        that makes this class of check brittle, and after Sprint 1 an anonymous
        caller on this route cannot receive that message at all.

        The `!apiResult` guard Sprint 2 shipped is gone (Sprint 2 review §3.1):
        `setApiResult` is only ever called on success and no error path clears
        it, so once a visitor's first calculation succeeded, every subsequent
        failure was invisible and stale numbers stood as current. The banner sits
        ABOVE the result block, so the user now sees the error first and the
        now-stale numbers below it.
      */}
      {apiError && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-red-500/30 bg-red-500/10 p-4"
        >
          <p className="text-sm text-red-300">{apiError}</p>
        </div>
      )}

      {apiResult && (
        <>
          <div className="mt-6 border-t border-rim-hair pt-4">
            <ResultTable
              rows={[
                ...(isHybrid
                  ? [{ label: "Forced vent flow", value: results.forcedVentFlow, suffix: "m³/h" }]
                  : []),
                { label: "Natural air changes", value: results.naturalAirChanges, suffix: "/h" },
                ...(isHybrid
                  ? [{ label: "Forced air changes", value: results.forcedAirChanges, suffix: "/h" }]
                  : []),
                { label: "Aperture area", value: results.apertureArea, suffix: "cm²" },
                ...(useStackEffect
                  ? [
                      {
                        label: "Aperture area (A = 28·Q with eBatt's 100 cm² floor)",
                        value: results.standardApertureArea,
                        suffix: "cm²",
                      },
                    ]
                  : []),
                { label: "Required diameter", value: results.requiredDiameter, suffix: "cm" }, ...(results.safetyDistanceMm ? [{ label: SAFETY_DISTANCE_LABEL, value: `${results.safetyDistanceMm} mm — ${SAFETY_DISTANCE_CAVEAT}` }] : []),
                { label: "Room volume", value: results.roomVolume, suffix: "m³" },
                { label: "Battery type", value: batteryType },
                { label: "Standard", value: <a href={VERIFICATION_HREF} className="underline">{VERIFICATION_CLAIM}</a> },
              ]}
            />
          </div>

          <div className="mt-4 border-t border-rim-hair pt-4 space-y-3">
            {!results.isCompliant && (
              <div className="flex items-center justify-between">
                <Pill status="fault" label="REVIEW REQUIRED" />
              </div>
            )}
            <div className="flex items-center justify-between">
              <Pill
                status={safetyPill[results.safetyStatus]}
                label={`SAFETY ${results.safetyStatus.toUpperCase()}`}
              />
              <span className="text-ink-2 font-mono text-sm">
                {results.safetyMargin}% {SAFETY_MARGIN_BASIS}
              </span>
            </div>
            {results.forcedVentilationNeeded && (
              <p className="text-warn text-xs">
                Forced ventilation recommended for this configuration.
              </p>
            )}
          </div>

          {isHybrid && (
            <div className="mt-4 border-t border-rim-hair pt-4">
              <Kicker color="rim">FAN OUTPUTS</Kicker>
              <div className="mt-3">
                <ResultTable
                  rows={[
                    { label: "Per-fan flow", value: results.perFanFlow, suffix: "m³/h" },
                    { label: "Total fans (w/ redundancy)", value: results.totalFansWithRedundancy },
                  ]}
                />
              </div>
            </div>
          )}

          {results.recommendations.length > 0 && (
            <div className="mt-4 border-t border-rim-hair pt-4">
              <Kicker color="rim">RECOMMENDATIONS</Kicker>
              <ul className="mt-3 space-y-2">
                {results.recommendations.map((rec, i) => (
                  <li key={i} className="text-ink-2 text-sm flex gap-2">
                    <span className="text-rim">•</span>
                    <span>{rec}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* FR-pdf-1: download routes through the tier-selection modal */}
          <div className="mt-4 border-t border-rim-hair pt-4 space-y-2">
            <Button
              variant="primary"
              disabled={isGenerating || !authentication.isAuthenticated}
              onClick={() => {
                void initiateDownload();
              }}
            >
              {isGenerating ? "Generating..." : "Download PDF"}
            </Button>
            {pdfError && <p className="text-xs text-fault">{pdfError}</p>}
            {/* EBATT-328 Sprint 4 — persistent save-to-project chip */}
            <div className="pt-1">
              <SaveChip
                saved={Boolean(autoSave.saved)}
                projectName={activeProject?.name ?? null}
                projectId={activeProject?.id ?? null}
                saveLabel="Save to project"
                saving={autoSave.isSaving}
                onSave={onSaveClick}
                testId="h2-save-chip"
              />
            </div>
            {/* EBATT-329 Sprint 1 — request a draft quote from the H₂ result */}
            <Button
              variant="ghost"
              disabled={quoteLoading}
              onClick={() => {
                void requestQuote();
              }}
            >
              {quoteLoading ? "Requesting..." : "Request quote"}
            </Button>
            {quoteError && <p className="text-xs text-fault">{quoteError}</p>}
            {/* EBATT-329 Sprint 2 — request an expert review of the H₂ result */}
            <Button
              variant="ghost"
              onClick={() => {
                void openAskExpert();
              }}
            >
              Get Expert Review
            </Button>
          </div>
          {/* EBATT-328 Sprint 4 — shared attach-to-project modal. Opens when the
              save chip is clicked with no active project. Mount is guarded on
              `pending.attachOpen` (a deliberate deviation from the IEEE 485
              mirror): AttachToProjectModal calls the *throwing* useProjectContext()
              unconditionally, and unlike the IEEE 485 calculator this H2 surface
              never consumed the provider before, so an always-mounted modal would
              crash any provider-less render. attachOpen only flips true after an
              authenticated user clicks the chip with no project (provider present),
              so the modal only ever mounts where the context exists. */}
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
      )}
    </Plate>
  );

  return (
    <>
    <CalculatorShell
      title="Hydrogen Venting Calculator"
      standard="EN 50272-2:2001"
      sections={SECTIONS}
      currentSectionId={currentSectionId}
      onSectionChange={setCurrentSectionId}
      rightPanel={rightPanel}
    >
      {/* ── Battery configuration ── */}
      {/* #239 D2: below md, -mx-4 cancels CalculatorShell main's p-4 so cards use the full rail width; md+ unchanged. */}
      <div className="-mx-4 py-6 border-b border-rim-hair md:mx-0 md:px-6">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Battery Type
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
          {BATTERY_TYPES.map((type) => (
            <button
              key={type.id}
              onClick={() => withInteraction(setBatteryType)(type.id)}
              className="text-left"
            >
              <Plate
                level={1}
                accent={batteryType === type.id ? "rim" : undefined}
                className="p-4 h-full"
              >
                <div className="text-2xl mb-2">{type.icon}</div>
                <div className="font-semibold text-ink-bright text-sm">
                  {type.shortName}
                </div>
                <div className="text-xs text-ink-3">{type.description}</div>
              </Plate>
            </button>
          ))}
        </div>

        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Charging Method
        </p>
        <div className="grid grid-cols-2 gap-3 mb-6">
          {CHARGING_METHODS.map((method) => (
            <button
              key={method.id}
              onClick={() => withInteraction(setChargingMethod)(method.id)}
              className="text-left"
            >
              <Plate
                level={1}
                accent={chargingMethod === method.id ? "rim" : undefined}
                className="p-4 h-full"
              >
                <div className="text-2xl mb-2">{method.icon}</div>
                <div className="font-semibold text-ink-bright text-sm">
                  {method.name}
                </div>
                <div className="text-xs text-ink-3">{method.description}</div>
              </Plate>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="h2-num-cells"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Number of Cells (n)
            </label>
            <NumberInput
              id="h2-num-cells"
              name="numCells"
              value={toNum(numCells)}
              onChange={(n) => withInteraction(setNumCells)(n === "" ? "" : String(n))}
              min={1}
            />
            <p className="mt-1 text-xs text-ink-3">
              Nominal system voltage: {nominalVoltage} V
            </p>
          </div>
          <div>
            <label
              htmlFor="h2-capacity"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Battery Capacity ({capacityBasisLabel(batteryType)})
            </label>
            <NumberInput
              id="h2-capacity"
              name="batteryCapacity"
              value={toNum(batteryCapacity)}
              onChange={(n) =>
                withInteraction(setBatteryCapacity)(n === "" ? "" : String(n))
              }
              suffix="Ah"
              min={1}
            />
            <p className="mt-1 text-xs text-ink-3">{capacityBasisNote(batteryType)}</p>
          </div>
        </div>
        {prefillParts.length > 0 && (
          <p data-testid="h2-prefill-source" className="mt-3 text-xs text-ink-3">
            From the project: {prefillParts.join(", ")}.
          </p>
        )}
      </div>

      {/* ── Room dimensions ── */}
      <div className="-mx-4 py-6 border-b border-rim-hair md:mx-0 md:px-6">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Room Dimensions
        </p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label
              htmlFor="h2-length"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Length
            </label>
            <NumberInput
              id="h2-length"
              name="length"
              value={toNum(length)}
              onChange={(n) => withInteraction(setLength)(n === "" ? "" : String(n))}
              suffix="m"
              min={0.1}
            />
          </div>
          <div>
            <label
              htmlFor="h2-width"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Width
            </label>
            <NumberInput
              id="h2-width"
              name="width"
              value={toNum(width)}
              onChange={(n) => withInteraction(setWidth)(n === "" ? "" : String(n))}
              suffix="m"
              min={0.1}
            />
          </div>
          <div>
            <label
              htmlFor="h2-height"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Height
            </label>
            <NumberInput
              id="h2-height"
              name="height"
              value={toNum(height)}
              onChange={(n) => withInteraction(setHeight)(n === "" ? "" : String(n))}
              suffix="m"
              min={0.1}
            />
          </div>
        </div>
        <div className="mt-4 flex items-center justify-between rounded-md border border-rim-hair bg-surface-1 p-4">
          <span className="text-ink-3 text-sm">Calculated Room Volume</span>
          <span className="font-mono text-ink-bright">{results.roomVolume} m³</span>
        </div>

        <button
          onClick={() => setShowAdvanced((v) => !v)}
          aria-expanded={showAdvanced}
          className="mt-4 text-sm text-rim hover:text-rim/80 transition-colors"
        >
          {showAdvanced ? "Hide" : "Show"} Advanced Options
        </button>
        {showAdvanced && (
          <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="h2-ambient-temp"
                className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
              >
                Ambient Temperature
              </label>
              <NumberInput
                id="h2-ambient-temp"
                name="ambientTemp"
                value={toNum(ambientTemp)}
                onChange={(n) => setAmbientTemp(n === "" ? "" : String(n))}
                suffix="°C"
              />
            </div>
            <div>
              <label
                htmlFor="h2-altitude"
                className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
              >
                Altitude
              </label>
              <NumberInput
                id="h2-altitude"
                name="altitude"
                value={toNum(altitude)}
                onChange={(n) => setAltitude(n === "" ? "" : String(n))}
                suffix="m"
              />
            </div>
          </div>
        )}
      </div>

      {/* ── Ventilation settings ── */}
      <div className="-mx-4 py-6 md:mx-0 md:px-6">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Ventilation Type
        </p>
        <div className="grid grid-cols-2 gap-3 mb-6">
          {VENTILATION_TYPES.map((type) => (
            <button
              key={type.id}
              onClick={() => setVentilationType(type.id)}
              className="text-left"
            >
              <Plate
                level={1}
                accent={ventilationType === type.id ? "rim" : undefined}
                className="p-4 h-full"
              >
                <div className="text-2xl mb-2">{type.icon}</div>
                <div className="font-semibold text-ink-bright text-sm">
                  {type.name}
                </div>
                <div className="text-xs text-ink-3">{type.description}</div>
              </Plate>
            </button>
          ))}
        </div>

        <div className="mb-4">
          <label
            htmlFor="h2-height-diff"
            className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
          >
            Height Difference (Inlet to Outlet)
          </label>
          <NumberInput
            id="h2-height-diff"
            name="heightDifference"
            value={toNum(heightDifference)}
            onChange={(n) =>
              withInteraction(setHeightDifference)(n === "" ? "" : String(n))
            }
            suffix="m"
            min={0.1}
          />
        </div>

        <div className="rounded-md border border-rim-hair bg-surface-1 p-4">
          <div className="flex items-center justify-between">
            <span className="text-ink-2 text-sm font-medium">
              Stack Effect Enhancement
            </span>
            <button
              onClick={() => setUseStackEffect(!useStackEffect)}
              role="switch"
              aria-checked={useStackEffect}
              aria-label="Stack Effect Enhancement"
              className={`w-12 h-6 rounded-full transition-colors ${
                useStackEffect ? "bg-rim" : "bg-surface-deep"
              }`}
            >
              <div
                className={`w-5 h-5 rounded-full bg-ink-bright shadow transition-transform ${
                  useStackEffect ? "translate-x-6" : "translate-x-0.5"
                }`}
              />
            </button>
          </div>
          <p className="text-xs text-ink-3 mt-2">
            Uses the thermal-buoyancy equation for more accurate natural
            ventilation sizing. The standard EN 50272-2 formula is used when
            disabled.
            {useStackEffect && ` ${STACK_EFFECT_NOTE}`}
          </p>
          {useStackEffect && (
            <div className="mt-3">
              <label
                htmlFor="h2-delta-t"
                className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
              >
                Temperature Rise (ΔT)
              </label>
              <NumberInput
                id="h2-delta-t"
                name="deltaT"
                value={toNum(deltaT)}
                onChange={(n) => withInteraction(setDeltaT)(n === "" ? "" : String(n))}
                suffix="K"
                min={1}
              />
            </div>
          )}
        </div>

        {ventilationType === "Hybrid" && (
          <div className="mt-6 rounded-md border border-rim/30 bg-rim/5 p-4">
            <Kicker color="rim">FAN CONFIGURATION</Kicker>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="h2-fan-flow"
                  className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
                >
                  Minimum Fan Flow Rate
                </label>
                <NumberInput
                  id="h2-fan-flow"
                  name="fanFlowRate"
                  variant="disabled"
                  value={toNum(fanFlowRate)}
                  onChange={() => {}}
                  suffix="m³/h"
                />
                <p className="mt-1 text-xs text-ink-3">
                  Auto-calculated from ventilation requirements
                </p>
              </div>
              <div>
                <label
                  htmlFor="h2-fan-margin"
                  className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
                >
                  Fan Flow Margin
                </label>
                <NumberInput
                  id="h2-fan-margin"
                  name="fanFlowMargin"
                  value={toNum(fanFlowMargin)}
                  onChange={(n) => setFanFlowMargin(n === "" ? "" : String(n))}
                  suffix="%"
                  min={0}
                />
              </div>
              <div>
                <label
                  htmlFor="h2-fans-parallel"
                  className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
                >
                  Fans in Base System (n)
                </label>
                <NumberInput
                  id="h2-fans-parallel"
                  name="fansInParallel"
                  value={toNum(fansInParallel)}
                  onChange={(n) => setFansInParallel(n === "" ? "" : String(n))}
                  min={1}
                  step={1}
                />
              </div>
              <div>
                <label
                  htmlFor="h2-fan-redundancy"
                  className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
                >
                  Redundant Fans (+n)
                </label>
                <NumberInput
                  id="h2-fan-redundancy"
                  name="fanRedundancy"
                  value={toNum(fanRedundancy)}
                  onChange={(n) => setFanRedundancy(n === "" ? "" : String(n))}
                  min={0}
                  step={1}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </CalculatorShell>

    {/* FR-pdf-1: tier-selection payment flow (parity with Legacy L1778-1793) */}
    <TierSelectionModal
      isOpen={showTierSelection}
      onClose={closeTierSelection}
      isAuthenticated={authentication.isAuthenticated}
      user={authentication.user}
      creditBalance={credits.balance}
      creditLoading={credits.loading}
      creditError={credits.error}
      calculatorType="h2-venting"
      fileName={pdfFileName}
      availableTiers={availableTiers}
      selectedTier={selectedTier}
      onTierSelect={selectTier}
      onConfirmDownload={confirmDownload}
      onAuthenticationRequired={handleAuthenticationRequired}
      isGenerating={isGenerating}
      error={pdfError}
      pdfPreviewElement={
        apiResult ? (
          <div className="text-center text-gray-500">
            <div className="mb-2">
              <strong>Hydrogen Venting Calculation Report</strong>
            </div>
            <div className="text-sm">
              Required Aperture Area: {results.apertureArea} cm²
            </div>
          </div>
        ) : undefined
      }
    />
    {/* EBATT-329 Sprint 2 — Get Expert Review modal (parallel to the IEEE 485
        sibling :1658-1666). Guarded on askExpertProjectId !== null so the modal
        (which requires a resolved projectId) only mounts after openAskExpert has
        resolved an active-project or ensure-default id. */}
    {isAskExpertOpen && askExpertProjectId !== null && (
      <AskAnExpertModal
        open={isAskExpertOpen}
        onClose={() => setIsAskExpertOpen(false)}
        projectId={askExpertProjectId}
        creditsRemaining={liveCredits}
        initialQuestion={askExpertPrefill}
        onSubmitted={() => setIsAskExpertOpen(false)}
      />
    )}
    </>
  );
}

export default CosmicHydrogenVentingCalculator;
