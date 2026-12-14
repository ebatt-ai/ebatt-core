"use client";

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AlertTriangle, BarChart3, Search } from "lucide-react";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  ReferenceArea,
} from "recharts";
import { CHART_COLORS } from "./chart-tokens";
import { useIEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { CalculatorShell } from "@/components/ui/CalculatorShell";
import { Button } from "@/components/ui/Button";
import { Kicker } from "@/components/ui/Kicker";
import { Num } from "@/components/ui/Num";
import { Pill } from "@/components/ui/Pill";
import { Plate } from "@/components/ui/Plate";
import { Select } from "@/components/ui/Select";
import { NumberInput } from "@/components/ui/NumberInput";
import { Input } from "@/components/ui/Input";
import { MethodPopover } from "@/components/ui/MethodPopover";
import { METHOD_CONTENT, type MethodKey } from "./method-content";
import { wattsToAmps } from "@/lib/calculations/shared/load-power-conversion";
// EBATT-935 (OD-52 c): the PDF file name carries the printer-zone date and zone token.
import { reportFileStamp } from "@/lib/reports/report-date";
import { SIZING_PROVENANCE_COPY, SIZING_PROVENANCE_HEADING } from "@/lib/calculations/shared/sizing-provenance";
import { KT_HOURS_HEADER, formatKtHours } from "@/lib/calculations/shared/kt-hours";
import { CHECKED_NOT_SIZED_NOTE, REFERENCE_ONLY_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
// EBATT-441 Sprint 5 / ADR-019. Read, never restated: the UI must not carry a
// second copy of the adjudicated voltages (spec §2.5).
import {
  DEFAULT_EODV_VPC,
  CONSTRUCTION_VOLTAGES,
} from "@/lib/calculations/shared/voltage-tables";
import { ResultTable } from "@/components/ui/ResultTable";
import {
  BATTERY_TYPES_IEEE485 as BATTERY_TYPES,
  BATTERY_SPECS_DISPLAY as BATTERY_SPECS,
  INDUSTRY_FACTORS_DISPLAY as INDUSTRY_FACTORS,
  IEEE485_OUT_OF_SECTION_CELL,
  lfpStandardLabel,
  standardTagForBatteryType,
  STANDARD_VOLTAGES,
  marginFactorToPercent,
} from "@/lib/calculations/shared/constants-public";
import { useWorkflowState } from "@/hooks/useWorkflowState";
import { lfpMethodVersionOf } from "@/lib/calculations/shared/lithium-sizing-types";
import { mapWorkflowToIEEE485Inputs } from "@/lib/project-workflow/calculator-bridge";
import { useProjectContext } from "@/hooks/useProjectContext";
import {
  hydrateIEEE485FromProject,
  buildIEEE485Patch,
} from "@/lib/project-context/calculator-hydrate";
import {
  calculatorLoadsToProjectSteps,
  type CalculatorLoadsMapping,
} from "@/lib/project-context/ieee485-load-profile";
import {
  buildIEEE485SizingWrite,
  postProjectRequirements,
  type IEEE485SizingForm,
} from "@/lib/project-context/ieee485-sizing-write";
import { useAuthenticatedPDFDownload } from "@/hooks/useAuthenticatedPDFDownload";
import {
  useRequestQuote,
  buildIEEE485QuoteTitle,
  serializeIEEE485SourceData,
} from "@/hooks/useRequestQuote";
import {
  useCalculatorAutoSave,
  predictNextRevisionLetter,
} from "@/hooks/useCalculatorAutoSave";
import { WorkflowProgressBar } from "@/components/workflow/WorkflowProgressBar";
import type { IEEE485Result } from "../../../generated/types";
import BatteryPickerModal from "@/components/batteries/BatteryPickerModal";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
// EBATT-331 Sprint 2 — one-shot IEEE 485 → Design Studio battery handoff (client-safe bridge).
import {
  buildBatterySendPayload,
  writeBatterySendPayload,
} from "@/lib/batteries/send-to-studio";
import AskAnExpertModal from "@/components/expert/AskAnExpertModal";
import { LeadCaptureForm } from "./LeadCaptureForm";
import { TierSelectionModal } from "./TierSelectionModal";
import { LithiumSizingFields } from "./LithiumSizingFields";
import { LithiumCatalogueFill } from "./LithiumCatalogueFill";
import { LithiumRatingFields } from "./LithiumRatingFields";
import { LithiumCurrentMapGrid } from "./LithiumCurrentMapGrid";
import { LithiumSizingSummary } from "./LithiumSizingSummary";
import { IEEE485ResultTiles } from "./IEEE485ResultTiles";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
// EBATT-323 Sprint 2 — IEEE 485 → H2 ventilation bridge UI
import { deriveVentilationFromIEEE485 } from "@/lib/ventilation/bridge-client";
import type { IEEE485VentRoomParams } from "@/lib/ventilation/bridge-client";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { BridgeData } from "@/lib/ventilation/ieee485-bridge";
import { buildSafetyVentilationPatch } from "@/lib/project-context/safety-patch";
import { VentilationDesignSummary } from "./VentilationDesignSummary";
import { IEEE485VentilationForm } from "./IEEE485VentilationForm";
import { IEEE485CellCountSummary } from "./IEEE485CellCountSummary";
import { IEEE485RatingBasisLine } from "./IEEE485RatingBasisLine";
import { IEEE485NicdMethodLine } from "./IEEE485NicdMethodLine";
import { IEEE485ChargeCompensationLine } from "./IEEE485ChargeCompensationLine";
import {
  NICAD_COMPLIANCE_KICKER,
  NICAD_PROVENANCE_COPY,
  NICAD_RESULT_KICKER,
  NICAD_WORKSHEET_KICKER,
  NICAD_WORKSHEET_NOTE,
  nicadResultCarriesMethod,
} from "@/lib/calculations/shared/nicad-surfaces";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  TEMPERATURE_INPUT_HINT,
  TEMPERATURE_INPUT_LABEL,
} from "@/lib/calculations/shared/temperature-basis-copy";
// EBATT-323 Sprint 3 — persist the derived H2 ventilation design as an H2VENT doc
import { useSaveToProject } from "@/hooks/useSaveToProject";
import { buildH2VentPdfPropsFromBridge } from "@/lib/ventilation/h2vent-pdf-props";
// EBATT-328 Sprint 3 — visible save chip + shared attach-to-project modal
import { SaveChip } from "@/components/projects/SaveChip";
import { AttachToProjectModal } from "@/components/projects/AttachToProjectModal";
import { usePendingSave } from "@/hooks/usePendingSave";
// EBATT-335 Sprint 3 — Add Charger (DCSC) from IEEE 485 results
import { AddChargerPanel } from "@/components/tools/AddChargerPanel";
import { buildChargerPrefillFromIEEE485 } from "@/lib/dc-systems/ieee485-charger-prefill";
import type { RechargeFactor } from "@/lib/dc-systems/ieee485-charger-prefill";
import type { DcSystemSaveResult } from "@/hooks/useDcSystemSave";

// Dynamic import of pdf function and BatteryReport document
const getPDFGenerator = () =>
  Promise.all([
    import("@react-pdf/renderer").then((mod) => mod.pdf),
    import("./IEEE485PDFReport").then((mod) => mod.BatteryReport),
  ]);

// Deliverable downloads mounted on Cosmic (EBATT-410). next/dynamic with
// ssr:false keeps @react-pdf/renderer off Cosmic's initial chunk — all three
// modules import it at module scope (see IEEE485ComplianceCertDownload.tsx:11,
// SingleLineDiagramDownload.tsx:11, SingleLineDiagramPDF.tsx:12).
const IEEE485ComplianceCertDownload = dynamic(
  () => import("./IEEE485ComplianceCertDownload"),
  { ssr: false, loading: () => null },
);

const SingleLineDiagramDownload = dynamic(
  () => import("./SingleLineDiagramDownload"),
  { ssr: false, loading: () => null },
);

// SLDSaveButton is dynamic where Legacy imports it statically — it reaches
// @react-pdf/renderer transitively, and Cosmic is the default variant so it
// cannot afford that in its initial chunk (EBATT-410 §4.2). The named-export
// form matches Legacy's import and the .then((m) => m.X) idiom already used one
// directory up in IEEE485SizingCalculator.tsx.
const SLDSaveButton = dynamic(
  () => import("./SLDSaveButton").then((m) => m.SLDSaveButton),
  { ssr: false, loading: () => null },
);

/** EBATT-554 (D-3): the reason a result's rows were not filed, or null when they were. */
function loadProfileNoteFor(mapped: CalculatorLoadsMapping): string | null {
  if (mapped.ok) return null;
  return mapped.reason === "idle"
    ? `no load runs from ${mapped.fromMinutes} to ${mapped.toMinutes} min, and a project load profile has no idle periods`
    : "a load row has an invalid start, end or power";
}

/** WCAG 2.2 SC 2.5.8: 24×24 CSS px hit area; -my-1 keeps the 16 px text-xs line box unchanged (#239 D3). */
const MIN_TARGET_CLASS = "inline-flex min-w-6 min-h-6 -my-1 items-center justify-center";

// EBATT-412 Sprint 2 — the `?` method-popover trigger. Local to this file on
// purpose: five call sites in one component do not justify a shared-component
// API in src/components/ui/ (spec §4.3). The trigger glyph is aria-hidden so the
// accessible name comes from triggerLabel, not from "?".
//
// Wording note: nothing in this file may spell out the word that row 9 of the
// EBATT-407 characterization guard counts (ieee485-cosmic-legacy-delta.test.ts:85).
// That guard is textual and counts comments too. Row 9 pins the fact that Cosmic
// does not carry Legacy's collapsible explanatory section; Sprint 2 ships these
// popovers *instead of* porting it (spec §2.4), so row 9 is still true and must
// stay at 0. Spending it on a comment would record a restoration that did not
// happen.
function MethodHint({ methodKey }: { methodKey: MethodKey }) {
  const { kicker, title, body } = METHOD_CONTENT[methodKey];
  return (
    <MethodPopover
      kicker={kicker}
      title={title}
      body={body}
      triggerLabel={`How ${title} is calculated`}
      triggerClassName={`${MIN_TARGET_CLASS} cursor-help`}
    >
      <span
        aria-hidden="true"
        data-testid={`method-hint-${methodKey}`}
        className="ml-1.5 text-ink-3 hover:text-ink-bright cursor-help"
      >
        ?
      </span>
    </MethodPopover>
  );
}

// FR-calc-8: destructure ALL hook fields so TypeScript catches any field
// renames or removals at compile time (compile-time gate for form-state divergence).
// Unused fields in this Sprint 1c-i scaffold are prefixed with _.

export function CosmicIEEE485SizingCalculator() {
  const {
    // State values
    batteryType,
    lithiumInputs,
    lithiumCatalogueFields,
    industry,
    systemVoltage,
    temperature,
    designMargin,
    agingFactor,
    // EBATT-441 Sprint 5 / ADR-019 (a)(b)(c)
    endOfDischargeVoltage,
    equalizeVoltage,
    minOperatingVoltage,
    maxChargeVoltage,
    selectedBattery,
    selectedBatteryDischargeRates,
    showBatteryPicker,
    showDischargeRates,
    selectionResult,
    selectionLoading,
    selectionError,
    loads,
    calculatedCapacity,
    calculationDetails,
    warnings,
    ieee485Result,
    isCalculating,
    expandedSections: _expandedSections,
    chartDataUrl,
    isClient: _isClient,
    isChartMounted,
    // Setters
    setBatteryType,
    setIndustry,
    setSystemVoltage,
    setTemperature,
    setDesignMargin,
    setAgingFactor,
    setEndOfDischargeVoltage,
    setEqualizeVoltage,
    setMinOperatingVoltage,
    setMaxChargeVoltage,
    setLoads,
    setShowBatteryPicker,
    setShowDischargeRates,
    // Ref
    isAuthenticatedRef,
    // Derived
    designMarginError,
    agingFactorError,
    loadErrors,
    availableVoltages,
    chartData,
    // Handlers
    toggleSection: _toggleSection,
    handleBatterySelected,
    handleCatalogBatterySelected,
    handleClearBattery,
    handleFindBestBattery,
    addLoad,
    removeLoad,
    updateLoad,
    handleVoltageChange,
    calculateCapacity,
    restoreResult,
  } = useIEEE485CalculatorState();

  // ── EBATT-441 Sprint 5 — ADR-019 helper text, DERIVED from the tables ───────
  // The hook types `batteryType` as `string` (useIEEE485CalculatorState.ts:41),
  // not `IEEE485BatteryType`, so the ADR-019 records cannot be indexed with it
  // directly. Widen the READ, never the table: a second copy of these numbers in
  // the UI is exactly the drift defect spec §2.5 exists to prevent.
  const eodvDefault =
    (DEFAULT_EODV_VPC as Record<string, number | undefined>)[batteryType] ??
    DEFAULT_EODV_VPC.vrla;
  // ADR-019 (b): equalize is keyed to CONSTRUCTION, not chemistry, and the tool
  // NEVER picks one on the operator's behalf (spec §4.1). The table is shown as
  // a reference; the field has no default. Legacy renders this same string.
  const equalizeOptions = CONSTRUCTION_VOLTAGES.filter((c) =>
    (c.appliesTo as readonly string[]).includes(batteryType),
  )
    // ADR-019 (b.3): `note` carries the band, the rate class and the duration limit
    // ("max 12 h", and VR AGM's "below 2.29 equalization does not occur at all").
    // It MUST be rendered: nicad's 1.6 is a point-pick inside a 1.50-1.65 band, and
    // without the note it reads as an adjudicated constant. Read, never restated.
    .map((c) => `${c.construction} ${c.equalizeVpc ?? "none required"}${c.note ? ` (${c.note})` : ""}`)
    .join("; ");

  // ── UI-only state (mirrors Legacy consumer exactly, kept in component body) ──
  // EBATT-225 Sprint 4 follow-up (#159) — Ask an expert flow on calculator CTA
  const [isAskExpertOpen, setIsAskExpertOpen] = useState(false);
  const [askExpertProjectId, setAskExpertProjectId] = useState<string | null>(null);
  // EBATT-284: live credit balance fetched at expert-modal open (#357 follow-up).
  // null = unknown → AskAnExpertModal fails open (server 402 is authoritative).
  const [liveCredits, setLiveCredits] = useState<number | null>(null);
  const [workflowPrePopulated, setWorkflowPrePopulated] = useState(false);
  const [pcHydrated, setPcHydrated] = useState(false);
  // EBATT-540 (#1127, D-8): the result restored from the project on open; the
  // panel labels it until a new calculation replaces the object.
  const [restoredResult, setRestoredResult] = useState<IEEE485Result | null>(null);
  // EBATT-540 (D-3): the D8 inputs as hydration opened them; the write-back sends only changes.
  const openedSizingRef = useRef<IEEE485SizingForm | null>(null);
  const [sizingWriteError, setSizingWriteError] = useState<string | null>(null);
  // EBATT-554 (#1235, D-3): why the rows of the last result were not filed as the project's load profile.
  const [loadProfileNote, setLoadProfileNote] = useState<string | null>(null);
  // EBATT-554 (D-4): the profile the last calculated result was sized from; Save re-files it with the result.
  const resultLoadProfileRef = useRef<ReturnType<typeof buildIEEE485Patch>["loadProfile"]>(undefined);

  // ── EBATT-323 Sprint 2: derive H2 ventilation from IEEE 485 sizing ──────────
  // R1: all derive-flow hooks are declared here at the top level, NEVER inside
  // the {ieee485Result && (...)} render branch (Rules-of-Hooks).
  const [ventResult, setVentResult] = useState<VentilationDesignResult | null>(null);
  const [ventBridge, setVentBridge] = useState<BridgeData | null>(null);
  const [ventError, setVentError] = useState<string | null>(null);
  const [ventLoading, setVentLoading] = useState(false);
  const [showVentForm, setShowVentForm] = useState(false);
  // ── EBATT-323 Sprint 3: H2VENT document save ────────────────────────────────
  // R2: these hooks are also declared at the top level, never inside the
  // {ventResult && ...} render branch (Rules-of-Hooks). ventRoomParams retains
  // the room dims the design was derived with (BridgeData carries only roomVolume)
  // so the mapper can build the PDF props on save.
  const [ventRoomParams, setVentRoomParams] =
    useState<IEEE485VentRoomParams | null>(null);
  const [savedH2Vent, setSavedH2Vent] = useState(false);
  const {
    save: saveH2Vent,
    isSaving: savingH2Vent,
    error: saveH2VentError,
  } = useSaveToProject();

  // ── EBATT-335 Sprint 3: Add Charger (DCSC) from this IEEE 485 sizing ─────────
  // R1: like the derive-flow hooks above, these are declared at the TOP LEVEL,
  // NEVER inside the {ieee485Result && (...)} render branch (Rules-of-Hooks).
  // The memoised prefill null-guards ieee485Result — buildChargerPrefillFromIEEE485
  // requires a non-null IEEE485Result, and ieee485Result is IEEE485Result | null.
  const [addChargerOpen, setAddChargerOpen] = useState(false);
  const [chargerResult, setChargerResult] = useState<DcSystemSaveResult | null>(
    null,
  );
  const [recharge, setRecharge] = useState<RechargeFactor>("C/10");
  const chargerPrefill = useMemo(
    () =>
      ieee485Result
        ? buildChargerPrefillFromIEEE485({
            loads,
            systemVoltage,
            result: ieee485Result,
            recharge,
          })
        : null,
    [ieee485Result, loads, systemVoltage, recharge],
  );

  // isAskExpertOpen + askExpertProjectId consumed in JSX (Phase V)

  // ── Refs (parallel to Legacy 300-303) ──────────────────────────────────────
  const wfPopulatedRef = useRef(false);
  const wfReportedRef = useRef(false);
  const stageAdvancedForResultRef = useRef<IEEE485Result | null>(null);
  const pcPatchedResultRef = useRef<IEEE485Result | null>(null);

  // ── Workflow state integration (EBATT-051 Sprint 2) ─────────────────────────
  const { state: wfState, reportResult } = useWorkflowState("sizing");

  // ── ProjectContext integration (EBATT-203 Sprint 1) ─────────────────────────
  let pcCtx: ReturnType<typeof useProjectContext> | null = null;
  // eslint-disable-next-line react-hooks/rules-of-hooks -- intentional: try/catch allows calculator without provider (parallel to Legacy 310-311)
  try { pcCtx = useProjectContext(); } catch { /* calculator works without provider */ }
  const pcProject = pcCtx?.project ?? null;
  const pcPatch = pcCtx?.patchContext ?? null;
  const pcAdvanceStage = pcCtx?.advanceStage ?? null;

  // ── Pre-populate form fields from workflow state ────────────────────────────
  useEffect(() => {
    if (!wfState || wfPopulatedRef.current) return;
    if (wfState.stepStatus !== "ready" && wfState.stepStatus !== "running" && wfState.stepStatus !== "complete") return;

    const mapped = mapWorkflowToIEEE485Inputs(wfState);
    if (!mapped) return;

    wfPopulatedRef.current = true;
    setBatteryType(mapped.batteryType);
    setSystemVoltage(mapped.systemVoltage);
    setTemperature(mapped.temperature);
    setDesignMargin(mapped.designMargin);
    if (mapped.loads.length > 0) {
      setLoads(mapped.loads);
    }
    setWorkflowPrePopulated(true);
  }, [wfState, setBatteryType, setSystemVoltage, setTemperature, setDesignMargin, setLoads]);

  // ── ProjectContext hydration — pre-fill form from active project (EBATT-203) ─
  useEffect(() => {
    if (pcHydrated || !pcProject || workflowPrePopulated) return;

    const defaults: import("@/lib/project-context/calculator-hydrate").IEEE485Hydration = {
      batteryType,
      industry,
      systemVoltage,
      temperature,
      designMargin,
      // EBATT-249 Sprint 2: deliberately [] (not current loads state) — when
      // PC has no steps, hydrated.loads stays empty, setLoads below never
      // fires, and the hook's default "Main DC Load" survives.
      loads: [],
    };
    const hydrated = hydrateIEEE485FromProject(pcProject, defaults);

    setBatteryType(hydrated.batteryType);
    setIndustry(hydrated.industry);
    setSystemVoltage(hydrated.systemVoltage);
    setTemperature(hydrated.temperature);
    // EBATT-914: only a project that HOLDS a margin marks it touched; with none
    // the chemistry's untouched default stays in force (spec §3 Journey 4).
    if (hydrated.savedDesignMargin !== undefined) {
      setDesignMargin(hydrated.savedDesignMargin);
    }
    // EBATT-540 (D-2): D8 values arrive only when the project holds them.
    // EBATT-914: a lithium project refuses an ageing factor beside its
    // end-of-life fraction, and the ageing field is hidden under lithium, so a
    // saved agingFactor is not applied to a lithium hydration.
    if (hydrated.batteryType !== "lithium" && hydrated.agingFactor !== undefined) {
      setAgingFactor(hydrated.agingFactor);
    }
    if (hydrated.endOfDischargeVoltage !== undefined) setEndOfDischargeVoltage(hydrated.endOfDischargeVoltage);
    // EBATT-540 (#1127, D-6): the saved result is already on the project. The
    // write-back, stage-advance and workflow-report effects compare by identity,
    // so they skip it; legacy workflows (D1) never receive a restored result.
    if (hydrated.savedResult) {
      pcPatchedResultRef.current = hydrated.savedResult;
      stageAdvancedForResultRef.current = hydrated.savedResult;
      wfReportedRef.current = true;
      setRestoredResult(hydrated.savedResult);
      restoreResult(hydrated.savedResult);
    }
    openedSizingRef.current = {
      temperature: hydrated.temperature,
      designMargin: hydrated.designMargin,
      agingFactor: hydrated.agingFactor ?? agingFactor,
      endOfDischargeVoltage: hydrated.endOfDischargeVoltage ?? endOfDischargeVoltage,
    };
    if (hydrated.loads.length > 0) {
      setLoads(hydrated.loads);
    }
    // EBATT-554 (#1235 b): no saved steps — the default row runs for the project's backup time.
    const minutes = hydrated.defaultLoadMinutes;
    if (minutes !== undefined) {
      setLoads((prev) => (prev.length === 1
        ? [{ ...prev[0], endTime: prev[0].startTime + minutes, duration: minutes }]
        : prev));
    }
    setPcHydrated(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: hydrate once from pcProject; re-running on form edits would overwrite user input
  }, [pcProject, pcHydrated, workflowPrePopulated]);

  // ── Workflow result reporting ───────────────────────────────────────────────
  useEffect(() => {
    if (!ieee485Result || !wfState || wfReportedRef.current) return;
    wfReportedRef.current = true;
    reportResult({
      result: ieee485Result as unknown as Record<string, unknown>,
      resultSummary: `${ieee485Result.requiredCellCapacity}Ah at ${parseFloat(systemVoltage) || 48}V`,
    });
  }, [ieee485Result, wfState, reportResult, systemVoltage]);

  // ── ProjectContext write-back ───────────────────────────────────────────────
  useEffect(() => {
    if (!ieee485Result || ieee485Result === pcPatchedResultRef.current) return;
    if (!pcProject || !pcPatch) return;
    pcPatchedResultRef.current = ieee485Result;
    const patch = buildIEEE485Patch({
      batteryType,
      industry,
      systemVoltage,
      ieee485Result,
      currentStage: pcProject.stage,
      currentApplication: pcProject.application,
      // EBATT-554 (#1235 a): the rows this result was sized from.
      loads,
    });
    resultLoadProfileRef.current = patch.loadProfile;
    void pcPatch(patch);
    // The note comes from the real mapper: component tests stub buildIEEE485Patch.
    setLoadProfileNote(loadProfileNoteFor(calculatorLoadsToProjectSteps(loads)));
    // EBATT-540 (D-3): the D8 inputs changed since open go to the requirements route.
    const used: IEEE485SizingForm = { temperature, designMargin, agingFactor, endOfDischargeVoltage };
    const sizingWrite = openedSizingRef.current ? buildIEEE485SizingWrite(openedSizingRef.current, used) : null;
    if (sizingWrite) {
      void postProjectRequirements(pcProject.id, sizingWrite).then((r) => {
        setSizingWriteError(r.ok ? null : r.message);
        if (r.ok) openedSizingRef.current = used;
      });
    } else {
      // Nothing differs from the project, so no earlier failure still applies.
      setSizingWriteError(null);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: capture form state at result time only; dep array intentionally restricted to ieee485Result
  }, [ieee485Result]);

  // ── Stage advance (EBATT-223 Sprint 2) ─────────────────────────────────────
  useEffect(() => {
    if (!ieee485Result || !pcProject || !pcAdvanceStage) return;
    if (stageAdvancedForResultRef.current === ieee485Result) return;
    stageAdvancedForResultRef.current = ieee485Result;
    void pcAdvanceStage(4);
  }, [ieee485Result, pcProject, pcAdvanceStage]);

  // PDF filename
  const pdfFileName = useMemo(
    () =>
      `battery-sizing-report-${calculatedCapacity || 0}Ah-${systemVoltage}V-${reportFileStamp()}.pdf`,
    [calculatedCapacity, systemVoltage],
  );

  // PDF props
  const pdfProps = useMemo(
    () => ({
      batterySpecs: {
        capacity: ieee485Result?.requiredCellCapacity || calculatedCapacity || 0,
        voltage: parseFloat(systemVoltage),
        type: batteryType,
        typeName: BATTERY_SPECS[batteryType].name,
        maxDOD: BATTERY_SPECS[batteryType].maxDOD,
        temperature: parseFloat(temperature),
        industry: industry,
        industryName: INDUSTRY_FACTORS[industry].description,
        designMargin: parseFloat(designMargin),
      },
      calculations: calculationDetails || {
        temperatureFactors: { Kt: 1, adjustedPeukertN: 1, tempRateFactor: 1 },
        loadAnalysis: {
          totalDuration: 0,
          avgCurrent: 0,
          peakCurrent: 0,
          peakToAverageRatio: 1,
        },
        capacityFactors: {
          tempMarginAdjustment: 1,
          effectiveAgingFactor: 1,
          effectiveEfficiency: 1,
          totalMargin: 1,
        },
        finalCapacity: ieee485Result?.requiredCellCapacity || 0,
      },
      loads: loads.map((load) => ({
        type: load.type,
        power: load.power,
        current: load.current,
        startTime: load.startTime,
        endTime: load.endTime,
        duration: load.duration,
        powerFactor: load.powerFactor,
        inverterEfficiency: load.inverterEfficiency,
        description: load.description,
      })),
      chartDataUrl,
      ieee485Result,
    }),
    [
      calculatedCapacity,
      systemVoltage,
      batteryType,
      temperature,
      industry,
      calculationDetails,
      loads,
      chartDataUrl,
      ieee485Result,
      designMargin,
    ],
  );

  const autoSave = useCalculatorAutoSave({ docType: "IEEE485" });

  // EBATT-328 Sprint 3 — save-to-project chip orchestration. `pending` runs the
  // caller's save immediately when a project is active, otherwise opens the
  // shared attach modal and runs the queued save — parameterised by the project
  // id the modal resolves — once a project is picked/created (R1).
  const pending = usePendingSave();

  const generatePDFBlob = useCallback(
    async (
      tier: "draft" | "submission" = "submission",
      projectIdOverride?: string,
    ): Promise<Blob | null> => {
      try {
        const [pdfFn, BatteryReportComponent] = await getPDFGenerator();
        const { createElement } = await import("react");
        const isPro = tier === "submission";
        const saved = autoSave.saved;
        const predictedLetter = isPro && saved
          ? predictNextRevisionLetter(saved.revisionLetter)
          : saved?.revisionLetter;
        const element = createElement(BatteryReportComponent, {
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

  // EBATT-328 Sprint 3 — SaveChip click handler.
  // R1 (load-bearing): the naïve `pending.requestSave(() => generatePDFBlob('draft'))`
  // silently no-ops the no-project→attach→save path — that captured
  // generatePDFBlob→autoSave.saveDraft closure is bound to project=null at click
  // time, so re-running it after attach hits saveDraft's project guard and never
  // saves. Instead we hand `requestSave` a project-id-PARAMETERISED action:
  // usePendingSave runs it immediately with the active project's id, or — with no
  // active project — queues it and runs it against the id the attach modal
  // resolves, threading that id straight into saveDraft (which bypasses the stale
  // useActiveProject closure via its projectIdOverride param). The save fires
  // synchronously inside resolveAttach, before the modal's onClose, so no
  // post-attach effect/flag exists that onClose could race.
  const onSaveClick = (): void => {
    pending.requestSave((projectId) => {
      // EBATT-540 (#1127, D-7): Save also files the result on the project record,
      // so a reopen restores what was saved even if the Calculate-time PATCH failed.
      // Active project only — after attach, pcPatch is bound to the previous project.
      if (ieee485Result && pcPatch && projectId === pcProject?.id) {
        // EBATT-554 (D-4): with the profile this result was sized from — never the rows on screen now.
        const loadProfile = resultLoadProfileRef.current;
        void pcPatch(loadProfile ? { ieee485Result, loadProfile } : { ieee485Result });
      }
      void generatePDFBlob("draft", projectId);
    });
  };

  const inputsHash = useMemo(
    () => JSON.stringify({ batteryType, industry, systemVoltage, temperature, designMargin, loads }),
    [batteryType, industry, systemVoltage, temperature, designMargin, loads],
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
    calculatorType: "ieee-485",
    generatePDF: generatePDFBlob,
    fileName: pdfFileName,
    inputsHash,
    calculationResults: ieee485Result
      ? {
          uncorrectedCellSize: ieee485Result.uncorrectedCellSize,
          requiredCellCapacity: ieee485Result.requiredCellCapacity,
          periods: ieee485Result.periods,
          worstCasePeriod: ieee485Result.worstCasePeriod,
          systemConfig: {
            batteryType,
            industry,
            systemVoltage: parseFloat(systemVoltage),
            temperature: parseFloat(temperature),
            designMargin: parseFloat(designMargin),
          },
          loads,
        }
      : undefined,
  });

  isAuthenticatedRef.current = authentication.isAuthenticated;

  // Lead capture constants (parallel to Legacy 575-578)
  const showLeadCapture = false;
  const handleLeadCaptureClose = () => {};
  const handleLeadCaptureSuccess = () => {};

  const askExpertPrefill = useMemo(() => {
    if (!ieee485Result) return "";
    return `IEEE 485 sizing review. Inputs: voltage=${systemVoltage} V, load steps=${loads.length}, lowest expected electrolyte temperature=${temperature}°C, design margin=${designMargin}. Recommended cell capacity: ${ieee485Result.requiredCellCapacity} Ah. Please review for code-compliance.`;
  }, [ieee485Result, systemVoltage, loads.length, temperature, designMargin]);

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

  const quoteSourceData = useMemo(
    () =>
      ieee485Result
        ? serializeIEEE485SourceData({
            batteryType,
            systemVoltage,
            temperature,
            designMargin,
            industry,
            loads,
            ieee485Result,
          })
        : "",
    [ieee485Result, batteryType, systemVoltage, temperature, designMargin, industry, loads],
  );
  const quoteTitle = useMemo(
    () =>
      ieee485Result
        ? buildIEEE485QuoteTitle(systemVoltage, batteryType, ieee485Result.requiredCellCapacity)
        : "",
    [ieee485Result, systemVoltage, batteryType],
  );
  const { requestQuote, isLoading: quoteLoading, error: quoteError } = useRequestQuote({
    sourceType: "ieee485_calculator",
    sourceDataJson: quoteSourceData,
    title: quoteTitle,
    projectId: pcProject?.id, // EBATT-783 (Q3): the draft is linked to the active project
  });

  // ── EBATT-323 Sprint 2: derive-ventilation handlers ─────────────────────────
  const runDerive = useCallback(
    async (roomParams: IEEE485VentRoomParams) => {
      if (!ieee485Result) return;
      setVentLoading(true);
      setVentError(null);
      try {
        const res = await deriveVentilationFromIEEE485({
          ieee485Result: {
            cellsInSeries: ieee485Result.cellsInSeries,
            requiredCellCapacity: ieee485Result.requiredCellCapacity,
          },
          roomParams,
          batteryType,
        });
        if (res.ok) {
          setVentResult(res.result);
          setVentBridge(res.bridgeData);
          setShowVentForm(false);
          // Retain the room params for the H2VENT PDF mapper; reset saved-state
          // so the "Saved ✓" chip clears on a fresh derive (EBATT-323 Sprint 3).
          setVentRoomParams(roomParams);
          setSavedH2Vent(false);
          // Write-back only when an active project is present (R2: pcProject/
          // pcPatch are optional — the calculator renders with no provider).
          if (pcProject && pcPatch) {
            void pcPatch(
              buildSafetyVentilationPatch({
                ventilationResult: res.result,
                priorStage: pcProject.stage,
              }),
            );
          }
        } else {
          setVentError(res.message);
        }
      } finally {
        setVentLoading(false);
      }
    },
    [ieee485Result, batteryType, pcProject, pcPatch],
  );

  const ventFormInitial = useMemo<Partial<IEEE485VentRoomParams>>(
    () => ({
      roomLength: pcProject?.roomDimensions?.lengthM ?? undefined,
      roomWidth: pcProject?.roomDimensions?.widthM ?? undefined,
      roomHeight: pcProject?.roomDimensions?.heightM ?? undefined,
      // R4: temperatureRangeC is a {min,max} range — prefill worst-case .max.
      temperatureCelsius: pcProject?.temperatureRangeC?.max ?? undefined,
      altitudeMeters: 0,
      chargingMethod: "Float",
    }),
    [pcProject],
  );

  const handleDeriveClick = useCallback(() => {
    // R3: lithium produces negligible H2 — the derive action is gated off.
    if (batteryType === "lithium") return;
    const dims = pcProject?.roomDimensions;
    if (dims?.lengthM != null && dims.widthM != null && dims.heightM != null) {
      void runDerive({
        roomLength: dims.lengthM,
        roomWidth: dims.widthM,
        roomHeight: dims.heightM,
        temperatureCelsius: pcProject?.temperatureRangeC?.max ?? 25,
        altitudeMeters: 0,
        chargingMethod: "Float",
      });
    } else {
      setShowVentForm(true);
    }
  }, [batteryType, pcProject, runDerive]);

  // ── EBATT-323 Sprint 3: save the derived design as an H2VENT document ────────
  // Client-side PDF render (mirrors CosmicHydrogenVentingCalculator.tsx:27-31,
  // 171-196): dynamically import @react-pdf/renderer + HydrogenReport, render the
  // mapped props to a blob, and persist via useSaveToProject → the doc-register
  // save route. @react-pdf is code-split off the initial bundle and never runs
  // server-side, so guard:worker stays clean.
  const handleSaveH2Vent = useCallback(async () => {
    if (!ventResult || !ventBridge || !ventRoomParams || !pcProject) return;
    const props = buildH2VentPdfPropsFromBridge(
      ventResult,
      ventBridge,
      ventRoomParams,
      { projectName: pcProject.name },
    );
    const [pdfFn, HydrogenReport] = await Promise.all([
      import("@react-pdf/renderer").then((m) => m.pdf),
      import("./HydrogenVentingPDFReport").then((m) => m.HydrogenReport),
    ]);
    // pdf() expects ReactElement<DocumentProps>; the report is that Document
    // typed by its own props — cast mirrors the shipped H2 calc (L189). eslint
    // no-explicit-any is off repo-wide (eslint.config.mjs:83).
    const element = React.createElement(HydrogenReport, {
      ...props,
      status: "S0",
    }) as any;
    const blob: Blob = await pdfFn(element).toBlob();
    await saveH2Vent({
      pdfBlob: blob,
      projectId: pcProject.id,
      docType: "H2VENT",
      status: "S0",
      title: `H₂ Ventilation — ${pcProject.name || pcProject.id}`,
    });
    setSavedH2Vent(true);
  }, [ventResult, ventBridge, ventRoomParams, pcProject, saveH2Vent]);

  // Phase U (halted — RP-7 pdf-baseline still placeholder): suppress until attempt-11
  void pdfFileName; void pdfProps;

  const [currentSectionId, setCurrentSectionId] = useState<string>("loads");

  const sections = [
    {
      id: "loads",
      label: "Load profile",
      status:
        loads.length > 0 ? ("complete" as const) : ("current" as const),
    },
    {
      id: "battery",
      label: "Battery selection",
      status: selectedBattery ? ("complete" as const) : ("pending" as const),
    },
    {
      id: "results",
      label: "Results",
      status: ieee485Result ? ("complete" as const) : ("pending" as const),
    },
  ];

  // EBATT-BUGFIX-3044: the result-level labels switch on the engine's block,
  // never on `batteryType`. `ieee485Result` is the route result, so a saved
  // pre-LFP-1 lithium result has no block and keeps the IEEE 485 labels.
  const isLithiumResult = ieee485Result?.lithiumSizing != null;
  // EBATT-993: gate the NiCd surfaces on the engine's method note, never on the
  // chemistry string alone, so a stored pre-964 result keeps the IEEE 485 layout.
  const isNicadResult =
    !isLithiumResult &&
    batteryType.trim().toLowerCase() === "nicad" &&
    nicadResultCarriesMethod(ieee485Result);
  const resultVersion = lfpMethodVersionOf(ieee485Result?.lithiumSizing?.methodVersion);
  // EBATT-BUGFIX-3501: the standard tag follows the SELECTED battery type; the
  // result-driven strings below keep switching on the engine's result blocks.
  const standardTag = standardTagForBatteryType(batteryType);
  const isNicadSelected = batteryType.trim().toLowerCase() === "nicad";
  const isLithiumSelected = batteryType.trim().toLowerCase() === "lithium";
  const emptyPanelKicker = isLithiumSelected
    ? `RESULT · ${resultVersion}`
    : isNicadSelected
      ? NICAD_RESULT_KICKER
      : "RESULT · IEEE 485";
  const resultKicker = ieee485Result
    ? isLithiumResult
      ? `RESULT · ${resultVersion}`
      : isNicadResult
        ? NICAD_RESULT_KICKER
        : "RESULT · IEEE 485"
    : emptyPanelKicker;
  // EBATT-945 §4.6: a lithium result seeds Add Charger from its own recharge
  // block; the C/10–C/5 toggle is not rendered for lithium and the button is
  // enabled only for a sized recharge whose charge temperature is not blocked.
  const lithiumRecharge = ieee485Result?.lithiumSizing?.recharge ?? null;
  const lithiumChargeBlocked =
    lithiumRecharge?.chargeTemperature?.status === "blocked";
  const addChargerDisabled =
    isLithiumResult &&
    (lithiumRecharge === null ||
      lithiumRecharge.status !== "sized" ||
      lithiumChargeBlocked);

  const rightPanel = (
    <>
      <Kicker color="rim">
        {resultKicker}
      </Kicker>
      <div className="mt-3 flex items-baseline gap-1">
        <Num size="xl" color="rim" weight={600}>
          {calculatedCapacity != null ? calculatedCapacity.toLocaleString() : "—"}
        </Num>
        <span className="font-mono text-xs text-ink-3">Ah</span>
      </div>
      {ieee485Result !== null && ieee485Result === restoredResult && (
        <p className="mt-1 text-xs text-ink-3" data-testid="ieee485-restored-note">
          Saved result from {pcProject?.name ?? "this project"}. Recalculate after changing an input.
        </p>
      )}
      {calculatedCapacity != null && (
        <div className="mt-4 space-y-3">
          <ResultTable
            rows={[
              {
                label: "Battery Model",
                value: selectedBattery?.model_name ?? "—",
              },
              {
                label: "System Voltage",
                value: `${systemVoltage}V DC`,
              },
              {
                label: "Design Margin",
                value: `${marginFactorToPercent(parseFloat(designMargin))}%`,
              },
              {
                label: "Standard",
                value: isLithiumResult ? lfpStandardLabel(resultVersion) : isNicadResult ? "IEEE Std 1115-2025" : "IEEE 485-2020",
              },
            ]}
          />
          {!isLithiumResult && (ieee485Result as unknown as { isCompliant?: boolean })?.isCompliant && (
            <Pill status="ok" label="IEEE 485 COMPLIANT" />
          )}
        </div>
      )}
      {/* Phase S — FR-result-1 right-panel action footer (parallel to Legacy 1376-1397) */}
      {ieee485Result && (
        <>
          <div className="mt-4 space-y-2">
            <Button
              variant="primary"
              disabled={isGenerating || !authentication.isAuthenticated}
              onClick={() => { void initiateDownload(); }}
            >
              {isGenerating ? "Generating..." : "Download PDF"}
            </Button>
            {pdfError && <p className="text-xs text-fault">{pdfError}</p>}
            <Button
              variant="ghost"
              disabled={quoteLoading}
              onClick={() => { void requestQuote(); }}
            >
              {quoteLoading ? "Requesting..." : "Request quote"}
            </Button>
            {quoteError && <p className="text-xs text-fault">{quoteError}</p>}
            {/* EBATT-328 Sprint 3 — persistent save-to-project chip */}
            <div className="pt-1">
              <SaveChip
                saved={Boolean(autoSave.saved)}
                projectName={pcProject?.name ?? null}
                projectId={pcProject?.id ?? null}
                saveLabel="Save to project"
                saving={autoSave.isSaving}
                onSave={onSaveClick}
                testId="ieee485-save-chip"
              />
            </div>
            {sizingWriteError && (
              <p className="text-xs text-fault" role="alert">
                Sizing inputs were not saved to the project: {sizingWriteError}
              </p>
            )}
            {loadProfileNote && (
              <p className="text-xs text-ink-3" data-testid="ieee485-load-profile-note">
                Load profile not saved to the project: {loadProfileNote}.
              </p>
            )}
          </div>

          {/* Calculation Record download (EBATT-043) — remounted by EBATT-410,
              renamed by EBATT-424 Sprint 2 (PRD §10.1).
              A sibling of the action stack, not a child of it: the child supplies
              its own mt-3, and nesting it inside the space-y-2 stack above would
              double the gap. The ieee485Result re-test is not redundant — it is
              what narrows IEEE485Result | null for the prop type. */}
          {ieee485Result && authentication.isAuthenticated && (
            <div data-testid="ieee485-calculation-record-mount">
              <IEEE485ComplianceCertDownload
                batterySpecs={pdfProps.batterySpecs}
                calculations={pdfProps.calculations}
                ieee485Result={ieee485Result}
              />
            </div>
          )}

          {/* Single-Line Diagram download (EBATT-045) — remounted by EBATT-410.
              Same sibling placement and bare wrapper as the calculation record
              above (renamed by EBATT-424 Sprint 2). */}
          {ieee485Result && authentication.isAuthenticated && (
            <div data-testid="ieee485-sld-download-mount">
              <SingleLineDiagramDownload
                systemVoltage={parseFloat(systemVoltage)}
                batteryType={batteryType}
                ieee485Result={ieee485Result}
              />
            </div>
          )}

          {/* Save SLD to project (EBATT-226) — remounted by EBATT-410. Hidden
              without an active project: the save hook calls useProjectContext()
              unconditionally (useSaveAiDeliverable.ts:86), which throws outside a
              provider, and this calculator can render outside one (EBATT-203). */}
          {ieee485Result && authentication.isAuthenticated && pcProject?.id && (
            <div data-testid="ieee485-sld-save-mount">
              <SLDSaveButton
                systemVoltage={parseFloat(systemVoltage)}
                batteryType={batteryType}
                ieee485Result={ieee485Result}
              />
            </div>
          )}

          {/* EBATT-323 Sprint 2 — derive H2 ventilation from this sizing */}
          <div className="mt-4 space-y-2 pt-3 border-t border-rim-hair">
            <Button
              variant="ghost"
              disabled={ventLoading || batteryType === "lithium"}
              onClick={handleDeriveClick}
            >
              {ventLoading ? "Deriving…" : "Derive H₂ ventilation from this sizing"}
            </Button>
            {batteryType === "lithium" && (
              <p className="text-xs text-ink-3">
                LiFePO₄/lithium does not produce hydrogen — no ventilation design required.
              </p>
            )}
            {ventError && <p className="text-xs text-fault">{ventError}</p>}
            {showVentForm && !ventResult && (
              <IEEE485VentilationForm
                initial={ventFormInitial}
                onSubmit={(params) => { void runDerive(params); }}
                disabled={ventLoading}
              />
            )}
            {ventResult && ventBridge && (
              <>
                <VentilationDesignSummary result={ventResult} bridgeData={ventBridge} />
                {/* EBATT-323 Sprint 3 — persist the derived design as an H2VENT doc */}
                {pcProject ? (
                  <div className="space-y-1">
                    <Button
                      variant="ghost"
                      disabled={savingH2Vent || !ventRoomParams}
                      onClick={() => { void handleSaveH2Vent(); }}
                    >
                      {savingH2Vent ? "Saving…" : "Save to project"}
                    </Button>
                    {savedH2Vent && (
                      <p className="text-xs text-ink-3">
                        Saved to {pcProject.name || "project"} ✓
                      </p>
                    )}
                    {saveH2VentError && (
                      <p className="text-xs text-fault">{saveH2VentError}</p>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-ink-3">
                    Set an active project to save this as a document.
                  </p>
                )}
              </>
            )}
          </div>

          {/* EBATT-335 Sprint 3 — Add Charger (DCSC) from this sizing. Mirrors
              the H₂-vent block idiom; the drawer is triple-guarded so its
              useDcConfiguratorState auth/calculate effects run only while open. */}
          <div className="mt-4 space-y-2 pt-3 border-t border-rim-hair">
            {/* C/10 default with a C/5 option (owner rule, spec §2). Seeds the
                memoised prefill; rechargeRatePercent stays editable inside the
                drawer's environment form (§3 step 3 / §4.4). EBATT-945: not
                rendered for a lithium result (its rate comes from the engine). */}
            {!isLithiumResult && (
              <div className="flex items-center gap-2 text-xs text-ink-3">
                <span>Recharge:</span>
                {(["C/10", "C/5"] as const).map((rf) => (
                  <button
                    key={rf}
                    type="button"
                    aria-pressed={recharge === rf}
                    onClick={() => setRecharge(rf)}
                    className={`${MIN_TARGET_CLASS}${recharge === rf ? " font-semibold text-ink" : ""}`}
                  >
                    {rf}
                  </button>
                ))}
              </div>
            )}
            {isLithiumResult && lithiumRecharge !== null && (
              <div data-testid="lithium-recharge-add-charger" className="space-y-1">
                {lithiumRecharge.messages.map((message, index) => (
                  <p key={index} className="text-xs text-ink-3">
                    {message}
                  </p>
                ))}
                {lithiumRecharge.chargeTemperature && (
                  <p className="text-xs text-ink-3">
                    {lithiumRecharge.chargeTemperature.message}
                  </p>
                )}
              </div>
            )}
            <Button
              variant="ghost"
              onClick={() => setAddChargerOpen(true)}
              disabled={addChargerDisabled}
            >
              Add Charger
            </Button>
            {chargerResult && (
              <p className="text-xs text-ink-3">
                Charger sized: {Math.ceil(chargerResult.chargerRatingA)} A
                {pcProject?.name ? ` · saved to ${pcProject.name} ✓` : " ✓"}
              </p>
            )}
          </div>
          {addChargerOpen && ieee485Result && chargerPrefill && (
            <AddChargerPanel
              open={addChargerOpen}
              onClose={() => setAddChargerOpen(false)}
              prefill={chargerPrefill}
              projectId={pcProject?.id ?? null}
              projectName={pcProject?.name ?? null}
              onAccepted={setChargerResult}
            />
          )}
          {/* EBATT-328 Sprint 3 — shared attach-to-project modal. Opens when the
              save chip is clicked with no active project. Kept inside the
              ieee485Result branch so the modal's unconditional useProjectContext()
              is never mounted on the SSR / provider-less render path. */}
          <AttachToProjectModal
            open={pending.attachOpen}
            onClose={() => {
              pending.cancelAttach();
            }}
            onAttached={pending.resolveAttach}
          />
        </>
      )}
    </>
  );

  return (
    <>
    {/* Phase R — WorkflowProgressBar at top of fragment (reviewer-decided option b, attempt-09) */}
    {wfState?.workflowId && <WorkflowProgressBar workflowId={wfState.workflowId} />}
    {/* EBATT-BUGFIX-3501: the shell title names the TOOL; the standard tag
        follows the selected battery type. */}
    <CalculatorShell
      title="Standby Battery Sizing Calculator"
      standard={standardTag}
      sections={sections}
      currentSectionId={currentSectionId}
      onSectionChange={setCurrentSectionId}
      rightPanel={rightPanel}
    >
      {/* ── Header ── */}
      <div className="px-6 pt-6 pb-4 border-b border-rim-hair">
        <div className="flex items-center gap-3">
          <h1 className="font-display text-ink-bright text-xl leading-tight">
            Standby Battery Sizing Calculator
          </h1>
          <Pill status="ok" label={standardTag} />
        </div>
      </div>

      {/* ── Workflow pre-population banner (parallel to Legacy 681-687) ── */}
      {workflowPrePopulated && (
        <div className="px-6 pt-4">
          <div className="p-3 rounded bg-warn/10 border border-warn/30">
            <p className="text-sm text-warn">
              Pre-loaded from AI workflow — verify and adjust before calculating
            </p>
          </div>
        </div>
      )}

      {/* ── Battery Configuration Section ── */}
      <div className="px-6 py-6 border-b border-rim-hair">
        {/* Battery Type Tiles */}
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Battery Type
          <MethodHint methodKey="ieee485-k-factor" />
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
          {BATTERY_TYPES.map((type) => (
            <button
              key={type.id}
              onClick={() => setBatteryType(type.id)}
              className="text-left"
            >
              <Plate
                level={1}
                accent={batteryType === type.id ? "rim" : undefined}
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
        {/* EBATT-458 Sprint 3 — per-parameter disclosure. Max DOD is
            `checked-not-sized` (EBATT-457/P09 compares it against the finished
            result to raise a warning); Peukert N is `not-read`. Both sentences come
            from the shared registry — do not retype either literal, and do not
            apply one sentence to both parameters. Aging factor is absent from this
            line because it is a real, engine-read control above. */}
        <p className="text-xs text-ink-3 mb-6">
          Reference values for {BATTERY_SPECS[batteryType].name} — Max DOD:{" "}
          {(BATTERY_SPECS[batteryType].maxDOD * 100).toFixed(0)}%.{" "}
          {CHECKED_NOT_SIZED_NOTE} | Peukert N:{" "}
          {BATTERY_SPECS[batteryType].peukertN}. {REFERENCE_ONLY_NOTE}
        </p>

        {/* EBATT-914 — the LFP-1 figures, cosmic-only (spec §2.5). The
            `&& lithiumInputs` guard is required: every existing Cosmic harness
            mocks this hook with a literal that predates EBATT-914's member. */}
        {batteryType === "lithium" && lithiumInputs && (
          <>
            <LithiumCatalogueFill fields={lithiumInputs.fields} marks={lithiumCatalogueFields} />
            <LithiumSizingFields
              fields={lithiumInputs.fields}
              errors={lithiumInputs.errors}
              systemVoltage={systemVoltage}
              onField={lithiumInputs.setField}
              onTier={lithiumInputs.setTier}
            />
            <LithiumRatingFields
              fields={lithiumInputs.fields}
              errors={lithiumInputs.errors}
              onField={lithiumInputs.setField}
              onRatingRow={lithiumInputs.setRatingRow}
            />
            {authentication.isAuthenticated &&
              batteryType === "lithium" &&
              selectedBattery?.source === "catalog" &&
              typeof selectedBattery.id === "number" && (
                <LithiumCurrentMapGrid batteryId={selectedBattery.id} />
              )}
          </>
        )}

        {/* Battery Model Selection */}
        {selectedBattery ? (
          <Plate level={2} accent="rim" className="p-4">
            <div className="flex items-start justify-between mb-2">
              <div>
                <p className="font-mono text-xs text-ink-3 uppercase tracking-wider">
                  Selected Battery
                </p>
                <p className="text-lg font-bold text-ink-bright mt-0.5">
                  {selectedBattery.model_name}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setShowBatteryPicker(true)}
                  aria-expanded={showBatteryPicker}
                  className="px-3 py-1.5 text-xs font-medium text-ink-2 bg-surface border border-rim-hair rounded hover:bg-surface-deep transition-colors"
                >
                  Change
                </button>
                {/* EBATT-331 Sprint 2 — carry this battery's geometry into the
                    Design Studio (cabinet mode) via the one-shot sessionStorage
                    bridge, then full-navigate (mirrors CosmicDcSystemConfigurator). */}
                <button
                  onClick={() => {
                    writeBatterySendPayload(
                      buildBatterySendPayload(
                        selectedBattery,
                        parseFloat(systemVoltage) || 48,
                        selectionResult,
                      ),
                    );
                    window.location.assign("/design-studio");
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-ink-2 bg-surface border border-rim-hair rounded hover:bg-surface-deep transition-colors"
                >
                  Send to Design Studio
                </button>
                <button
                  onClick={handleClearBattery}
                  className="px-3 py-1.5 text-xs font-medium text-fault bg-surface border border-rim-hair rounded hover:bg-fault/10 transition-colors"
                >
                  Clear
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-xs text-ink-2 mt-3">
              <span className="text-ink-3">Chemistry</span>
              <span>{selectedBattery.chemistry}</span>
              <span className="text-ink-3">Cell Voltage</span>
              <span>{selectedBattery.nominal_voltage}V</span>
              <span className="text-ink-3">Capacity</span>
              <span>{selectedBattery.nominal_capacity_ah} Ah</span>
              <span className="text-ink-3">Manufacturer</span>
              <span>{selectedBattery.manufacturer}</span>
              {selectedBattery.weight_kg !== null && (
                <>
                  <span className="text-ink-3">Weight</span>
                  <span>{selectedBattery.weight_kg} kg</span>
                </>
              )}
              {selectedBattery.design_life_years !== null && (
                <>
                  <span className="text-ink-3">Design Life</span>
                  <span>{selectedBattery.design_life_years} years</span>
                </>
              )}
              <span className="text-ink-3">Dimensions</span>
              <span>
                {selectedBattery.dimensions.length_mm}&times;
                {selectedBattery.dimensions.width_mm}&times;
                {selectedBattery.dimensions.height_mm} mm
              </span>
            </div>
            {selectedBatteryDischargeRates &&
              Object.keys(selectedBatteryDischargeRates).length > 0 && (
                <div className="mt-3">
                  <button
                    onClick={() => setShowDischargeRates((v) => !v)}
                    className="text-xs text-rim hover:text-rim/80 transition-colors"
                  >
                    {showDischargeRates ? "Hide" : "Show"} Discharge Rates
                  </button>
                </div>
              )}
          </Plate>
        ) : (
          <div>
            <button
              onClick={() => setShowBatteryPicker(true)}
              aria-expanded={showBatteryPicker}
              className="px-4 py-2.5 text-sm font-medium text-ink-2 bg-surface border border-rim-hair rounded hover:border-rim/50 hover:text-ink-bright transition-all"
            >
              Select Battery Model
            </button>
            <p className="mt-1.5 text-xs text-ink-3">
              Optional — select a specific battery for reference
            </p>
          </div>
        )}

        {/* Industry & System Configuration */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-6">
          <div>
            <label
              htmlFor="industry-select"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Industry Type
            </label>
            <Select
              id="industry-select"
              name="industry"
              value={industry}
              onChange={(val) => {
                setIndustry(val);
                const newVoltages = STANDARD_VOLTAGES[val];
                if (
                  newVoltages &&
                  !newVoltages.includes(parseFloat(systemVoltage))
                ) {
                  handleVoltageChange(String(newVoltages[0]));
                }
              }}
              options={Object.entries(INDUSTRY_FACTORS).map(([key, val]) => ({
                value: key,
                label: val.description,
              }))}
            />
            {INDUSTRY_FACTORS[industry] && (
              <p className="mt-1 text-xs text-ink-3">
                Design margin:{" "}
                {((INDUSTRY_FACTORS[industry].additionalMargin - 1) * 100).toFixed(0)}% —
                a recommendation for this sector. {REFERENCE_ONLY_NOTE}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="voltage-select"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              System Voltage
            </label>
            <Select
              id="voltage-select"
              name="systemVoltage"
              value={systemVoltage}
              onChange={handleVoltageChange}
              options={availableVoltages.map((v) => ({
                value: String(v),
                label: `${v}V DC`,
              }))}
            />
          </div>

          <div>
            <label
              htmlFor="temperature-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              {TEMPERATURE_INPUT_LABEL}
              <MethodHint methodKey="ieee485-temperature-correction" />
            </label>
            <NumberInput
              id="temperature-input"
              name="temperature"
              value={
                Number.isFinite(parseFloat(temperature))
                  ? parseFloat(temperature)
                  : ""
              }
              onChange={(n) => setTemperature(n === "" ? "" : String(n))}
              suffix="°C"
            />
            <p className="mt-1 text-xs text-ink-3">{TEMPERATURE_INPUT_HINT}</p>
            {INDUSTRY_FACTORS[industry] && (
              <p className="mt-1 text-xs text-ink-3">
                Recommended: {INDUSTRY_FACTORS[industry].tempRange.min}°C to{" "}
                {INDUSTRY_FACTORS[industry].tempRange.max}°C
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="design-margin-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Design Margin (IEEE 485)
              <MethodHint methodKey="ieee485-design-margin" />
            </label>
            <NumberInput
              id="design-margin-input"
              name="designMargin"
              value={
                Number.isFinite(parseFloat(designMargin))
                  ? marginFactorToPercent(parseFloat(designMargin))
                  : ""
              }
              onChange={(n) => {
                const p = n === "" ? 0 : n;
                setDesignMargin(String(1 + p / 100));
              }}
              suffix="%"
              min={10}
              step={5}
            />
            <p className="mt-1 text-xs text-ink-3">
              IEEE 485 recommends a 10–15% design margin
            </p>
            {designMarginError && (
              <div
                role="alert"
                className="mt-2 p-3 bg-warn/10 border border-warn/30 rounded flex items-start gap-2"
              >
                <AlertTriangle className="text-warn shrink-0 mt-0.5" size={16} />
                <p className="text-xs text-ink-2">{designMarginError}</p>
              </div>
            )}
          </div>

          {/* EBATT-413 Sprint 3 — the aging factor is a user input, not a fixed
              chemistry constant. Blank means "omit it from the request body", in
              which case the engine falls back to the battery spec's default, so
              today's numbers are preserved exactly. */}
          {/* EBATT-914 — hidden under lithium: LFP-1 refuses an ageing factor
              beside an end-of-life fraction, and the hook clears it on a switch. */}
          {batteryType !== "lithium" && (
          <div>
            <label
              htmlFor="aging-factor-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Aging Factor
              <MethodHint methodKey="ieee485-aging-factor" />
            </label>
            <NumberInput
              id="aging-factor-input"
              name="agingFactor"
              value={
                Number.isFinite(parseFloat(agingFactor))
                  ? parseFloat(agingFactor)
                  : ""
              }
              onChange={(n) => setAgingFactor(n === "" ? "" : String(n))}
              min={1.0}
              max={2.0}
              step={0.05}
              // NumberInput's hasError is `variant === "error" || Boolean(error)`,
              // so this alone sets aria-invalid and renders the message. A
              // hand-rolled role="alert" div here would duplicate it.
              error={agingFactorError ?? undefined}
            />
            <p className="mt-1 text-xs text-ink-3">
              Leave blank to use the {BATTERY_SPECS[batteryType].name} default of{" "}
              {BATTERY_SPECS[batteryType].agingFactor}. IEEE 485 uses 1.25 for
              lead-acid.
            </p>
          </div>
          )}

          {/* EBATT-441 Sprint 5 / ADR-019 (a). Blank means "omit from the request
              body", in which case the engine uses DEFAULT_EODV_VPC for the
              chemistry and today's numbers are preserved exactly (spec §3 A).
              No min/max: ADR-019 (d) locates the reject decision at the Zod
              boundary (spec §2.6), and an HTML bound that disagreed with it
              would be a second, drifting source of truth. Units live in
              `suffix`, never in the label — the label text is the Cosmic↔Legacy
              parity identity (ieee485-parity-manifest.ts:33-35). */}
          <div>
            <label
              htmlFor="eodv-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              End-of-Discharge Voltage
            </label>
            <NumberInput
              id="eodv-input"
              name="endOfDischargeVoltage"
              value={
                Number.isFinite(parseFloat(endOfDischargeVoltage))
                  ? parseFloat(endOfDischargeVoltage)
                  : ""
              }
              onChange={(n) =>
                setEndOfDischargeVoltage(n === "" ? "" : String(n))
              }
              step={0.01}
              suffix="V/cell"
            />
            <p className="mt-1 text-xs text-ink-3">
              Leave blank to use the ADR-019 (a) default of {eodvDefault} V/cell.
            </p>
          </div>

          <div>
            <label
              htmlFor="equalize-voltage-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Equalizing Voltage
            </label>
            <NumberInput
              id="equalize-voltage-input"
              name="equalizeVoltage"
              value={
                Number.isFinite(parseFloat(equalizeVoltage))
                  ? parseFloat(equalizeVoltage)
                  : ""
              }
              onChange={(n) => setEqualizeVoltage(n === "" ? "" : String(n))}
              step={0.01}
              suffix="V/cell"
            />
            <p className="mt-1 text-xs text-ink-3">
              Per construction, not chemistry (ADR-019 (b)): {equalizeOptions}.
              No default is inferred.
            </p>
          </div>

          <div>
            <label
              htmlFor="min-operating-voltage-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Minimum Load Operating Voltage
            </label>
            <NumberInput
              id="min-operating-voltage-input"
              name="minOperatingVoltage"
              value={
                Number.isFinite(parseFloat(minOperatingVoltage))
                  ? parseFloat(minOperatingVoltage)
                  : ""
              }
              onChange={(n) => setMinOperatingVoltage(n === "" ? "" : String(n))}
              step={0.1}
              suffix="V"
            />
            <p className="mt-1 text-xs text-ink-3">
              The DC bus lower limit. Supplied, not derived from a percentage of
              nominal (ADR-019 (c)).
            </p>
          </div>

          <div>
            <label
              htmlFor="max-charge-voltage-input"
              className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
            >
              Maximum Charge Voltage
            </label>
            <NumberInput
              id="max-charge-voltage-input"
              name="maxChargeVoltage"
              value={
                Number.isFinite(parseFloat(maxChargeVoltage))
                  ? parseFloat(maxChargeVoltage)
                  : ""
              }
              onChange={(n) => setMaxChargeVoltage(n === "" ? "" : String(n))}
              step={0.1}
              suffix="V"
            />
            <p className="mt-1 text-xs text-ink-3">
              The DC bus upper limit. With equalizing voltage, re-bases the cell
              count per IEEE 485 §6.2.2 rule 1.
            </p>
          </div>
        </div>
      </div>

      {/* ── Load Profile Section ── */}
      <div className="px-6 py-6">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Load Profile
          <MethodHint methodKey="ieee485-duty-cycle-method" />
        </p>
        <div className="space-y-4">
          {loads.map((load, index) => {
            const voltageNum = parseFloat(systemVoltage);
            return (
              <Plate key={load.id} level={1} className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <span className="text-sm font-medium text-ink-bright">Load {index + 1}</span>
                  {loads.length > 1 && (
                    <button
                      onClick={() => removeLoad(load.id)}
                      aria-label={`Remove load ${index + 1}`}
                      className="px-2 py-1 text-xs text-fault hover:bg-fault/10 rounded transition-colors"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor={`load-type-${load.id}`} className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1">Type</label>
                    <Select
                      id={`load-type-${load.id}`}
                      name={`load-type-${load.id}`}
                      value={load.type}
                      onChange={(v) => updateLoad(load.id, "type", v)}
                      options={[{ value: "dc", label: "DC Load" }, { value: "ac", label: "AC Load" }]}
                    />
                  </div>
                  <div>
                    <label htmlFor={`load-power-${load.id}`} className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1">
                      {load.type === "ac" ? "Apparent Power (kVA)" : "Power (kW)"}
                    </label>
                    <NumberInput
                      id={`load-power-${load.id}`}
                      name={`load-power-${load.id}`}
                      value={Number.isFinite(load.power) ? load.power : ""}
                      onChange={(n) => updateLoad(load.id, "power", n === "" ? 0 : n)}
                      min={0}
                      step={0.1}
                      // EBATT-371 D-10: `?.` is REQUIRED, not defensive noise. Six test
                      // files vi.mock("@/hooks/useIEEE485CalculatorState") with a fixed
                      // literal object that predates `loadErrors` (add-charger,
                      // cosmic-ieee485-acload, cosmic-ieee485-pdf-flow,
                      // ieee485-expert-credit-gate, ieee485-save-chip,
                      // CosmicIEEE485SizingCalculator). Without `?.` every one of them
                      // throws "Cannot read properties of undefined (reading 'get')".
                      // Do not remove it.
                      error={loadErrors?.get(load.id)}
                    />
                    {load.type === "dc" && (
                      <div className="mt-1.5">
                        <label htmlFor={`load-watts-${load.id}`} className="block font-mono text-xs text-ink-3 mb-0.5">or Power (W)</label>
                        <NumberInput
                          id={`load-watts-${load.id}`}
                          name={`load-watts-${load.id}`}
                          value={Number.isFinite(load.power) && load.power !== 0 ? Math.round(load.power * 1000) : ""}
                          onChange={(n) => updateLoad(load.id, "power", n === "" ? 0 : n / 1000)}
                          min={0}
                          step={1}
                        />
                        {Number.isFinite(voltageNum) && voltageNum > 0 && Number.isFinite(load.power) && load.power > 0 && (
                          <p className="mt-0.5 font-mono text-xs text-ink-3" data-testid="watts-amps-readout">≈ {wattsToAmps(load.power * 1000, voltageNum).toFixed(2)} A @ {voltageNum} V</p>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <label htmlFor={`load-start-${load.id}`} className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1">Start (min)</label>
                    <NumberInput
                      id={`load-start-${load.id}`}
                      name={`load-start-${load.id}`}
                      value={Number.isFinite(load.startTime) ? load.startTime : ""}
                      onChange={(n) => updateLoad(load.id, "startTime", n === "" ? 0 : n)}
                      min={0}
                    />
                  </div>
                  <div>
                    <label htmlFor={`load-end-${load.id}`} className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1">End (min)</label>
                    <NumberInput
                      id={`load-end-${load.id}`}
                      name={`load-end-${load.id}`}
                      value={Number.isFinite(load.endTime) ? load.endTime : ""}
                      onChange={(n) => updateLoad(load.id, "endTime", n === "" ? 0 : n)}
                      min={load.startTime}
                    />
                  </div>
                </div>
                {load.type === "ac" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                    <div>
                      <label htmlFor={`load-pf-${load.id}`} className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1">Power Factor</label>
                      <NumberInput
                        id={`load-pf-${load.id}`}
                        name={`load-pf-${load.id}`}
                        value={Number.isFinite(load.powerFactor) ? load.powerFactor : ""}
                        onChange={(n) => updateLoad(load.id, "powerFactor", n === "" ? 1 : n)}
                        min={0}
                        max={1}
                        step={0.01}
                      />
                    </div>
                    <div>
                      <label htmlFor={`load-inveff-${load.id}`} className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1">Inverter Eff.</label>
                      <NumberInput
                        id={`load-inveff-${load.id}`}
                        name={`load-inveff-${load.id}`}
                        value={Number.isFinite(load.inverterEfficiency) ? load.inverterEfficiency : ""}
                        // EBATT-409: `n === "" ? 0.92 : n` mirrors the sibling Power
                        // Factor control above (`n === "" ? 1 : n`) — clearing the field
                        // restores the schema default rather than writing NaN. 0.92 is
                        // schemas.ts:20's default; keep the two in step. min is 0.1, NOT
                        // Legacy's 0 — Legacy's bound contradicts schemas.ts:20's
                        // .min(0.1) and composes payloads the API rejects.
                        onChange={(n) => updateLoad(load.id, "inverterEfficiency", n === "" ? 0.92 : n)}
                        min={0.1}
                        max={1}
                        step={0.01}
                      />
                    </div>
                  </div>
                )}
                {/* EBATT-411 (P04): per-load readout restored from Legacy
                    (LegacyIEEE485SizingCalculator.tsx:1105-1111). Read, never
                    recompute — `duration` and `current` are owned by the hook
                    (useIEEE485CalculatorState.ts:572, :581-587); energy is a
                    display-only derivation of two stored fields. */}
                <div
                  className="mt-3 flex items-center justify-between font-mono text-xs text-ink-3"
                  data-testid={`load-readout-${load.id}`}
                >
                  <span>Duration: {load.duration} min</span>
                  <span>Current: {load.current.toFixed(1)} A</span>
                  <span>Energy: {((load.power * load.duration) / 60).toFixed(2)} kWh</span>
                </div>
                <div className="mt-3">
                  <label
                    htmlFor={`load-desc-${load.id}`}
                    className="block font-mono text-xs text-ink-3 uppercase tracking-wider mb-1"
                  >
                    Description
                  </label>
                  {/* Input.onChange hands back the STRING, not the event
                      (ui/Input.tsx:42) — hence `(v) =>`, not `e.target.value`. */}
                  <Input
                    id={`load-desc-${load.id}`}
                    name={`load-desc-${load.id}`}
                    value={load.description}
                    onChange={(v) => updateLoad(load.id, "description", v)}
                    placeholder="Load description (optional)"
                  />
                </div>
              </Plate>
            );
          })}
          <Button variant="ghost" onClick={addLoad}>+ Add Load</Button>
        </div>

        {/* ── Phase J: Load Profile Visualization ── */}
        {chartData.length > 0 && (
          <div className="mt-6">
            <div className="flex items-center gap-2 mb-3">
              <BarChart3 size={16} className="text-rim" />
              <Kicker color="rim">LOAD PROFILE VISUALIZATION</Kicker>
            </div>

            {/* FR-chart-4 option (b) — screen-reader text summary replacing visual chart announcements */}
            <span className="sr-only">
              {`Load profile chart with ${loads.length} load step${loads.length === 1 ? "" : "s"}. ` +
               `Total duration ${loads.length > 0 ? Math.max(...loads.map((l) => l.endTime)) : 0} minutes. ` +
               `Peak power ${chartData.length > 0 ? Math.max(...chartData.map((d) => (d as { total?: number }).total ?? 0)).toFixed(1) : "0.0"} kW.` +
               (ieee485Result?.worstCasePeriod ? ` Governing section: periods 1 to ${ieee485Result.worstCasePeriod}.` : "")}
            </span>

            <Plate level={1} className="p-4 relative z-[60]" aria-hidden="true">
              <div className="w-full h-64">
                {isChartMounted && (
                  <ResponsiveContainer width="100%" height={256}>
                    <AreaChart
                      data={chartData}
                      margin={{ top: 10, right: 30, left: 0, bottom: 0 }}
                    >
                      <defs>
                        {loads.map((_, index) => (
                          <linearGradient
                            key={`gradient-${index}`}
                            id={`cosmicColorLoad${index}`}
                            x1="0"
                            y1="0"
                            x2="0"
                            y2="1"
                          >
                            <stop
                              offset="5%"
                              stopColor={CHART_COLORS.multiLine[index % CHART_COLORS.multiLine.length]}
                              stopOpacity={0.8}
                            />
                            <stop
                              offset="95%"
                              stopColor={CHART_COLORS.multiLine[index % CHART_COLORS.multiLine.length]}
                              stopOpacity={0.2}
                            />
                          </linearGradient>
                        ))}
                      </defs>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        stroke={CHART_COLORS.grid}
                        strokeOpacity={0.5}
                      />
                      <XAxis
                        dataKey="time"
                        stroke={CHART_COLORS.text}
                        tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                        label={{
                          value: "Time (minutes)",
                          position: "insideBottom",
                          offset: -5,
                          fill: CHART_COLORS.text,
                          fontSize: 12,
                        }}
                      />
                      <YAxis
                        stroke={CHART_COLORS.text}
                        tick={{ fill: CHART_COLORS.text, fontSize: 11 }}
                        label={{
                          value: "Power (kW)",
                          angle: -90,
                          position: "insideLeft",
                          fill: CHART_COLORS.text,
                          fontSize: 12,
                        }}
                      />
                      <Tooltip
                        contentStyle={{
                          backgroundColor: "var(--surface-deep)",
                          border: "1px solid var(--rim-hair)",
                          borderRadius: "8px",
                          color: "var(--ink-bright)",
                        }}
                        labelStyle={{ color: "var(--ink-bright)", fontWeight: "bold" }}
                        formatter={(value, name) => {
                          const numValue = typeof value === "number" ? value : 0;
                          const strName = String(name);
                          const match = strName.match(/load(\d+)/);
                          if (match) {
                            const loadIndex = parseInt(match[1]);
                            const loadName = loads[loadIndex]?.description || `Load ${loadIndex + 1}`;
                            return [`${numValue.toFixed(2)} kW`, loadName];
                          }
                          return [`${numValue.toFixed(2)} kW`, strName];
                        }}
                        labelFormatter={(label) => `Time: ${label} min`}
                      />
                      <Legend
                        wrapperStyle={{ paddingTop: "10px" }}
                        formatter={(value: string) => {
                          const match = value.match(/load(\d+)/);
                          if (match) {
                            const loadIndex = parseInt(match[1]);
                            return loads[loadIndex]?.description || `Load ${loadIndex + 1}`;
                          }
                          return value;
                        }}
                      />
                      {loads.map((_, index) => (
                        <Area
                          key={index}
                          type="stepAfter"
                          dataKey={`load${index}`}
                          name={`load${index}`}
                          stackId="1"
                          stroke={CHART_COLORS.multiLine[index % CHART_COLORS.multiLine.length]}
                          fill={`url(#cosmicColorLoad${index})`}
                          strokeWidth={2}
                        />
                      ))}
                      {/* EBATT-437 — `worstCasePeriod` is S*, a COUNT of periods
                          (ADR-015 :713). The governing section spans periods
                          1..S*, so it starts at periods[0], NOT at
                          periods[S*-1] — which highlighted a single period and
                          called it the answer. */}
                      {ieee485Result &&
                        ieee485Result.worstCasePeriod > 0 &&
                        ieee485Result.periods[0] &&
                        ieee485Result.periods[ieee485Result.worstCasePeriod - 1] && (
                          <ReferenceArea
                            x1={ieee485Result.periods[0].startTime}
                            x2={ieee485Result.periods[ieee485Result.worstCasePeriod - 1].endTime}
                            stroke={CHART_COLORS.fault}
                            strokeOpacity={0.8}
                            fill={CHART_COLORS.fault}
                            fillOpacity={0.15}
                            label={{
                              value: "Governing section",
                              position: "top",
                              fill: CHART_COLORS.fault,
                              fontSize: 11,
                            }}
                          />
                        )}
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
              <div className="mt-3 flex items-center justify-between font-mono text-xs text-ink-3">
                <span>Total Duration: {loads.length > 0 ? Math.max(...loads.map((l) => l.endTime)) : 0} min</span>
                <span>Peak Power: {chartData.length > 0 ? Math.max(...chartData.map((d) => (d as { total?: number }).total ?? 0)).toFixed(1) : "0.0"} kW</span>
                <span>{loads.length} load{loads.length > 1 ? "s" : ""} configured</span>
              </div>
            </Plate>
          </div>
        )}
      </div>

      {/* ── Calculate Button ── */}
      <div className="px-6 pt-6 pb-2">
        <Button
          variant="primary"
          onClick={calculateCapacity}
          disabled={loads.length === 0}
          loading={isCalculating}
          className="w-full"
        >
          {isCalculating ? "Calculating..." : "Calculate Battery Capacity"}
        </Button>
        {/* Phase S — autoSave banner inline below Calculate button (parallel to Legacy 1670-1681) */}
        {autoSave.banner && (
          <div
            role="status"
            aria-live="polite"
            className={`mt-2 text-xs px-2 py-1 rounded ${
              autoSave.banner.kind === "error"
                ? "bg-fault/10 text-fault"
                : "bg-ok/10 text-ok"
            }`}
          >
            {autoSave.banner.text}
          </div>
        )}
      </div>

      {/* Phase T — BatterySelectionResults in Calculate Capacity section (parallel to Legacy 1364) */}
      <div className="px-6">
        {/* EBATT-411 Sprint 2 (P04) — the selection engine's only entry point on
            Cosmic. Both gate conditions are load-bearing, not stylistic:
            handleFindBestBattery early-returns on !ieee485Result
            (useIEEE485CalculatorState.ts:486), and POST /api/v1/batteries/select
            401s when anonymous (route.ts:34-40). Label is byte-identical to
            Legacy :1387 for P06's parity guard. */}
        {ieee485Result &&
          authentication.isAuthenticated &&
          !selectionResult &&
          !selectionLoading &&
          !selectionError && (
            <Button
              variant="secondary"
              onClick={handleFindBestBattery}
              disabled={selectionLoading}
              className="w-full gap-2 mb-3"
            >
              <Search size={16} />
              Find Best Battery for This Requirement
            </Button>
          )}
        <BatterySelectionResults
          result={selectionResult}
          loading={selectionLoading}
          error={selectionError}
          onSelectBattery={handleCatalogBatterySelected}
          onRetry={handleFindBestBattery}
        />
      </div>

      {/* ── Warnings ── */}
      {warnings.length > 0 && (
        <div className="px-6 py-3">
          <div className="p-4 bg-warn/10 border border-warn/30 rounded flex items-start gap-3">
            <AlertTriangle className="text-warn shrink-0 mt-0.5" size={18} />
            <div className="text-sm text-ink-2 space-y-1">
              {warnings.map((warning, index) =>
                warning.includes("Authentication required") ? (
                  <div key={index} className="space-y-3">
                    <p>Sign in to access the calculation engine.</p>
                    <Link
                      href={`/auth/signup?returnTo=${encodeURIComponent("/tools/ieee-485-battery-sizing")}`}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-rim text-ink-bright font-medium rounded text-sm hover:bg-rim-deep transition-colors"
                    >
                      Create Free Account
                    </Link>
                    <p className="text-xs text-ink-3">
                      Already have an account?{" "}
                      <Link
                        href={`/auth/login?returnTo=${encodeURIComponent("/tools/ieee-485-battery-sizing")}`}
                        className="underline hover:text-ink-2"
                      >
                        Log in
                      </Link>
                    </p>
                  </div>
                ) : (
                  <p key={index}>{warning}</p>
                ),
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── Results Section ── */}
      {calculatedCapacity !== null && (
        <div className="px-6 py-6 border-t border-rim-hair space-y-6">
          {/* Required Battery Capacity (primary result) */}
          <Plate level={2} accent="rim" className="p-5">
            <Kicker color="rim">REQUIRED BATTERY CAPACITY</Kicker>
            <div className="mt-2 flex items-baseline gap-2">
              <Num size="xl" color="rim" weight={600}>
                {calculatedCapacity.toLocaleString()}
              </Num>
              <span className="font-mono text-sm text-ink-2">Ah</span>
            </div>
            <p className="mt-1 text-xs text-ink-3">
              At {systemVoltage}V DC ={" "}
              {((calculatedCapacity * parseFloat(systemVoltage)) / 1000).toFixed(1)} kWh
            </p>
          </Plate>

          {ieee485Result && (
            <IEEE485CellCountSummary
              result={ieee485Result}
              variant="cosmic"
              attributeIeee485={!isNicadResult}
            />
          )}

          {ieee485Result && (
            <IEEE485RatingBasisLine result={ieee485Result} variant="cosmic" />
          )}

          {ieee485Result && isNicadResult && (
            <IEEE485NicdMethodLine result={ieee485Result} variant="cosmic" />
          )}

          {ieee485Result && (
            <IEEE485ChargeCompensationLine result={ieee485Result} variant="cosmic" />
          )}

          {/* EBATT-914 — the LFP-1 summary renders only for a lithium result. */}
          {ieee485Result?.lithiumSizing && (
            <LithiumSizingSummary
              lithiumSizing={ieee485Result.lithiumSizing}
              catalogue={{ marks: lithiumCatalogueFields, fields: lithiumInputs.fields }}
            />
          )}

          {calculationDetails && (
            <>
              <IEEE485ResultTiles
                details={calculationDetails}
                batteryType={batteryType}
                industry={industry}
                temperature={temperature}
                designMargin={designMargin}
                systemVoltage={systemVoltage}
                lithiumSizing={ieee485Result?.lithiumSizing ?? null}
              />

              {/* ── Phase H: IEEE 485-2020 Duty Cycle Worksheet ── */}
              {!isLithiumResult && ieee485Result && ieee485Result.periods.length > 0 && (
                <Plate level={1} className="p-4">
                  <div className="flex items-center gap-2 mb-3">
                    <Kicker color="rim">
                      {isNicadResult ? NICAD_WORKSHEET_KICKER : "IEEE 485-2020 · DUTY CYCLE WORKSHEET"}
                    </Kicker>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="border-b border-rim-hair">
                          <th className="p-2 text-left font-mono text-ink-3">Period</th>
                          <th className="p-2 text-right font-mono text-ink-3">Time (min)</th>
                          <th className="p-2 text-right font-mono text-ink-3">Load (A)</th>
                          <th className="p-2 text-right font-mono text-ink-3">ΔI (A)</th>
                          <th className="p-2 text-right font-mono text-ink-3">t to section end</th>
                          <th className="p-2 text-right font-mono text-ink-3">{KT_HOURS_HEADER}</th>
                          <th className="p-2 text-right font-mono text-ink-3">Section term (Ah)</th>
                          <th className="p-2 text-right font-mono text-ink-3">Cum. in section</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ieee485Result.periods.map((period) => {
                          const isWorst = period.periodNumber === ieee485Result.worstCasePeriod;
                          // EBATT-437 / ADR-015 D2 — selected by POSITION, never
                          // by `value === 0`: a zero-valued term inside the
                          // section is a real result and must print as `0.00`.
                          const inSection = period.periodNumber <= ieee485Result.worstCasePeriod;
                          return (
                            <tr
                              key={period.periodNumber}
                              className={isWorst ? "bg-warn/10 border-l-2 border-warn" : ""}
                            >
                              <td className="p-2 text-ink-2">
                                {period.periodNumber}
                                {isWorst && <span className="ml-1 text-warn">★</span>}
                              </td>
                              <td className="p-2 text-right font-mono text-ink-2">{period.startTime}</td>
                              <td className="p-2 text-right font-mono text-ink-2">{period.loadAtEnd.toFixed(1)}</td>
                              <td className={`p-2 text-right font-mono ${period.loadChange > 0 ? "text-ok" : period.loadChange < 0 ? "text-fault" : "text-ink-3"}`}>
                                {period.loadChange > 0 ? "+" : ""}{period.loadChange.toFixed(1)}
                              </td>
                              <td className="p-2 text-right font-mono text-ink-2">{inSection ? period.timeToEnd : IEEE485_OUT_OF_SECTION_CELL}</td>
                              <td className="p-2 text-right font-mono text-rim">{inSection ? formatKtHours(period.Kt, period.timeToEnd) : IEEE485_OUT_OF_SECTION_CELL}</td>
                              {/* Signed. NEVER Math.abs, and never the `+`-prefixed formatter the ΔI column above uses — ADR-015 rules sign suppression here a parity defect. */}
                              <td className="p-2 text-right font-mono text-ink-2">{inSection ? period.cellSizeContribution.toFixed(2) : IEEE485_OUT_OF_SECTION_CELL}</td>
                              <td className="p-2 text-right font-mono font-semibold text-ink-bright">{inSection ? period.cumulativeCellSize.toFixed(2) : IEEE485_OUT_OF_SECTION_CELL}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot className="border-t border-rim-hair">
                        <tr>
                          <td colSpan={6} className="p-2 text-right font-mono text-ink-3">Maximum (Uncorrected):</td>
                          <td colSpan={2} className="p-2 text-right font-mono font-bold text-rim">
                            {ieee485Result.uncorrectedCellSize.toFixed(2)} Ah
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  <p className="mt-3 text-xs text-ink-3">
                    <span className="text-warn">★</span> Last period of the governing section S ={" "}
                    {ieee485Result.worstCasePeriod}{" "}
                    {isNicadResult
                      ? NICAD_WORKSHEET_NOTE
                      : "(IEEE 485-2020 §6.4.2: the battery is sized on the largest section total, not on the whole cycle)."}{" "}
                    Periods after it fall outside that section and show {IEEE485_OUT_OF_SECTION_CELL}.
                  </p>
                </Plate>
              )}

              {/* ── Phase I: IEEE 485-2020 Compliance Notes ── */}
              {!isLithiumResult && ieee485Result && ieee485Result.complianceNotes.length > 0 && (
                <Plate level={1} className="p-4" accent="rim">
                  <Kicker color="rim">
                    {isNicadResult ? NICAD_COMPLIANCE_KICKER : "IEEE 485-2020 · COMPLIANCE NOTES"}
                  </Kicker>
                  <ul className="mt-3 text-sm text-ink-2 space-y-1">
                    {ieee485Result.complianceNotes.map((note, i) => {
                      // EBATT-993 amendment 5b: display-only filter — the table
                      // note below repeats the same basis. Never change the note.
                      if (isNicadResult && i === 0 && note === GENERIC_ESTIMATE_LABEL) return null;
                      return (
                        <li key={i} className="flex gap-2">
                          <span className="text-ok shrink-0">•</span>
                          <span>{note}</span>
                        </li>
                      );
                    })}
                  </ul>
                </Plate>
              )}

              {/* ── EBATT-456 (P24): sizing provenance — WHICH SOURCE produced the
                   capacity rating factor that sized this battery. Gated on the field
                   alone, NOT on complianceNotes.length, so an empty note channel can
                   never silently drop a provenance claim (plan §2 F2). Renders nothing
                   when the field is absent — the pre-EBATT-456 appearance exactly. ── */}
              {ieee485Result?.sizingProvenance && (
                <Plate level={1} className="p-4" accent="rim">
                  <Kicker color="rim">{SIZING_PROVENANCE_HEADING}</Kicker>
                  <p className="mt-3 text-sm text-ink-2">
                    {isNicadResult
                      ? NICAD_PROVENANCE_COPY
                      : SIZING_PROVENANCE_COPY[ieee485Result.sizingProvenance]}
                  </p>
                </Plate>
              )}
            </>
          )}

          {/* Phase V + W — Expert Review + Reset footer (parallel to Legacy 1684-1701) */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-rim-hair">
            <Button
              variant="ghost"
              onClick={() => { window.location.reload(); }}
            >
              Reset Calculator
            </Button>
            {ieee485Result && (
              <Button
                variant="ghost"
                onClick={() => { void openAskExpert(); }}
              >
                Get Expert Review
              </Button>
            )}
          </div>
        </div>
      )}

      {/* Phase W — NextStepCard below result block (parallel to Legacy 1717-1736) */}
      {ieee485Result && pcProject ? (() => {
        const next = getNextStepFor(
          pcProject.id,
          Math.max(pcProject.stage, 4),
          true,
          pcProject.h2VentResult != null,
          pcProject.selectedBattery?.batteryId != null,
          pcProject.roomDimensions?.lengthM != null,
          pcProject.h2ZoneResult != null,
        );
        return next ? (
          <div className="px-6 pb-6">
            <NextStepCard
              projectId={pcProject.id}
              fromStage={4}
              recommendedNext={next.recommendedNext}
              alsoOption={next.alsoOption}
            />
          </div>
        ) : null;
      })() : null}
    </CalculatorShell>

    {/* Battery Picker Modal (EBATT-022 Sprint 4) — parallel to Legacy 1884-1889 */}
    <BatteryPickerModal
      isOpen={showBatteryPicker}
      onClose={() => setShowBatteryPicker(false)}
      onSelect={handleBatterySelected}
      preFilterCalculatorType={batteryType}
    />
    {/* Phase V — AskAnExpertModal (parallel to Legacy 1703-1712) */}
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
    {/* Phase V — LeadCaptureForm placeholder (showLeadCapture=false constant; parallel to Legacy 1838-1844) */}
    <LeadCaptureForm
      isOpen={showLeadCapture}
      onClose={handleLeadCaptureClose}
      onSuccess={handleLeadCaptureSuccess}
      calculatorType="ieee-485"
      projectName={undefined}
    />
    {/* Sprint 2 — FR-pdf-1: TierSelectionModal (parallel to Legacy 1847-1870) */}
    <TierSelectionModal
      isOpen={showTierSelection}
      onClose={closeTierSelection}
      isAuthenticated={authentication.isAuthenticated}
      user={authentication.user}
      creditBalance={credits.balance}
      creditLoading={credits.loading}
      creditError={credits.error}
      calculatorType="IEEE 485 Battery Sizing"
      fileName={pdfFileName}
      availableTiers={availableTiers}
      selectedTier={selectedTier}
      onTierSelect={selectTier}
      onConfirmDownload={confirmDownload}
      onAuthenticationRequired={handleAuthenticationRequired}
      isGenerating={isGenerating}
      error={pdfError}
      pdfPreviewElement={
        calculationDetails ? (
          <div className="text-center text-gray-500">
            <div className="mb-2"><strong>IEEE 485 Battery Sizing Report</strong></div>
            <div className="text-sm">Capacity: {calculatedCapacity?.toLocaleString()} Ah</div>
            {ieee485Result && (
              <div className="text-xs text-gray-400 mt-1">
                {ieee485Result.periods.length} duty cycle periods analyzed
              </div>
            )}
          </div>
        ) : undefined
      }
    />
    </>
  );
}

export default CosmicIEEE485SizingCalculator;
