"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import {
  Battery,
  FileDown,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Settings,
  Gauge,
  Box,
  Fan,
  CheckCircle2,
  Info,
  Thermometer,
  Mountain,
  MessageSquare,
  Loader2,
} from "lucide-react";
import { LeadCaptureForm } from "./LeadCaptureForm";
import { TierSelectionModal } from "./TierSelectionModal";
import AskAnExpertModal from "@/components/expert/AskAnExpertModal";
import { useAuthenticatedPDFDownload } from "@/hooks/useAuthenticatedPDFDownload";
import {
  useRequestQuote,
  buildH2VentingQuoteTitle,
  serializeH2VentingSourceData,
} from "@/hooks/useRequestQuote";
import {
  useCalculatorAutoSave,
  predictNextRevisionLetter,
} from "@/hooks/useCalculatorAutoSave";
import dynamic from "next/dynamic";
import {
  AccordionProps,
  SelectInputProps,
  NumberInputProps,
  ResultCardProps,
} from "../../../generated/types";
import { useWorkflowState } from "@/hooks/useWorkflowState";
import { useProjectContext } from "@/hooks/useProjectContext";
import { mapWorkflowToH2VentingInputs } from "@/lib/project-workflow/calculator-bridge";
import { reportFileStamp } from "@/lib/reports/report-date";
import {
  hydrateH2VentFromProject,
  buildH2VentPatch,
} from "@/lib/project-context/calculator-hydrate";
import { useH2VentingCalculatorState } from "@/hooks/useH2VentingCalculatorState";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
import { WorkflowProgressBar } from "@/components/workflow/WorkflowProgressBar";
import type { HydrogenVentingResult } from "@/lib/calculations/shared/types";
import {
  BATTERY_TYPES_H2 as BATTERY_TYPES,
  H2_CELL_VOLTAGES as CELL_VOLTAGES,
  CHARGING_METHODS,
  VENTILATION_TYPES,
} from "@/lib/calculations/shared/constants-public";
import {
  APERTURE_FLOOR_NOTE, SAFETY_DISTANCE_LABEL, SAFETY_DISTANCE_CAVEAT,
  HYDROGEN_PRODUCTION_NOTE,
  SAFETY_MARGIN_BASIS,
  STACK_EFFECT_NOTE, VERIFICATION_CLAIM, VERIFICATION_HREF, VERIFICATION_FOOTER,
  capacityBasisLabel,
  capacityBasisNote,
} from "@/lib/calculations/shared/h2-venting-copy";

// Note: HydrogenVentingPDFReport dynamic import removed — PDF generation
// now goes through server-side API / Stripe flow (UI-FIX-PAYMENT-BYPASS)

// EN 50272-2 Ventilation Calculation Certificate (EBATT-043 Sprint 3 Phase 2; renamed EBATT-825 OD-1)
const EN50272ComplianceCertDownload = dynamic(
  () => import("./EN50272ComplianceCertDownload"),
  { ssr: false },
);

// Dynamic import of pdf function and HydrogenReport document for lead capture
const getPDFGenerator = () =>
  Promise.all([
    import("@react-pdf/renderer").then((mod) => mod.pdf),
    import("./HydrogenVentingPDFReport").then((mod) => mod.HydrogenReport),
  ]);

// ============== ACCORDION COMPONENT ==============

const Accordion = ({
  title,
  icon: Icon,
  expanded,
  onToggle,
  children,
}: AccordionProps) => (
  <div
    className={`mb-4 rounded-2xl overflow-hidden transition-all duration-300 ${expanded ? "shadow-xl ring-2 ring-cyan-400/30" : "shadow-lg"}`}
    style={{
      background:
        "linear-gradient(135deg, rgba(15,23,42,0.95) 0%, rgba(30,41,59,0.95) 100%)",
    }}
  >
    <button
      onClick={onToggle}
      className="w-full flex items-center justify-between p-5 hover:bg-white/5 transition-colors"
    >
      <div className="flex items-center gap-3">
        <div
          className="p-2 rounded-xl"
          style={{
            background: "linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)",
          }}
        >
          <Icon size={20} className="text-white" />
        </div>
        <span className="text-lg font-semibold text-white">{title}</span>
      </div>
      {expanded ? (
        <ChevronUp size={20} className="text-cyan-400" />
      ) : (
        <ChevronDown size={20} className="text-slate-400" />
      )}
    </button>
    <div
      className={`transition-all duration-300 ease-in-out overflow-hidden ${expanded ? "max-h-[2000px] opacity-100" : "max-h-0 opacity-0"}`}
    >
      <div className="p-5 pt-0 border-t border-slate-700/50">{children}</div>
    </div>
  </div>
);

// ============== INPUT COMPONENTS ==============

const _SelectInput = ({
  label,
  value,
  onChange,
  options,
  note,
}: SelectInputProps) => (
  <div className="mb-4">
    <label className="block text-sm font-medium text-slate-300 mb-2">
      {label}
    </label>
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="w-full px-4 py-3 rounded-xl bg-slate-800/80 border border-slate-600/50 text-white focus:ring-2 focus:ring-cyan-400 focus:border-transparent transition-all cursor-pointer"
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
    {note && <p className="mt-1 text-xs text-slate-400 italic">{note}</p>}
  </div>
);

const NumberInput = ({
  label,
  value,
  onChange,
  unit,
  placeholder,
  note,
  disabled,
  min,
  step,
}: NumberInputProps) => (
  <div className="mb-4">
    <label className="block text-sm font-medium text-slate-300 mb-2">
      {label}
    </label>
    <div className="relative">
      <input
        type="number"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        min={min}
        step={step || "any"}
        className={`w-full px-4 py-3 rounded-xl bg-slate-800/80 border border-slate-600/50 text-white focus:ring-2 focus:ring-cyan-400 focus:border-transparent transition-all ${disabled ? "opacity-60 cursor-not-allowed" : ""} ${unit ? "pr-16" : ""}`}
      />
      {unit && (
        <span className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 text-sm">
          {unit}
        </span>
      )}
    </div>
    {note && <p className="mt-1 text-xs text-slate-400 italic">{note}</p>}
  </div>
);

// ============== RESULT DISPLAY COMPONENT ==============

const ResultCard = ({
  label,
  value,
  unit,
  note,
  highlight,
  warning,
}: ResultCardProps) => (
  <div
    className={`p-4 rounded-xl mb-3 transition-all ${
      warning
        ? "bg-amber-500/10 border border-amber-500/30"
        : highlight
          ? "bg-cyan-500/10 border border-cyan-500/30"
          : "bg-slate-800/50 border border-slate-700/50"
    }`}
  >
    <div className="flex items-start justify-between">
      <span className="text-sm text-slate-300">{label}</span>
      {warning && <AlertTriangle size={16} className="text-amber-400" />}
      {highlight && <CheckCircle2 size={16} className="text-cyan-400" />}
    </div>
    <div className="mt-1 flex items-baseline gap-2">
      <span
        className={`text-2xl font-bold ${warning ? "text-amber-400" : highlight ? "text-cyan-400" : "text-white"}`}
      >
        {value}
      </span>
      {unit && <span className="text-sm text-slate-400">{unit}</span>}
    </div>
    {note && <p className="mt-1 text-xs text-slate-400">{note}</p>}
  </div>
);

// ============== MAIN CALCULATOR COMPONENT ==============
export function LegacyHydrogenVentingCalculator() {
  // Calculation/form-domain state lives in the hook (EBATT-COSMIC-008A-2 S1).
  // UI-only + cross-cutting state stays in this component.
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
    isCalculating,
    apiError,
    setBatteryType,
    setChargingMethod,
    setNumCells,
    setBatteryCapacity,
    setLength,
    setWidth,
    setHeight,
    setVentilationType,
    setFanFlowRate,
    setFanFlowMargin,
    setFansInParallel,
    setFanRedundancy,
    setHeightDifference,
    setUseStackEffect,
    setDeltaT,
    setAmbientTemp,
    setAltitude,
    setHasUserInteracted,
    isAuthenticatedRef,
    results,
    withInteraction,
    resetCalculator: resetCalculatorFields,
  } = useH2VentingCalculatorState();

  // Advanced options (UI-only toggle)
  const [showAdvanced, setShowAdvanced] = useState(false);

  // PDF Report fields
  const [projectName, setProjectName] = useState("");
  const [location, setLocation] = useState("");

  // Accordion state
  const [expandedSection, setExpandedSection] = useState("battery");

  // Client-side rendering check for PDF component
  const [isClient, setIsClient] = useState(false);
  useEffect(() => {
    setIsClient(true);
  }, []);

  // PDF filename for downloads
  const pdfFileName = useMemo(
    () =>
      `hydrogen-ventilation-report-${batteryType}-${numCells}cells-${reportFileStamp()}.pdf`,
    [batteryType, numCells],
  );

  // EBATT-225 Sprint 4 follow-up (#159) — Ask an expert flow on calculator CTA
  const [isAskExpertOpen, setIsAskExpertOpen] = useState(false);
  const [askExpertProjectId, setAskExpertProjectId] = useState<string | null>(
    null,
  );

  // Workflow state integration (EBATT-051 Sprint 2)
  const { state: wfState, reportResult } = useWorkflowState('h2_venting');
  const [workflowPrePopulated, setWorkflowPrePopulated] = useState(false);
  const wfPopulatedRef = useRef(false);
  const wfReportedRef = useRef(false);

  // ProjectContext integration (EBATT-203 Sprint 2)
  let pcCtx: ReturnType<typeof useProjectContext> | null = null;
  try { pcCtx = useProjectContext(); } catch { /* calculator works without provider */ }
  const pcProject = pcCtx?.project ?? null;
  const pcPatch = pcCtx?.patchContext ?? null;
  const pcAdvanceStage = pcCtx?.advanceStage ?? null;
  const [pcHydrated, setPcHydrated] = useState(false);
  const bridgeCalledRef = useRef(false);
  // EBATT-223 Sprint 2: stage-advance idempotency guard + sync-prompt state.
  const stageAdvancedForResultRef = useRef<HydrogenVentingResult | null>(null);
  const [syncPromptOpen, setSyncPromptOpen] = useState(false);

  // Pre-populate form fields from workflow state
  useEffect(() => {
    if (!wfState || wfPopulatedRef.current) return;
    if (wfState.stepStatus !== 'ready' && wfState.stepStatus !== 'running' && wfState.stepStatus !== 'complete') return;

    const mapped = mapWorkflowToH2VentingInputs(wfState);
    if (!mapped) return;

    wfPopulatedRef.current = true;
    setBatteryType(mapped.batteryType);
    setNumCells(mapped.numCells);
    setBatteryCapacity(mapped.batteryCapacity);
    setLength(mapped.length);
    setWidth(mapped.width);
    setHeight(mapped.height);
    setWorkflowPrePopulated(true);
    setHasUserInteracted(true); // trigger debounced calculation
  }, [wfState]);

  // ProjectContext hydration — pre-fill form from active project (EBATT-203 Sprint 2)
  useEffect(() => {
    if (pcHydrated || !pcProject || wfPopulatedRef.current) return;

    const defaults: import("@/lib/project-context/calculator-hydrate").H2VentHydration = {
      batteryType,
      numCells,
      batteryCapacity,
      length,
      width,
      height,
      ambientTemp,
    };
    const hydrated = hydrateH2VentFromProject(pcProject, defaults);

    setBatteryType(hydrated.batteryType);
    setNumCells(hydrated.numCells);
    setBatteryCapacity(hydrated.batteryCapacity);
    setLength(hydrated.length);
    setWidth(hydrated.width);
    setHeight(hydrated.height);
    setAmbientTemp(hydrated.ambientTemp);
    setPcHydrated(true);
    setHasUserInteracted(true); // trigger debounced calculation
  }, [pcProject, pcHydrated]);

  // IEEE 485 → H2 Venting bridge (EBATT-203 Sprint 2)
  useEffect(() => {
    if (bridgeCalledRef.current || !pcProject || wfPopulatedRef.current) return;

    const ieee485 = pcProject.ieee485Result as { cellsInSeries?: number; requiredCellCapacity?: number } | null;
    const room = pcProject.roomDimensions;
    if (!ieee485?.cellsInSeries || !ieee485?.requiredCellCapacity || !room?.lengthM || !room?.widthM || !room?.heightM) return;

    bridgeCalledRef.current = true;

    const batteryTypeForBridge = pcProject.chemistryPreference
      ? (({ VRLA: 'vrla', VLA: 'vla', NiCd: 'nicad', LiFePO4: 'lithium' } as Record<string, string>)[pcProject.chemistryPreference] ?? 'vrla')
      : 'vrla';

    fetch('/api/v1/ventilation/design', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({
        bridge: {
          ieee485Result: {
            cellsInSeries: ieee485.cellsInSeries,
            requiredCellCapacity: ieee485.requiredCellCapacity,
          },
          roomParams: {
            roomLength: room.lengthM,
            roomWidth: room.widthM,
            roomHeight: room.heightM,
            temperatureCelsius: pcProject.temperatureRangeC?.min ?? 25,
            altitudeMeters: pcProject.location?.altitudeM ?? 0,
          },
          batteryType: batteryTypeForBridge,
        },
      }),
    })
      .then(res => res.json())
      .then(data => {
        if (data.success && data.result?.bridgeData) {
          // Bridge populates form fields only — different result shape from H2 calc
          const bd = data.result.bridgeData;
          setNumCells(String(bd.numCells));
          setBatteryCapacity(String(bd.capacityAh));
          setHasUserInteracted(true); // trigger debounced H2 calculation
        }
      })
      .catch(() => { /* bridge is optional — silent failure, manual mode */ });
  }, [pcProject]);

  // The debounced API call lives in useH2VentingCalculatorState. The workflow
  // report + ProjectContext write-back were fired inline there originally;
  // EBATT-COSMIC-008A-2 S1 moves them out of the calc effect and drives them
  // here from the hook's `apiResult` (mirrors the useIEEE485CalculatorState
  // deviation). Ref-guards (wfReportedRef) preserve the once-per-flow semantics.
  useEffect(() => {
    if (!apiResult) return;
    // Report result to workflow if active (EBATT-051 Sprint 2)
    if (wfState && !wfReportedRef.current) {
      wfReportedRef.current = true;
      reportResult({
        result: apiResult as unknown as Record<string, unknown>,
        resultSummary: `${apiResult.ventilationFlow.toFixed(3)} m³/h ventilation for ${numCells} cells`,
      });
    }
    // Write-back to ProjectContext (EBATT-203 Sprint 2)
    if (pcProject && pcPatch) {
      void pcPatch(buildH2VentPatch({
        h2VentResult: apiResult,
        currentStage: pcProject.stage,
      }));
    }
  }, [apiResult]);

  // EBATT-223 Sprint 2: when an H₂ Venting result is produced, advance the
  // project stage to 4 (idempotent — advanceStage no-ops when already ≥4).
  // Ref-guarded so the call fires at most once per distinct result object.
  useEffect(() => {
    if (!apiResult || !pcProject || !pcAdvanceStage) return;
    if (stageAdvancedForResultRef.current === apiResult) return;
    stageAdvancedForResultRef.current = apiResult;
    void pcAdvanceStage(4);
  }, [apiResult, pcProject, pcAdvanceStage]);

  // EBATT-223 Sprint 2 — spec §2.4: detect divergence between the user-edited
  // room dim form fields and the project's saved room_dimensions_json.
  // Treats "user typed something while project value is null" as a deviation.
  const roomDimsDeviateFromProject = useMemo<boolean>(() => {
    if (!pcProject) return false;
    const projDims = pcProject.roomDimensions;
    const formLength = parseFloat(length);
    const formWidth = parseFloat(width);
    const formHeight = parseFloat(height);
    const same = (form: number, proj: number | null | undefined): boolean => {
      if (!Number.isFinite(form)) return true;
      if (proj == null) return false;
      return Math.abs(form - proj) < 1e-6;
    };
    return !(
      same(formLength, projDims?.lengthM) &&
      same(formWidth, projDims?.widthM) &&
      same(formHeight, projDims?.heightM)
    );
  }, [pcProject, length, width, height]);

  // `results` derivation + the Hybrid fan-flow auto-fill now live in
  // useH2VentingCalculatorState (EBATT-COSMIC-008A-2 S1).

  // Reset calculator — delegates calc/form fields to the hook, then clears the
  // consumer-owned PDF metadata (projectName/location).
  const resetCalculator = () => {
    resetCalculatorFields();
    setProjectName("");
    setLocation("");
  };

  // PDF props for lead capture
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
      fanFlowRate,
      fanFlowMargin,
      fansInParallel,
      fanRedundancy,
    ],
  );

  // Auto-save wiring (EBATT-214 Sprint 6) — null-safe outside
  // ProjectContextProvider. Drives DRAFT/Pro save + banner state for H2 venting.
  const autoSave = useCalculatorAutoSave({ docType: "H2VENT" });

  // Generate PDF blob for lead capture
  const generatePDFBlob = useCallback(
    async (
      tier: "draft" | "submission" = "submission",
    ): Promise<Blob | null> => {
      try {
        const [pdfFn, HydrogenReportComponent] = await getPDFGenerator();
        const { createElement } = await import("react");

        // EBATT-214 Sprint 6 — thread doc-register metadata into the PDF
        // props so the per-page footer + watermark render correctly.
        // DRAFT: use prior-saved letter if this is a re-download; defaults
        //        fall through to the PDF template (—/(unsaved)) otherwise.
        // Pro:   predict next letter from the prior draft's letter.
        const isPro = tier === "submission";
        const saved = autoSave.saved;
        const predictedLetter = isPro && saved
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

        // Fire save in parallel with the local download. We don't await:
        // (a) local download must not be blocked by save latency;
        // (b) on save failure we still want the user to get their PDF.
        if (tier === "draft") {
          void autoSave.saveDraft(blob);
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

  // Calculate inputs hash for payment flow
  const inputsHash = useMemo(() => {
    const inputs = {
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
    };
    return JSON.stringify(inputs);
  }, [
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
  ]);

  // Authentication and PDF download hook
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
    calculationResults: results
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

  // Keep auth ref in sync for registration gate (avoids block-scoped variable order issue)
  isAuthenticatedRef.current = authentication.isAuthenticated;

  // Legacy support for existing modal variables
  const showLeadCapture = false;
  const handleLeadCaptureClose = () => {};
  const handleLeadCaptureSuccess = () => {};

  // EBATT-225 Sprint 4 follow-up (#159) — pre-filled question for the expert modal.
  const askExpertPrefill = useMemo(() => {
    if (!apiResult) return "";
    const airflow = apiResult.ventilationFlow.toFixed(3);
    const aperture = (
      apiResult.apertureAreaEnhanced ?? apiResult.apertureAreaStandard
    ).toFixed(1);
    return `Hydrogen venting review (EN 50272-2). Room: ${length}m × ${width}m × ${height}m. Calculated airflow: ${airflow} m³/h, vent aperture: ${aperture} cm². Please review for code-compliance.`;
  }, [apiResult, length, width, height]);

  const openAskExpert = useCallback(async () => {
    if (!authentication.isAuthenticated) {
      handleAuthenticationRequired();
      return;
    }
    if (pcProject?.id) {
      setAskExpertProjectId(pcProject.id);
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
  }, [authentication.isAuthenticated, handleAuthenticationRequired, pcProject]);

  // EBATT-223 Sprint 2 — sync-prompt save handlers (spec §2.4).
  // Yes path:  patchContext({ roomDimensions }) first, then trigger the
  //            existing PDF download/save flow, then advanceStage(4).
  // No path:   skip patchContext, mark `metadata.dimensionsDeviateFromProject`
  //            on the saved h2 result so the audit trail records divergence,
  //            then trigger the download/save flow + advanceStage(4).
  const finishSaveFlow = useCallback((): void => {
    if (pcAdvanceStage) void pcAdvanceStage(4);
    initiateDownload();
  }, [initiateDownload, pcAdvanceStage]);

  const handleSyncYes = useCallback((): void => {
    setSyncPromptOpen(false);
    if (pcProject && pcPatch) {
      const lenM = parseFloat(length);
      const widM = parseFloat(width);
      const hgtM = parseFloat(height);
      void pcPatch({
        roomDimensions: {
          lengthM: Number.isFinite(lenM) ? lenM : null,
          widthM: Number.isFinite(widM) ? widM : null,
          heightM: Number.isFinite(hgtM) ? hgtM : null,
        },
      });
    }
    finishSaveFlow();
  }, [pcProject, pcPatch, length, width, height, finishSaveFlow]);

  const handleSyncNo = useCallback((): void => {
    setSyncPromptOpen(false);
    if (pcProject && pcPatch && apiResult) {
      const flagged = {
        ...(apiResult as unknown as Record<string, unknown>),
        metadata: {
          ...((apiResult as unknown as { metadata?: Record<string, unknown> }).metadata ?? {}),
          dimensionsDeviateFromProject: true,
        },
      };
      void pcPatch(buildH2VentPatch({
        h2VentResult: flagged,
        currentStage: pcProject.stage,
      }));
    }
    finishSaveFlow();
  }, [pcProject, pcPatch, apiResult, finishSaveFlow]);

  const showPaymentFlow = useCallback((): void => {
    if (pcProject && roomDimsDeviateFromProject) {
      setSyncPromptOpen(true);
      return;
    }
    finishSaveFlow();
  }, [pcProject, roomDimsDeviateFromProject, finishSaveFlow]);

  // Request Quote bridge (EBATT-040 Sprint 10)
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
    projectId: pcProject?.id, // EBATT-783 (Q3): the draft is linked to the active project
  });

  return (
    <div
      className="relative py-8"
      style={{
        background:
          "linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)",
        fontFamily: "'Inter', system-ui, sans-serif",
      }}
    >
      {/* Workflow progress bar (EBATT-051 Sprint 6) */}
      {wfState?.workflowId && (
        <div className="relative mb-4 print:hidden">
          <WorkflowProgressBar workflowId={wfState.workflowId} />
        </div>
      )}

      {/* Decorative elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 left-1/4 w-96 h-96 bg-cyan-500/10 rounded-full blur-3xl" />
        <div className="absolute bottom-0 right-1/4 w-96 h-96 bg-blue-500/10 rounded-full blur-3xl" />
      </div>

      <div className="relative px-4">
        {/* Header */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center gap-3 mb-4 px-4 py-2 rounded-full bg-cyan-500/10 border border-cyan-500/20">
            <Battery className="text-cyan-400" size={20} />
            <span className="text-cyan-400 text-sm font-medium">
              {VERIFICATION_CLAIM}
            </span>
          </div>
          <h1 className="text-4xl md:text-5xl font-bold text-white mb-4">
            Battery Room
            <span className="block text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500">
              Hydrogen Ventilation Calculator
            </span>
          </h1>
          <p className="text-slate-400 text-lg max-w-[42rem] mx-auto leading-relaxed">
            Calculate ventilation requirements for battery installations using
            the standard EN 50272-2 formula:{" "}
            <code className="text-cyan-400 whitespace-nowrap inline-block">
              Q = 0.05 × n × I<sub>gas</sub> × C<sub>10</sub> / 1000
            </code>
          </p>
        </div>

        {/* Workflow pre-population banner (EBATT-051 Sprint 2) */}
        {workflowPrePopulated && (
          <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3">
            <p className="text-sm text-amber-200">
              Pre-loaded from AI workflow — verify and adjust before calculating
            </p>
          </div>
        )}

        {/* Calculator Sections */}
        <div className="space-y-4">
          {/* Battery Settings */}
          <Accordion
            title="Battery Settings"
            icon={Battery}
            expanded={expandedSection === "battery"}
            onToggle={() =>
              setExpandedSection(expandedSection === "battery" ? "" : "battery")
            }
          >
            {/* Battery Type Cards - Large Colored Tiles */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-slate-300 mb-3">
                Battery Type
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                {BATTERY_TYPES.map((type) => (
                  <button
                    key={type.id}
                    onClick={() => withInteraction(setBatteryType)(type.id)}
                    className={`p-5 rounded-2xl text-center transition-all border-2 ${
                      batteryType === type.id
                        ? `${type.selectedBg} ${type.borderColor} ring-2 ring-white/20 shadow-lg`
                        : `bg-gradient-to-br ${type.bgColor} border-slate-700/50 hover:${type.borderColor} hover:shadow-md`
                    }`}
                  >
                    <div className="flex flex-col items-center gap-2">
                      <span className="text-4xl">{type.icon}</span>
                      <div className="font-bold text-white text-lg">
                        {type.shortName}
                      </div>
                      <div className="text-xs text-slate-300">
                        {type.description}
                      </div>
                      {batteryType === type.id && (
                        <CheckCircle2 size={22} className="text-white mt-1" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
              <p className="mt-3 text-xs text-slate-400 italic text-center">
                I<sub>gas</sub> ={" "}
                {apiResult?.gasEvolutionCurrent ?? 0}{" "}
                mA/Ah per EN 50272-2 Table 1
              </p>
            </div>

            {/* Charging Method - Colored Tiles */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-slate-300 mb-3">
                Charging Method
              </label>
              <div className="grid grid-cols-2 gap-4">
                {CHARGING_METHODS.map((method) => (
                  <button
                    key={method.id}
                    onClick={() => withInteraction(setChargingMethod)(method.id)}
                    className={`p-4 rounded-xl text-center transition-all border-2 ${
                      chargingMethod === method.id
                        ? `${method.selectedBg} ${method.borderColor} ring-2 ring-white/20 shadow-lg`
                        : `bg-gradient-to-br ${method.bgColor} border-slate-700/50 hover:${method.borderColor} hover:shadow-md`
                    }`}
                  >
                    <div className="flex flex-col items-center gap-2">
                      <span className="text-3xl">{method.icon}</span>
                      <div className="font-bold text-white">{method.name}</div>
                      <div className="text-xs text-slate-300">
                        {method.description}
                      </div>
                      {chargingMethod === method.id && (
                        <CheckCircle2 size={18} className="text-white mt-1" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <NumberInput
                label="Number of Cells (n)"
                value={numCells}
                onChange={withInteraction(setNumCells)}
                placeholder="24"
                min={1}
                note={`Nominal system voltage: ${((parseFloat(numCells) || 0) * (CELL_VOLTAGES[batteryType] || 2.0)).toFixed(1)} Volts`}
              />
              <NumberInput
                label={`Battery Capacity (${capacityBasisLabel(batteryType)})`}
                value={batteryCapacity}
                onChange={withInteraction(setBatteryCapacity)}
                unit="Ah"
                placeholder="100"
                min={1}
                note={capacityBasisNote(batteryType)}
              />
            </div>
          </Accordion>

          {/* Room Dimensions */}
          <Accordion
            title="Room Dimensions"
            icon={Box}
            expanded={expandedSection === "room"}
            onToggle={() =>
              setExpandedSection(expandedSection === "room" ? "" : "room")
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <NumberInput
                label="Length"
                value={length}
                onChange={withInteraction(setLength)}
                unit="m"
                placeholder="5"
                min={0.1}
              />
              <NumberInput
                label="Width"
                value={width}
                onChange={withInteraction(setWidth)}
                unit="m"
                placeholder="4"
                min={0.1}
              />
              <NumberInput
                label="Height"
                value={height}
                onChange={withInteraction(setHeight)}
                unit="m"
                placeholder="3"
                min={0.1}
              />
            </div>
            <div className="mt-4 p-4 rounded-xl bg-slate-800/50 border border-slate-700/50">
              <div className="flex items-center justify-between">
                <span className="text-slate-300">Calculated Room Volume</span>
                <span className="text-xl font-bold text-cyan-400">
                  {results.roomVolume} m³
                </span>
              </div>
            </div>

            {/* Advanced Options */}
            <div className="mt-6">
              <button
                onClick={() => setShowAdvanced(!showAdvanced)}
                className="flex items-center gap-2 text-sm text-cyan-400 hover:text-cyan-300 transition-colors"
              >
                <Settings
                  size={16}
                  className={`transition-transform ${showAdvanced ? "rotate-90" : ""}`}
                />
                Advanced Options
              </button>

              {showAdvanced && (
                <div className="mt-4 p-4 bg-slate-800/30 rounded-xl border border-slate-700/50">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="flex items-center gap-3">
                      <Thermometer
                        size={18}
                        className="text-amber-400 flex-shrink-0"
                      />
                      <NumberInput
                        label="Ambient Temperature"
                        value={ambientTemp}
                        onChange={setAmbientTemp}
                        unit="°C"
                        placeholder="25"
                        note="Room ambient temperature"
                      />
                    </div>
                    <div className="flex items-center gap-3">
                      <Mountain
                        size={18}
                        className="text-emerald-400 flex-shrink-0"
                      />
                      <NumberInput
                        label="Altitude"
                        value={altitude}
                        onChange={setAltitude}
                        unit="m"
                        placeholder="0"
                        note="Height above sea level"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
          </Accordion>

          {/* Ventilation Settings */}
          <Accordion
            title="Ventilation Settings"
            icon={Fan}
            expanded={expandedSection === "ventilation"}
            onToggle={() =>
              setExpandedSection(
                expandedSection === "ventilation" ? "" : "ventilation",
              )
            }
          >
            {/* Ventilation Type - Colored Tiles */}
            <div className="mb-6">
              <label className="block text-sm font-medium text-slate-300 mb-3">
                Ventilation Type
              </label>
              <div className="grid grid-cols-2 gap-4">
                {VENTILATION_TYPES.map((type) => (
                  <button
                    key={type.id}
                    onClick={() => setVentilationType(type.id)}
                    className={`p-4 rounded-xl text-center transition-all border-2 ${
                      ventilationType === type.id
                        ? `${type.selectedBg} ${type.borderColor} ring-2 ring-white/20 shadow-lg`
                        : `bg-gradient-to-br ${type.bgColor} border-slate-700/50 hover:${type.borderColor} hover:shadow-md`
                    }`}
                  >
                    <div className="flex flex-col items-center gap-2">
                      <span className="text-3xl">{type.icon}</span>
                      <div className="font-bold text-white">{type.name}</div>
                      <div className="text-xs text-slate-300">
                        {type.description}
                      </div>
                      {ventilationType === type.id && (
                        <CheckCircle2 size={18} className="text-white mt-1" />
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>

            <NumberInput
              label="Height Difference (Inlet to Outlet)"
              value={heightDifference}
              onChange={withInteraction(setHeightDifference)}
              unit="m"
              placeholder="1.5"
              min={0.1}
              note="Vertical distance between low-level inlet and high-level outlet apertures"
            />

            {/* Stack Effect Enhancement Toggle */}
            <div className="mt-4 p-4 rounded-xl border border-slate-600/50 bg-slate-800/30">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <Settings size={16} className="text-slate-400" />
                  <span className="text-slate-300 text-sm font-medium">
                    Stack Effect Enhancement
                  </span>
                  <span className="text-xs text-amber-400 px-2 py-0.5 bg-amber-500/20 rounded">
                    Optional
                  </span>
                </div>
                <button
                  onClick={() => setUseStackEffect(!useStackEffect)}
                  className={`w-12 h-6 rounded-full transition-colors ${useStackEffect ? "bg-cyan-500" : "bg-slate-600"}`}
                >
                  <div
                    className={`w-5 h-5 rounded-full bg-white shadow transition-transform ${useStackEffect ? "translate-x-6" : "translate-x-0.5"}`}
                  />
                </button>
              </div>
              <p className="text-xs text-slate-500">
                Uses thermal buoyancy equation for more accurate natural
                ventilation sizing. Standard EN 50272-2 formula (A = 28×Q) is
                used when disabled.
                {useStackEffect && ` ${STACK_EFFECT_NOTE}`}
              </p>
              {useStackEffect && (
                <div className="mt-3">
                  <NumberInput
                    label="Temperature Rise (ΔT)"
                    value={deltaT}
                    onChange={withInteraction(setDeltaT)}
                    unit="K"
                    placeholder="5"
                    min={1}
                    note="Typical battery room temperature rise above ambient"
                  />
                </div>
              )}
            </div>

            {ventilationType === "Hybrid" && (
              <div className="mt-6 p-4 rounded-xl border border-cyan-500/30 bg-cyan-500/5">
                <div className="flex items-center gap-2 mb-4">
                  <Fan size={18} className="text-cyan-400" />
                  <span className="text-cyan-400 font-semibold">
                    Fan Configuration
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <NumberInput
                    label="Minimum Fan Flow Rate"
                    value={fanFlowRate}
                    onChange={setFanFlowRate}
                    unit="m³/h"
                    disabled
                    note="Auto-calculated from ventilation requirements"
                  />
                  <NumberInput
                    label="Fan Flow Margin"
                    value={fanFlowMargin}
                    onChange={setFanFlowMargin}
                    unit="%"
                    placeholder="20"
                    min={0}
                    note="Safety margin above minimum flow"
                  />
                  <NumberInput
                    label="Fans in Base System (n)"
                    value={fansInParallel}
                    onChange={setFansInParallel}
                    placeholder="1"
                    min={1}
                    step={1}
                    note="Number of fans in normal operation"
                  />
                  <NumberInput
                    label="Redundant Fans (+n)"
                    value={fanRedundancy}
                    onChange={setFanRedundancy}
                    placeholder="1"
                    min={0}
                    step={1}
                    note="Additional backup fans (n+1 redundancy)"
                  />
                </div>
              </div>
            )}
          </Accordion>

          {/* Results */}
          <Accordion
            title="Calculation Results"
            icon={Gauge}
            expanded={expandedSection === "results"}
            onToggle={() =>
              setExpandedSection(expandedSection === "results" ? "" : "results")
            }
          >
            {apiResult === null && !authentication.isAuthenticated ? (
              <>
                {/* Auth/registration prompt when not authenticated */}
                {apiError && !apiError.includes("Authentication required") && (
                  <div className="mb-4 p-4 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-3">
                    <AlertTriangle size={20} className="text-red-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-red-300">{apiError}</p>
                  </div>
                )}
                <div className="p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl">
                  <div className="flex items-start gap-3">
                    <AlertTriangle
                      className="text-amber-400 flex-shrink-0 mt-0.5"
                      size={18}
                    />
                    <div className="text-sm text-amber-200 space-y-3">
                      <p>Sign in to access the calculation engine.</p>
                      <Link
                        href={`/auth/signup?returnTo=${encodeURIComponent("/tools/hydrogen-venting-calculator")}`}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg transition-colors text-sm"
                      >
                        Create Free Account
                      </Link>
                      <p className="text-xs text-amber-300/70">
                        Already have an account?{" "}
                        <Link href={`/auth/login?returnTo=${encodeURIComponent("/tools/hydrogen-venting-calculator")}`} className="underline hover:text-amber-200">
                          Log in
                        </Link>
                      </p>
                    </div>
                  </div>
                </div>

                {/* Calculating Indicator */}
                {isCalculating && (
                  <div className="mt-4 p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center gap-3">
                    <Loader2 size={16} className="text-cyan-400 animate-spin" />
                    <p className="text-sm text-cyan-300">Calculating...</p>
                  </div>
                )}
              </>
            ) : apiResult === null ? (
              <>
                {/* Authenticated but no calculation yet — prompt to interact */}
                {apiError && (
                  <div className="mb-4 p-4 rounded-xl bg-red-500/10 border border-red-500/30 flex items-start gap-3">
                    <AlertTriangle size={20} className="text-red-400 shrink-0 mt-0.5" />
                    <p className="text-sm text-red-300">{apiError}</p>
                  </div>
                )}
                <div className="p-4 bg-cyan-500/10 border border-cyan-500/30 rounded-xl">
                  <div className="flex items-start gap-3">
                    <Gauge className="text-cyan-400 flex-shrink-0 mt-0.5" size={18} />
                    <p className="text-sm text-cyan-200">
                      Modify any input above to start the calculation.
                    </p>
                  </div>
                </div>
                {isCalculating && (
                  <div className="mt-4 p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center gap-3">
                    <Loader2 size={16} className="text-cyan-400 animate-spin" />
                    <p className="text-sm text-cyan-300">Calculating...</p>
                  </div>
                )}
              </>
            ) : (
              <>
                {/* Calculating Indicator */}
                {isCalculating && (
                  <div className="mb-4 p-3 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center gap-3">
                    <Loader2 size={16} className="text-cyan-400 animate-spin" />
                    <p className="text-sm text-cyan-300">Calculating...</p>
                  </div>
                )}

            {/* Compliance Banner */}
            <div
              className={`mb-6 p-4 rounded-xl flex items-center gap-4 ${
                results.isCompliant
                  ? "bg-emerald-500/10 border border-emerald-500/30"
                  : "bg-amber-500/10 border border-amber-500/30"
              }`}
            >
              {results.isCompliant ? (
                <CheckCircle2 size={32} className="text-emerald-400" />
              ) : (
                <AlertTriangle size={32} className="text-amber-400" />
              )}
              <div>
                <h3
                  className={`font-bold text-lg ${results.isCompliant ? "text-emerald-400" : "text-amber-400"}`}
                >
                  {results.isCompliant ? <a href={VERIFICATION_HREF} className="underline hover:text-emerald-300">{VERIFICATION_CLAIM}</a> : "Review Required"}
                </h3>
                <p className="text-slate-300 text-sm">
                  Safety margin: {results.safetyMargin}% {SAFETY_MARGIN_BASIS}
                </p>
              </div>
            </div>

            {/* Formula Display */}
            <div className="mb-6 p-4 rounded-xl bg-slate-800/50 border border-slate-700/50">
              <div className="text-xs text-slate-400 mb-2">
                EN 50272-2 — Hydrogen Generation (informational):
              </div>
              <code className="text-cyan-400 text-sm">
                QH₂ = 0.42×10⁻³ × {numCells} ×{" "}
                {apiResult?.gasEvolutionCurrent ?? 0} ×{" "}
                {batteryCapacity} / 1000 = {results.hydrogenProduction} m³/h
              </code>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <ResultCard
                label="Hydrogen Production Rate"
                value={results.hydrogenProduction}
                unit="m³/h"
                note={`QH₂ = 0.42×10⁻³ × n × Igas × ${capacityBasisLabel(batteryType)} / 1000 (informational). ${HYDROGEN_PRODUCTION_NOTE}`}
                highlight
              />
              <ResultCard
                label="Required Ventilation Flow"
                value={results.naturalVentFlow}
                unit="m³/h"
                note={
                  ventilationType === "Hybrid"
                    ? "Natural backup ventilation flow"
                    : `Q = 0.05 × n × Igas × ${capacityBasisLabel(batteryType)} / 1000 (EN 50272-2 required flow)`
                }
              />
              <ResultCard
                label="Natural Air Changes"
                value={results.naturalAirChanges}
                unit="ACH"
                note="Supplementary metric (not EN 50272-2 requirement)"
              />
              {ventilationType === "Hybrid" && (
                <>
                  <ResultCard
                    label="Forced Air Changes"
                    value={results.forcedAirChanges}
                    unit="ACH"
                    note="Room air changes through mechanical ventilation"
                  />
                  <ResultCard
                    label="Adjusted Fan Flow Rate"
                    value={results.adjustedOneFanFlow}
                    unit="m³/h"
                    note={`With ${fanFlowMargin}% safety margin applied`}
                  />
                  <ResultCard
                    label="Per-Fan Flow Rate"
                    value={results.perFanFlow}
                    unit="m³/h"
                    note="Required flow per fan in parallel operation"
                  />
                  <ResultCard
                    label="Total Fans Required"
                    value={results.totalFansWithRedundancy}
                    unit="fans"
                    note={`${fansInParallel} base + ${fanRedundancy} redundant (n+${fanRedundancy})`}
                    highlight
                  />
                </>
              )}
              <ResultCard
                label="Required Aperture Area"
                value={results.apertureArea}
                unit="cm²"
                note={
                  useStackEffect
                    ? `${STACK_EFFECT_NOTE} A = 28·Q with eBatt's 100 cm² floor: ${results.standardApertureArea} cm²`
                    : "A = 28 × Q (EN 50272-2:2001 cl. 8.3)"
                }
                highlight
              />
              <ResultCard
                label="Equivalent Opening Diameter"
                value={results.requiredDiameter}
                unit="cm"
                note="Circular opening equivalent diameter"
              />{results.safetyDistanceMm && <ResultCard label={SAFETY_DISTANCE_LABEL} value={results.safetyDistanceMm} unit="mm" note={SAFETY_DISTANCE_CAVEAT} />}
            </div>

            {results.forcedVentilationNeeded &&
              ventilationType === "Natural" && (
                <div className="mt-6 p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3">
                  <AlertTriangle
                    className="text-amber-400 mt-0.5 flex-shrink-0"
                    size={20}
                  />
                  <div>
                    <h4 className="text-amber-400 font-semibold">
                      Forced Ventilation Recommended
                    </h4>
                    <p className="text-slate-300 text-sm mt-1">
                      High air change rate detected. Consider switching to
                      Hybrid ventilation mode for safer operation.
                    </p>
                  </div>
                </div>
              )}

            {/* Recommendations Section */}
            {results.recommendations.length > 0 && (
              <div className="mt-6 p-4 rounded-xl bg-blue-500/10 border border-blue-500/20">
                <h4 className="font-semibold text-blue-400 mb-3 flex items-center gap-2">
                  <MessageSquare size={18} />
                  Recommendations
                </h4>
                <ul className="space-y-2">
                  {results.recommendations.map((rec, i) => (
                    <li
                      key={i}
                      className="text-sm text-slate-300 flex items-start gap-2"
                    >
                      <span className="text-blue-400 mt-0.5">→</span>
                      {rec}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Safety Thresholds */}
            <div className="mt-6 p-4 rounded-xl bg-slate-800/50 border border-slate-700/50">
              <h4 className="font-semibold text-slate-300 mb-3">
                Hydrogen Safety Thresholds
              </h4>
              <div className="space-y-2 text-sm">
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-emerald-500"></div>
                  <span className="text-slate-400">
                    &lt; 1% H₂ - Normal operation
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-amber-500"></div>
                  <span className="text-slate-400">
                    1-2% H₂ - Alarm level, increase ventilation
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-500"></div>
                  <span className="text-slate-400">
                    2-4% H₂ - Shutdown level, evacuate area
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-700"></div>
                  <span className="text-slate-400">
                    &gt; 4% H₂ - LEL (Lower Explosive Limit)
                  </span>
                </div>
              </div>
            </div>

            {/* Request Quote bridge (EBATT-040 Sprint 10) */}
            {apiResult && authentication.isAuthenticated && (
              <div className="mt-6 space-y-2">
                <button
                  onClick={requestQuote}
                  disabled={quoteLoading}
                  className="w-full py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 hover:border-amber-400/50 transition-all flex items-center justify-center gap-2 text-sm font-medium disabled:opacity-50 disabled:cursor-wait"
                >
                  {quoteLoading ? (
                    <>
                      <Loader2 size={16} className="animate-spin" />
                      Creating Quote Draft...
                    </>
                  ) : (
                    <>
                      <FileDown size={16} />
                      Request Quote for This Configuration
                    </>
                  )}
                </button>
                {quoteError && (
                  <p className="text-xs text-red-400 text-center">{quoteError}</p>
                )}
              </div>
            )}

            {/* Compliance Certificate download (EBATT-043 Sprint 3 Phase 2) */}
            {apiResult && authentication.isAuthenticated && (
              <EN50272ComplianceCertDownload
                batteryParams={pdfProps.batteryParams}
                roomParams={pdfProps.roomParams}
                results={pdfProps.results}
              />
            )}

            {/* Project Details for PDF */}
            <div className="mt-6 p-4 rounded-xl bg-slate-800/30 border border-slate-700/50">
              <h4 className="font-semibold text-slate-300 mb-3 flex items-center gap-2">
                <FileDown size={18} className="text-cyan-400" />
                PDF Report Details (Optional)
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-slate-400 mb-1">
                    Project Name
                  </label>
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="e.g., Main Battery Room"
                    className="w-full px-3 py-2 bg-slate-800/80 border border-slate-600/50 rounded-lg text-white text-sm focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none placeholder:text-slate-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-400 mb-1">
                    Location
                  </label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g., Building A, Level 2"
                    className="w-full px-3 py-2 bg-slate-800/80 border border-slate-600/50 rounded-lg text-white text-sm focus:ring-2 focus:ring-cyan-400 focus:border-transparent outline-none placeholder:text-slate-500"
                  />
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="mt-6 flex flex-col sm:flex-row gap-3">
              {isClient && (
                <button
                  onClick={showPaymentFlow}
                  disabled={isGenerating}
                  className={`flex-1 flex items-center justify-center gap-2 px-6 py-4 rounded-xl font-semibold text-white transition-all hover:scale-[1.02] active:scale-[0.98] ${
                    isGenerating ? "opacity-70 cursor-wait" : ""
                  }`}
                  style={{
                    background: isGenerating
                      ? "linear-gradient(135deg, #475569 0%, #334155 100%)"
                      : "linear-gradient(135deg, #0891b2 0%, #0e7490 100%)",
                  }}
                >
                  {isGenerating ? (
                    <>
                      <Loader2 size={20} className="animate-spin" />
                      Generating PDF...
                    </>
                  ) : (
                    <>
                      <FileDown size={20} />
                      Download PDF Report
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Auto-save banner (EBATT-214 Sprint 6) — info or error, auto-dismiss 5s */}
            {autoSave.banner && (
              <div
                role="status"
                aria-live="polite"
                className={`mt-3 p-3 rounded-xl text-sm ${
                  autoSave.banner.kind === "error"
                    ? "bg-amber-500/10 border border-amber-500/30 text-amber-200"
                    : "bg-cyan-500/10 border border-cyan-500/30 text-cyan-200"
                }`}
              >
                {autoSave.banner.text}
              </div>
            )}

            {/* Reset & Expert Review */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-700/50">
              <button
                onClick={resetCalculator}
                className="text-sm text-slate-400 hover:text-white transition-colors"
              >
                Reset Calculator
              </button>
              <button
                type="button"
                onClick={() => { void openAskExpert(); }}
                className="px-4 py-2 bg-gradient-to-r from-blue-500 to-cyan-500 text-white text-sm font-medium rounded-lg hover:from-blue-600 hover:to-cyan-600 transition-colors"
              >
                Get Expert Review
              </button>
            </div>
            {isAskExpertOpen && askExpertProjectId !== null && (
              <AskAnExpertModal
                open={isAskExpertOpen}
                onClose={() => setIsAskExpertOpen(false)}
                projectId={askExpertProjectId}
                creditsRemaining={credits.balance ?? 0}
                initialQuestion={askExpertPrefill}
                onSubmitted={() => setIsAskExpertOpen(false)}
              />
            )}
              </>
            )}
          </Accordion>
        </div>

        {/* Info Footer */}
        <div className="mt-8 p-6 rounded-2xl bg-slate-800/30 border border-slate-700/50">
          <div className="flex items-start gap-3">
            <Info size={20} className="text-cyan-400 mt-0.5 flex-shrink-0" />
            <div className="text-sm text-slate-400">
              <p className="mb-2">
                <strong className="text-slate-300">
                  EN 50272-2:2001 Compliance:
                </strong>{" "}
                This calculator implements the standard hydrogen ventilation
                formula.
              </p>
              <ul className="list-disc list-inside space-y-1 text-slate-500">
                <li>
                  <strong>Primary formula:</strong> Q = 0.05 × n × I
                  <sub>gas</sub> × C<sub>10</sub> / 1000 [m³/h]
                </li>
                <li>
                  <strong>Aperture formula:</strong> A = 28 × Q [cm²]
                </li>
                <li>
                  The 0.05 coefficient includes empirical safety factors per
                  standard
                </li>
                <li>{APERTURE_FLOOR_NOTE}</li>
                <li>Gas evolution currents per EN 50272-2 Table 1</li>
              </ul>
            </div>
          </div>
        </div>

        {/* Related Standards */}
        <div className="mt-6 p-6 rounded-2xl bg-slate-800/20 border border-slate-700/30">
          <h4 className="font-semibold text-slate-300 mb-4">
            Related Standards
          </h4>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
            <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700/50">
              <div className="font-medium text-white">EN 50272-2</div>
              <div className="text-slate-400">
                Safety requirements for secondary batteries
              </div>
            </div>
            <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700/50">
              <div className="font-medium text-white">IEC 62485-2</div>
              <div className="text-slate-400">
                Safety requirements for secondary batteries
              </div>
            </div>
            <div className="p-3 bg-slate-800/50 rounded-lg border border-slate-700/50">
              <div className="font-medium text-white">IEEE 1635/ASHRAE 21</div>
              <div className="text-slate-400">
                Ventilation of stationary battery rooms
              </div>
            </div>
          </div>
        </div>

        {/* Disclaimer */}
        <p className="mt-6 text-xs text-slate-500 text-center max-w-2xl mx-auto">
          This calculator provides estimates based on EN 50272-2 methodology.
          Actual requirements may vary based on specific installation
          conditions. Always consult a qualified engineer for final design.
        </p>

        {/* Version Footer */}
        <div className="mt-8 text-center text-slate-500 text-sm">
          <p>
            <a
              href="https://ebatt.ai"
              className="text-cyan-400 hover:text-cyan-300 transition-colors"
            >
              eBatt.ai
            </a>{" "}
            Battery Ventilation Calculator • {VERIFICATION_CLAIM}
          </p>
          <p className="text-xs mt-1 text-slate-600">
            <a href={VERIFICATION_HREF} className="text-cyan-400 hover:text-cyan-300 transition-colors">{VERIFICATION_FOOTER}</a>
          </p>
        </div>

        {/* EBATT-223 Sprint 2: NextStepCard — render once we have a result and an active project. */}
        {apiResult && pcProject ? (() => {
          const next = getNextStepFor(
            pcProject.id,
            Math.max(pcProject.stage, 4),
            pcProject.ieee485Result != null,
            true,
            pcProject.selectedBattery?.batteryId != null,
            pcProject.roomDimensions?.lengthM != null,
            pcProject.h2ZoneResult != null,
          );
          return next ? (
            <NextStepCard
              projectId={pcProject.id}
              fromStage={4}
              recommendedNext={next.recommendedNext}
              alsoOption={next.alsoOption}
            />
          ) : null;
        })() : null}
      </div>

      {/* EBATT-223 Sprint 2: Sync-to-project prompt (spec §2.4). */}
      {syncPromptOpen ? (
        <div
          data-testid="h2-sync-prompt"
          role="dialog"
          aria-modal="true"
          aria-label="Sync room dimensions to project"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
        >
          <div className="max-w-md w-full rounded-2xl bg-slate-900 border border-slate-700 p-6 shadow-xl">
            <h3 className="text-lg font-semibold text-white mb-2">Sync room dimensions to project?</h3>
            <p className="text-sm text-slate-300">
              You changed the room dimensions. Update the project&rsquo;s saved dimensions to match?
              Doing so syncs Room Layout and H<sub>2</sub> Zones to the new values.
            </p>
            <div className="mt-5 flex flex-col sm:flex-row gap-2 sm:justify-end">
              <button
                type="button"
                data-testid="h2-sync-no"
                onClick={handleSyncNo}
                className="rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-slate-200 hover:bg-slate-700"
              >
                No, save calculation only
              </button>
              <button
                type="button"
                data-testid="h2-sync-yes"
                onClick={handleSyncYes}
                className="rounded-lg bg-cyan-600 px-4 py-2 text-sm font-medium text-white hover:bg-cyan-700"
              >
                Yes, sync
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Lead Capture Modal */}
      <LeadCaptureForm
        isOpen={showLeadCapture}
        onClose={handleLeadCaptureClose}
        onSuccess={handleLeadCaptureSuccess}
        calculatorType="h2-venting"
        projectName={projectName}
      />

      {/* Authentication & Tier Selection Modal */}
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
          results ? (
            <div className="text-center text-gray-500">
              <div className="mb-2">
                <strong>Hydrogen Venting Calculation Report</strong>
              </div>
              <div className="text-sm">
                Required Aperture Area: {results.apertureArea} cm²
              </div>
            </div>
          ) : (
            <div className="text-center text-gray-500">
              <div className="mb-2">
                <strong>Hydrogen Venting Calculation Report</strong>
              </div>
              <div className="text-sm">Complete calculation to see preview</div>
            </div>
          )
        }
      />
    </div>
  );
}
