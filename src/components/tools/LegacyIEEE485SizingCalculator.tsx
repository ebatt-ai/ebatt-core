"use client";

import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { useIEEE485CalculatorState } from "@/hooks/useIEEE485CalculatorState";
import { useWorkflowState } from "@/hooks/useWorkflowState";
import { mapWorkflowToIEEE485Inputs } from "@/lib/project-workflow/calculator-bridge";
import { useProjectContext } from "@/hooks/useProjectContext";
import {
  hydrateIEEE485FromProject,
  buildIEEE485Patch,
} from "@/lib/project-context/calculator-hydrate";
import { wattsToAmps } from "@/lib/calculations/shared/load-power-conversion";
import {
  SIZING_PROVENANCE_COPY,
  SIZING_PROVENANCE_HEADING,
} from "@/lib/calculations/shared/sizing-provenance";
import { CHECKED_NOT_SIZED_NOTE, REFERENCE_ONLY_NOTE } from "@/lib/calculations/shared/reference-only-parameters";
import { reportFileStamp } from "@/lib/reports/report-date";
// EBATT-441 Sprint 5 / ADR-019. Read, never restated — same tables the Cosmic
// variant reads, so the two helper texts cannot disagree (spec §2.5).
import {
  DEFAULT_EODV_VPC,
  CONSTRUCTION_VOLTAGES,
} from "@/lib/calculations/shared/voltage-tables";
import { WorkflowProgressBar } from "@/components/workflow/WorkflowProgressBar";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  Battery,
  FileDown,
  ChevronDown,
  ChevronUp,
  Settings,
  Zap,
  Plus,
  Trash2,
  Info,
  AlertTriangle,
  CheckCircle2,
  BarChart3,
  Loader2,
  Search,
} from "lucide-react";
import { LeadCaptureForm } from "./LeadCaptureForm";
import { IEEE485CellCountSummary } from "./IEEE485CellCountSummary";
import { IEEE485RatingBasisLine } from "./IEEE485RatingBasisLine";
import { IEEE485NicdMethodLine } from "./IEEE485NicdMethodLine";
import { IEEE485ChargeCompensationLine } from "./IEEE485ChargeCompensationLine";
import {
  NICAD_COMPLIANCE_HEADING,
  NICAD_PROVENANCE_COPY,
  NICAD_WORKSHEET_HEADING,
  NICAD_WORKSHEET_NOTE,
  nicadResultCarriesMethod,
} from "@/lib/calculations/shared/nicad-surfaces";
import { GENERIC_ESTIMATE_LABEL } from "@/lib/calculations/shared/ieee485-chemistry-scope";
import {
  TEMPERATURE_INPUT_HINT,
  TEMPERATURE_INPUT_LABEL,
} from "@/lib/calculations/shared/temperature-basis-copy";
import { TierSelectionModal } from "./TierSelectionModal";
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
import AskAnExpertModal from "@/components/expert/AskAnExpertModal";
import { SLDSaveButton } from "./SLDSaveButton";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
import BatteryPickerModal from "@/components/batteries/BatteryPickerModal";
import BatterySelectionResults from "@/components/batteries/BatterySelectionResults";
import DischargeRateTable from "@/components/batteries/DischargeRateTable";
import {
  IEEE485Result,
  AccordionProps,
  SelectInputProps,
  NumberInputProps,
  ResultCardProps,
} from "../../../generated/types";
import {
  BATTERY_TYPES_IEEE485 as BATTERY_TYPES,
  BATTERY_SPECS_DISPLAY as BATTERY_SPECS,
  INDUSTRY_FACTORS_DISPLAY as INDUSTRY_FACTORS,
  STANDARD_VOLTAGES,
  LOAD_COLORS,
  IEEE485_KT_CLAUSE,
  IEEE485_OUT_OF_SECTION_CELL,
  marginFactorToPercent,
} from "@/lib/calculations/shared/constants-public";
import { KT_HOURS_HEADER, formatKtHours } from "@/lib/calculations/shared/kt-hours";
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

// Note: IEEE485PDFReport dynamic import removed — PDF generation
// now goes through server-side API / Stripe flow (UI-FIX-PAYMENT-BYPASS)

// Dynamic import of pdf function and BatteryReport document for lead capture
const getPDFGenerator = () =>
  Promise.all([
    import("@react-pdf/renderer").then((mod) => mod.pdf),
    import("./IEEE485PDFReport").then((mod) => mod.BatteryReport),
  ]);

// Calculation record download (EBATT-043 Sprint 3; genre renamed by EBATT-424
// Sprint 2 — the component's FILE name is unchanged, only what it produces)
const IEEE485ComplianceCertDownload = dynamic(
  () => import("./IEEE485ComplianceCertDownload"),
  { ssr: false },
);

// Single-line diagram download (EBATT-045 Sprint 2)
const SingleLineDiagramDownload = dynamic(
  () => import("./SingleLineDiagramDownload"),
  { ssr: false },
);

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
      className={`transition-all duration-300 ease-in-out overflow-hidden ${expanded ? "max-h-[3000px] opacity-100" : "max-h-0 opacity-0"}`}
    >
      <div className="p-5 pt-0 border-t border-slate-700/50">{children}</div>
    </div>
  </div>
);

// ============== INPUT COMPONENTS ==============

const SelectInput = ({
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
export function LegacyIEEE485SizingCalculator() {
  // ── Hook extraction (EBATT-COSMIC-006 Sprint 0.5) ─────────────────────────
  const {
    batteryType, setBatteryType,
    industry, setIndustry,
    systemVoltage, setSystemVoltage,
    temperature, setTemperature,
    designMargin, setDesignMargin,
    // EBATT-441 Sprint 5 / ADR-019 (a)(b)(c). Legacy's local NumberInput takes a
    // string value and a string setter, so these bind directly with no parse.
    endOfDischargeVoltage, setEndOfDischargeVoltage,
    equalizeVoltage, setEqualizeVoltage,
    minOperatingVoltage, setMinOperatingVoltage,
    maxChargeVoltage, setMaxChargeVoltage,
    selectedBattery,
    selectedBatteryDischargeRates,
    showBatteryPicker, setShowBatteryPicker,
    showDischargeRates, setShowDischargeRates,
    selectionResult, selectionLoading, selectionError,
    loads, setLoads,
    calculatedCapacity,
    calculationDetails,
    warnings,
    ieee485Result,
    isCalculating,
    expandedSections,
    chartDataUrl,
    isClient,
    isChartMounted,
    isAuthenticatedRef,
    designMarginError,
    availableVoltages,
    chartData,
    toggleSection,
    handleBatterySelected,
    handleCatalogBatterySelected,
    handleClearBattery,
    handleFindBestBattery,
    addLoad, removeLoad, updateLoad,
    handleVoltageChange,
    calculateCapacity,
  } = useIEEE485CalculatorState();

  // ── EBATT-441 Sprint 5 — ADR-019 helper text, DERIVED from the tables ───────
  // Identical derivation to CosmicIEEE485SizingCalculator's: the hook types
  // `batteryType` as `string`, so the READ is widened, never the table.
  const eodvDefault =
    (DEFAULT_EODV_VPC as Record<string, number | undefined>)[batteryType] ??
    DEFAULT_EODV_VPC.vrla;
  const equalizeOptions = CONSTRUCTION_VOLTAGES.filter((c) =>
    (c.appliesTo as readonly string[]).includes(batteryType),
  )
    // ADR-019 (b.3): `note` carries the band, the rate class and the duration limit
    // ("max 12 h", and VR AGM's "below 2.29 equalization does not occur at all").
    // It MUST be rendered: nicad's 1.6 is a point-pick inside a 1.50-1.65 band, and
    // without the note it reads as an adjudicated constant. Read, never restated.
    .map((c) => `${c.construction} ${c.equalizeVpc ?? "none required"}${c.note ? ` (${c.note})` : ""}`)
    .join("; ");

  // EBATT-993: gate the NiCd surfaces on the engine's method note, never on the
  // chemistry string alone. Legacy has no lithium result path.
  const isNicadResult =
    batteryType.trim().toLowerCase() === "nicad" &&
    nicadResultCarriesMethod(ieee485Result);

  // ── UI-only state (stays in consumer per EBATT-COSMIC-006 Sprint 0.5) ────
  // EBATT-225 Sprint 4 follow-up (#159) — Ask an expert flow on calculator CTA
  const [isAskExpertOpen, setIsAskExpertOpen] = useState(false);
  const [askExpertProjectId, setAskExpertProjectId] = useState<string | null>(
    null,
  );
  // EBATT-284: live credit balance fetched at expert-modal open (#357 follow-up).
  // null = unknown → AskAnExpertModal fails open (server 402 is authoritative).
  const [liveCredits, setLiveCredits] = useState<number | null>(null);

  const [workflowPrePopulated, setWorkflowPrePopulated] = useState(false);
  const [pcHydrated, setPcHydrated] = useState(false);

  // ── Refs ───────────────────────────────────────────────────────────────────
  const wfPopulatedRef = useRef(false);
  const wfReportedRef = useRef(false);
  const stageAdvancedForResultRef = useRef<IEEE485Result | null>(null);
  const pcPatchedResultRef = useRef<IEEE485Result | null>(null);
  const chartRef = useRef<HTMLDivElement>(null);

  // ── Lifecycle hooks ───────────────────────────────────────────────────────
  // Workflow state integration (EBATT-051 Sprint 2)
  const { state: wfState, reportResult } = useWorkflowState('sizing');

  // ProjectContext integration (EBATT-203 Sprint 1)
  let pcCtx: ReturnType<typeof useProjectContext> | null = null;
  try { pcCtx = useProjectContext(); } catch { /* calculator works without provider */ }
  const pcProject = pcCtx?.project ?? null;
  const pcPatch = pcCtx?.patchContext ?? null;
  const pcAdvanceStage = pcCtx?.advanceStage ?? null;

  // ── Pre-populate form fields from workflow state ───────────────────────────
  useEffect(() => {
    if (!wfState || wfPopulatedRef.current) return;
    if (wfState.stepStatus !== 'ready' && wfState.stepStatus !== 'running' && wfState.stepStatus !== 'complete') return;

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
      // EBATT-249 Sprint 2: compile-only — Legacy does not consume
      // hydrated.loads (loads pre-fill ships in the Cosmic calculator only).
      loads: [],
    };
    const hydrated = hydrateIEEE485FromProject(pcProject, defaults);

    setBatteryType(hydrated.batteryType);
    setIndustry(hydrated.industry);
    setSystemVoltage(hydrated.systemVoltage);
    setTemperature(hydrated.temperature);
    setDesignMargin(hydrated.designMargin);
    setPcHydrated(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: hydrate once from pcProject; re-running on form edits would overwrite user input
  }, [pcProject, pcHydrated, workflowPrePopulated]);

  // ── Workflow result reporting (EBATT-COSMIC-006 Sprint 0.5 — extracted from calculateCapacity) ─
  // Previously called inline inside calculateCapacity; now driven by ieee485Result change.
  useEffect(() => {
    if (!ieee485Result || !wfState || wfReportedRef.current) return;
    wfReportedRef.current = true;
    reportResult({
      result: ieee485Result as unknown as Record<string, unknown>,
      resultSummary: `${ieee485Result.requiredCellCapacity}Ah at ${parseFloat(systemVoltage) || 48}V`,
    });
  }, [ieee485Result, wfState, reportResult, systemVoltage]);

  // ── ProjectContext write-back (EBATT-COSMIC-006 Sprint 0.5 — extracted from calculateCapacity) ─
  // Previously called inline inside calculateCapacity; now driven by ieee485Result change.
  useEffect(() => {
    if (!ieee485Result || ieee485Result === pcPatchedResultRef.current) return;
    if (!pcProject || !pcPatch) return;
    pcPatchedResultRef.current = ieee485Result;
    void pcPatch(buildIEEE485Patch({
      batteryType,
      industry,
      systemVoltage,
      ieee485Result,
      currentStage: pcProject.stage,
      currentApplication: pcProject.application,
    }));
    // intentional: only fire once per distinct result object (ref-guarded above)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: capture form state at result time only; dep array intentionally restricted to ieee485Result
  }, [ieee485Result]);

  // ── EBATT-223 Sprint 2: when a calculation result is produced, advance the ─
  // project stage to 4 (idempotent — advanceStage no-ops when already ≥4).
  // Ref-guarded so the call fires at most once per distinct result object.
  useEffect(() => {
    if (!ieee485Result || !pcProject || !pcAdvanceStage) return;
    if (stageAdvancedForResultRef.current === ieee485Result) return;
    stageAdvancedForResultRef.current = ieee485Result;
    void pcAdvanceStage(4);
  }, [ieee485Result, pcProject, pcAdvanceStage]);

  // PDF filename for downloads
  const pdfFileName = useMemo(
    () =>
      `battery-sizing-report-${calculatedCapacity || 0}Ah-${systemVoltage}V-${reportFileStamp()}.pdf`,
    [calculatedCapacity, systemVoltage],
  );

  // PDF props for lead capture
  // IMPORTANT: Uses ieee485Result as the single source of truth for capacity
  const pdfProps = useMemo(
    () => ({
      batterySpecs: {
        // Use IEEE 485 result capacity as the authoritative value
        capacity:
          ieee485Result?.requiredCellCapacity || calculatedCapacity || 0,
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
        // Use IEEE 485 result as authoritative final capacity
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
      // Pass IEEE 485-2020 compliant result for worksheet and compliance notes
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

  // Auto-save wiring (EBATT-214 Sprint 5) — null-safe outside
  // ProjectContextProvider. Drives DRAFT/Pro save + banner state.
  const autoSave = useCalculatorAutoSave({ docType: "IEEE485" });

  // Generate PDF blob for lead capture
  const generatePDFBlob = useCallback(
    async (
      tier: "draft" | "submission" = "submission",
    ): Promise<Blob | null> => {
      try {
        const [pdfFn, BatteryReportComponent] = await getPDFGenerator();
        const { createElement } = await import("react");
        // Cast to any since the component returns a Document

        // EBATT-214 Sprint 5 — thread doc-register metadata into the PDF
        // props so the per-page footer + watermark render correctly.
        // DRAFT: use prior-saved letter if this is a re-download; defaults
        //        fall through to the PDF template (—/(unsaved)) otherwise.
        // Pro:   predict next letter from the prior draft's letter.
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

        // Fire save in parallel with the local download that
        // useAuthenticatedPDFDownload triggers after we return. We don't
        // await: (a) local download must not be blocked by save latency;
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
      industry,
      systemVoltage,
      temperature,
      designMargin,
      loads,
    };
    return JSON.stringify(inputs);
  }, [batteryType, industry, systemVoltage, temperature, designMargin, loads]);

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

  // Keep auth ref in sync for registration gate (avoids block-scoped variable order issue)
  isAuthenticatedRef.current = authentication.isAuthenticated;

  // Legacy support for existing modal variables
  const showLeadCapture = false;
  const showPaymentFlow = initiateDownload;
  const handleLeadCaptureClose = () => {};
  const handleLeadCaptureSuccess = () => {};

  // EBATT-225 Sprint 4 follow-up (#159) — pre-filled question for the expert modal.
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

  // Request Quote bridge (EBATT-040 Sprint 10)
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

  return (
    <div className="relative py-8 w-full print:max-w-none">
      {/* Workflow progress bar (EBATT-051 Sprint 6) */}
      {wfState?.workflowId && (
        <div className="mb-4 -mx-4 print:hidden">
          <WorkflowProgressBar workflowId={wfState.workflowId} />
        </div>
      )}

      {/* Header */}
      <div className="mb-6 print:mb-4">
        <div className="flex items-center gap-3 mb-2">
          <div
            className="p-3 rounded-xl print:hidden"
            style={{
              background: "linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)",
            }}
          >
            <Battery size={24} className="text-white" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white print:text-black">
              Standby Battery Sizing Calculator
            </h1>
            <p className="text-sm text-slate-400 print:text-gray-600">
              Size a standby battery: lead-acid per IEEE Std 485-2020, NiCd per
              IEEE Std 1115-2025, lithium (LFP) by eBatt&apos;s standby method.
            </p>
          </div>
        </div>
      </div>

      {/* Workflow pre-population banner (EBATT-051 Sprint 2) */}
      {workflowPrePopulated && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3">
          <p className="text-sm text-amber-200">
            Pre-loaded from AI workflow — verify and adjust before calculating
          </p>
        </div>
      )}

      {/* Battery Configuration Accordion */}
      <Accordion
        title="Battery Configuration"
        icon={Settings}
        expanded={expandedSections.has("config")}
        onToggle={() => toggleSection("config")}
      >
        {/* Battery Type Tiles */}
        <div className="mb-6">
          <label className="block text-sm font-medium text-slate-300 mb-3">
            Battery Type
          </label>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {BATTERY_TYPES.map((type) => (
              <button
                key={type.id}
                onClick={() => setBatteryType(type.id)}
                className={`p-4 rounded-xl border-2 transition-all text-left ${
                  batteryType === type.id
                    ? `${type.selectedBg} ${type.borderColor} border-2`
                    : "border-slate-600/50 hover:border-slate-500 bg-slate-800/50"
                }`}
              >
                <div className="text-2xl mb-2">{type.icon}</div>
                <div className="font-semibold text-white text-sm">
                  {type.name}
                </div>
                <div className="text-xs text-slate-400">{type.description}</div>
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-400 italic">
            Max DOD: {(BATTERY_SPECS[batteryType].maxDOD * 100).toFixed(0)}%.{" "}
            {CHECKED_NOT_SIZED_NOTE} | Aging Factor:{" "}
            {BATTERY_SPECS[batteryType].agingFactor} | Peukert N:{" "}
            {BATTERY_SPECS[batteryType].peukertN}. {REFERENCE_ONLY_NOTE}
          </p>
        </div>

        {/* Battery Model Selection (EBATT-022 Sprint 4) */}
        <div className="mb-6">
          {selectedBattery ? (
            <div className="p-4 rounded-xl bg-cyan-900/20 border border-cyan-700/40">
              <div className="flex items-start justify-between mb-2">
                <div>
                  <p className="text-sm font-semibold text-cyan-300">
                    Selected Battery
                  </p>
                  <p className="text-lg font-bold text-white mt-0.5">
                    {selectedBattery.model_name}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => setShowBatteryPicker(true)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 border border-slate-600 rounded-lg hover:bg-slate-700 transition-colors"
                  >
                    Change
                  </button>
                  <button
                    onClick={handleClearBattery}
                    className="px-3 py-1.5 text-xs font-medium text-red-400 bg-slate-800 border border-slate-600 rounded-lg hover:bg-red-900/30 hover:border-red-700/50 transition-colors"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1 text-xs text-slate-300 mt-3">
                <span className="text-slate-500">Chemistry</span>
                <span>{selectedBattery.chemistry}</span>
                <span className="text-slate-500">Cell Voltage</span>
                <span>{selectedBattery.nominal_voltage}V</span>
                <span className="text-slate-500">Capacity</span>
                <span>{selectedBattery.nominal_capacity_ah} Ah</span>
                <span className="text-slate-500">Manufacturer</span>
                <span>{selectedBattery.manufacturer}</span>
                {selectedBattery.weight_kg !== null && (
                  <>
                    <span className="text-slate-500">Weight</span>
                    <span>{selectedBattery.weight_kg} kg</span>
                  </>
                )}
                {selectedBattery.design_life_years !== null && (
                  <>
                    <span className="text-slate-500">Design Life</span>
                    <span>{selectedBattery.design_life_years} years</span>
                  </>
                )}
                <span className="text-slate-500">Dimensions</span>
                <span>
                  {selectedBattery.dimensions.length_mm}&times;{selectedBattery.dimensions.width_mm}&times;{selectedBattery.dimensions.height_mm} mm
                </span>
              </div>
              {selectedBatteryDischargeRates && Object.keys(selectedBatteryDischargeRates).length > 0 && (
                <div className="mt-3">
                  <button
                    onClick={() => setShowDischargeRates((v) => !v)}
                    className="text-xs text-cyan-400 hover:text-cyan-300 transition-colors flex items-center gap-1"
                  >
                    {showDischargeRates ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    {showDischargeRates ? "Hide" : "Show"} Discharge Rates
                  </button>
                  {showDischargeRates && (
                    <div className="mt-2">
                      <DischargeRateTable dischargeRates={selectedBatteryDischargeRates} />
                      <p className="mt-2 text-xs text-slate-500 italic">
                        Reference only — the discharge figures recorded for this battery.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <button
                onClick={() => setShowBatteryPicker(true)}
                className="px-4 py-2.5 text-sm font-medium text-slate-300 bg-slate-800/50 border border-slate-600/50 rounded-xl hover:border-cyan-500/50 hover:text-cyan-300 transition-all"
              >
                Select Battery Model
              </button>
              <p className="mt-1.5 text-xs text-slate-500 italic">
                Optional — select a specific battery for reference
              </p>
            </div>
          )}
        </div>

        {/* Industry & System Configuration */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <SelectInput
            label="Industry Type"
            value={industry}
            onChange={(val) => {
              setIndustry(val);
              // Reset voltage if not available in new industry
              const newVoltages = STANDARD_VOLTAGES[val];
              if (!newVoltages.includes(parseFloat(systemVoltage))) {
                handleVoltageChange(String(newVoltages[0]));
              }
            }}
            options={Object.entries(INDUSTRY_FACTORS).map(([key, value]) => ({
              value: key,
              label: value.description,
            }))}
            note={`Design margin: ${((INDUSTRY_FACTORS[industry].additionalMargin - 1) * 100).toFixed(0)}% — a recommendation for this sector. ${REFERENCE_ONLY_NOTE}`}
          />

          <SelectInput
            label="System Voltage"
            value={systemVoltage}
            onChange={handleVoltageChange}
            options={availableVoltages.map((v) => ({
              value: String(v),
              label: `${v}V DC`,
            }))}
          />

          <NumberInput
            label={TEMPERATURE_INPUT_LABEL}
            value={temperature}
            onChange={setTemperature}
            unit="°C"
            note={`${TEMPERATURE_INPUT_HINT} Recommended: ${INDUSTRY_FACTORS[industry].tempRange.min}°C to ${INDUSTRY_FACTORS[industry].tempRange.max}°C`}
          />

          <NumberInput
            label="Design Margin (IEEE 485)"
            value={String(marginFactorToPercent(parseFloat(designMargin)))}
            onChange={(val) => {
              const p = parseFloat(val);
              setDesignMargin(Number.isFinite(p) ? String(1 + p / 100) : "1.15");
            }}
            unit="%"
            min={10}
            step={5}
            note="IEEE 485 recommends a 10-15% design margin"
          />
          {designMarginError && (
            <div
              role="alert"
              className="-mt-2 mb-4 p-3 bg-amber-500/10 border border-amber-500/30 rounded-lg flex items-start gap-2"
            >
              <AlertTriangle
                className="text-amber-400 flex-shrink-0 mt-0.5"
                size={16}
              />
              <p className="text-xs text-amber-200">{designMarginError}</p>
            </div>
          )}

          {/* EBATT-441 Sprint 5 / ADR-019 (a)(b)(c). Labels are byte-identical
              to the Cosmic variant's: the Cosmic↔Legacy parity guard keys
              control identity on the normalised accessible name
              (ieee485-parity-manifest.ts:33-35), so a divergent label here would
              report a Legacy input Cosmic does not cover. Units live in `unit`,
              which is outside the label. Every control carries a non-empty
              `label` so `pre.legacy.unnamed` stays at 0. */}
          <NumberInput
            label="End-of-Discharge Voltage"
            value={endOfDischargeVoltage}
            onChange={setEndOfDischargeVoltage}
            unit="V/cell"
            step={0.01}
            note={`Leave blank to use the ADR-019 (a) default of ${eodvDefault} V/cell.`}
          />

          <NumberInput
            label="Equalizing Voltage"
            value={equalizeVoltage}
            onChange={setEqualizeVoltage}
            unit="V/cell"
            step={0.01}
            note={`Per construction, not chemistry (ADR-019 (b)): ${equalizeOptions}. No default is inferred.`}
          />

          <NumberInput
            label="Minimum Load Operating Voltage"
            value={minOperatingVoltage}
            onChange={setMinOperatingVoltage}
            unit="V"
            step={0.1}
            note="The DC bus lower limit. Supplied, not derived from a percentage of nominal (ADR-019 (c))."
          />

          <NumberInput
            label="Maximum Charge Voltage"
            value={maxChargeVoltage}
            onChange={setMaxChargeVoltage}
            unit="V"
            step={0.1}
            note="The DC bus upper limit. With equalizing voltage, re-bases the cell count per IEEE 485 §6.2.2 rule 1."
          />
        </div>
      </Accordion>

      {/* Load Profile Accordion */}
      <Accordion
        title="Load Profile"
        icon={Zap}
        expanded={expandedSections.has("loads")}
        onToggle={() => toggleSection("loads")}
      >
        {/* Load entries */}
        <div className="space-y-4">
          {loads.map((load, index) => (
            <div
              key={load.id}
              className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50"
            >
              <div className="flex items-center justify-between mb-3">
                <span className="text-sm font-medium text-slate-300">
                  Load {index + 1}
                </span>
                {loads.length > 1 && (
                  <button
                    onClick={() => removeLoad(load.id)}
                    className="p-2 text-red-400 hover:text-red-300 hover:bg-red-400/10 rounded-lg transition-colors"
                  >
                    <Trash2 size={16} />
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Type
                  </label>
                  <select
                    value={load.type}
                    onChange={(e) =>
                      updateLoad(load.id, "type", e.target.value as "dc" | "ac")
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-700/80 border border-slate-600/50 text-white text-sm"
                  >
                    <option value="dc">DC Load</option>
                    <option value="ac">AC Load</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    {load.type === "ac" ? "Apparent Power (kVA)" : "Power (kW)"}
                  </label>
                  <input
                    type="number"
                    value={load.power}
                    onChange={(e) =>
                      updateLoad(
                        load.id,
                        "power",
                        parseFloat(e.target.value) || 0,
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-700/80 border border-slate-600/50 text-white text-sm"
                    min={0}
                    step={0.1}
                  />
                  {load.type === "dc" && (
                    <div className="mt-1.5">
                      <label
                        htmlFor={`load-watts-${load.id}`}
                        className="block text-[11px] text-slate-500 mb-0.5"
                      >
                        or Power (W)
                      </label>
                      <input
                        id={`load-watts-${load.id}`}
                        type="number"
                        value={
                          Number.isFinite(load.power) && load.power !== 0
                            ? Math.round(load.power * 1000)
                            : ""
                        }
                        onChange={(e) => {
                          const watts = parseFloat(e.target.value);
                          if (!Number.isFinite(watts)) {
                            updateLoad(load.id, "power", 0);
                            return;
                          }
                          updateLoad(load.id, "power", watts / 1000);
                        }}
                        className="w-full px-2 py-1 rounded-md bg-slate-800/60 border border-slate-700/50 text-slate-300 text-xs"
                        min={0}
                        step={1}
                        placeholder="e.g. 500"
                        aria-label="Power in watts (DC)"
                      />
                      {(() => {
                        const voltageNum = parseFloat(systemVoltage);
                        if (
                          !Number.isFinite(voltageNum) ||
                          voltageNum <= 0 ||
                          !Number.isFinite(load.power) ||
                          load.power <= 0
                        ) {
                          return null;
                        }
                        const amps = wattsToAmps(load.power * 1000, voltageNum);
                        return (
                          <p className="mt-0.5 text-[10px] text-slate-500">
                            ≈ {amps.toFixed(2)} A @ {voltageNum} V
                          </p>
                        );
                      })()}
                    </div>
                  )}
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    Start (min)
                  </label>
                  <input
                    type="number"
                    value={load.startTime}
                    onChange={(e) =>
                      updateLoad(
                        load.id,
                        "startTime",
                        parseFloat(e.target.value) || 0,
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-700/80 border border-slate-600/50 text-white text-sm"
                    min={0}
                  />
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1">
                    End (min)
                  </label>
                  <input
                    type="number"
                    value={load.endTime}
                    onChange={(e) =>
                      updateLoad(
                        load.id,
                        "endTime",
                        parseFloat(e.target.value) || 0,
                      )
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-700/80 border border-slate-600/50 text-white text-sm"
                    min={load.startTime}
                  />
                </div>
              </div>

              {load.type === "ac" && (
                <div className="grid grid-cols-2 gap-3 mt-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Power Factor
                    </label>
                    <input
                      type="number"
                      value={load.powerFactor}
                      onChange={(e) =>
                        updateLoad(
                          load.id,
                          "powerFactor",
                          parseFloat(e.target.value) || 1,
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-700/80 border border-slate-600/50 text-white text-sm"
                      min={0}
                      max={1}
                      step={0.01}
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Inverter Eff.
                    </label>
                    <input
                      type="number"
                      value={load.inverterEfficiency}
                      onChange={(e) =>
                        updateLoad(
                          load.id,
                          "inverterEfficiency",
                          parseFloat(e.target.value) || 0.92,
                        )
                      }
                      className="w-full px-3 py-2 rounded-lg bg-slate-700/80 border border-slate-600/50 text-white text-sm"
                      min={0}
                      max={1}
                      step={0.01}
                    />
                  </div>
                </div>
              )}

              <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                <span>Duration: {load.duration} min</span>
                <span>Current: {load.current.toFixed(1)} A</span>
                <span>
                  Energy: {((load.power * load.duration) / 60).toFixed(2)} kWh
                </span>
              </div>

              <div className="mt-2">
                <input
                  type="text"
                  value={load.description}
                  onChange={(e) =>
                    updateLoad(load.id, "description", e.target.value)
                  }
                  placeholder="Load description (optional)"
                  className="w-full px-3 py-2 rounded-lg bg-slate-700/50 border border-slate-600/30 text-white text-sm placeholder-slate-500"
                />
              </div>
            </div>
          ))}
        </div>

        <button
          onClick={addLoad}
          className="mt-4 w-full py-3 rounded-xl border-2 border-dashed border-slate-600/50 text-slate-400 hover:border-cyan-400/50 hover:text-cyan-400 transition-all flex items-center justify-center gap-2"
        >
          <Plus size={18} />
          Add Load
        </button>

        {/* Load Profile Chart */}
        {chartData.length > 0 && (
          <div className="mt-6" ref={chartRef}>
            <div className="flex items-center gap-2 mb-3">
              <BarChart3 size={18} className="text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">
                Load Profile Visualization
              </h3>
            </div>
            <div className="relative z-[60] p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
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
                          id={`colorLoad${index}`}
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="1"
                        >
                          <stop
                            offset="5%"
                            stopColor={LOAD_COLORS[index % LOAD_COLORS.length]}
                            stopOpacity={0.8}
                          />
                          <stop
                            offset="95%"
                            stopColor={LOAD_COLORS[index % LOAD_COLORS.length]}
                            stopOpacity={0.2}
                          />
                        </linearGradient>
                      ))}
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="#334155"
                      strokeOpacity={0.5}
                    />
                    <XAxis
                      dataKey="time"
                      stroke="#94a3b8"
                      tick={{ fill: "#94a3b8", fontSize: 11 }}
                      label={{
                        value: "Time (minutes)",
                        position: "insideBottom",
                        offset: -5,
                        fill: "#94a3b8",
                        fontSize: 12,
                      }}
                    />
                    <YAxis
                      stroke="#94a3b8"
                      tick={{ fill: "#94a3b8", fontSize: 11 }}
                      label={{
                        value: "Power (kW)",
                        angle: -90,
                        position: "insideLeft",
                        fill: "#94a3b8",
                        fontSize: 12,
                      }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: "#1e293b",
                        border: "1px solid #475569",
                        borderRadius: "8px",
                        color: "#e2e8f0",
                      }}
                      labelStyle={{ color: "#e2e8f0", fontWeight: "bold" }}
                      formatter={(value, name) => {
                        const numValue = typeof value === "number" ? value : 0;
                        const strName = String(name);
                        // Extract load index from name
                        const match = strName.match(/load(\d+)/);
                        if (match) {
                          const loadIndex = parseInt(match[1]);
                          const loadName =
                            loads[loadIndex]?.description ||
                            `Load ${loadIndex + 1}`;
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
                          return (
                            loads[loadIndex]?.description ||
                            `Load ${loadIndex + 1}`
                          );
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
                        stroke={LOAD_COLORS[index % LOAD_COLORS.length]}
                        fill={`url(#colorLoad${index})`}
                        strokeWidth={2}
                      />
                    ))}
                    {/* EBATT-437 — highlight the GOVERNING SECTION from the IEEE
                        485 §6.4.2 walk. `worstCasePeriod` is S*, a COUNT of
                        periods (ADR-015 :713), so the section spans periods
                        1..S* and starts at periods[0] — not at periods[S*-1],
                        which highlighted one period and called it the answer. */}
                    {ieee485Result &&
                      ieee485Result.worstCasePeriod > 0 &&
                      ieee485Result.periods[0] &&
                      ieee485Result.periods[
                        ieee485Result.worstCasePeriod - 1
                      ] && (
                        <ReferenceArea
                          x1={ieee485Result.periods[0].startTime}
                          x2={
                            ieee485Result.periods[
                              ieee485Result.worstCasePeriod - 1
                            ].endTime
                          }
                          stroke="#f59e0b"
                          strokeOpacity={0.8}
                          fill="#f59e0b"
                          fillOpacity={0.15}
                          label={{
                            value: "Governing section",
                            position: "top",
                            fill: "#f59e0b",
                            fontSize: 11,
                          }}
                        />
                      )}
                  </AreaChart>
                </ResponsiveContainer>
                )}
              </div>
              <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                <span>
                  Total Duration: {Math.max(...loads.map((l) => l.endTime))} min
                </span>
                <span>
                  Peak Power:{" "}
                  {Math.max(...chartData.map((d) => d.total)).toFixed(1)} kW
                </span>
                <span>
                  {loads.length} load{loads.length > 1 ? "s" : ""} configured
                </span>
              </div>
            </div>
          </div>
        )}
      </Accordion>

      {/* Calculate Button */}
      <div className="mb-4 print:hidden">
        <button
          onClick={calculateCapacity}
          disabled={loads.length === 0 || isCalculating}
          className="w-full py-4 rounded-xl font-semibold text-white transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          style={{
            background: "linear-gradient(135deg, #06b6d4 0%, #0891b2 100%)",
          }}
        >
          {isCalculating ? (
            <>
              <Loader2 size={20} className="animate-spin" />
              Calculating...
            </>
          ) : (
            "Calculate Battery Capacity"
          )}
        </button>
      </div>

      {/* Warnings */}
      {warnings.length > 0 && (
        <div className="mb-4 p-4 bg-amber-500/10 border border-amber-500/30 rounded-xl">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="text-amber-400 flex-shrink-0 mt-0.5"
              size={18}
            />
            <div className="text-sm text-amber-200 space-y-1">
              {warnings.map((warning, index) =>
                warning.includes("Authentication required") ? (
                  <div key={index} className="space-y-3">
                    <p>Sign in to access the calculation engine.</p>
                    <Link
                      href={`/auth/signup?returnTo=${encodeURIComponent("/tools/ieee-485-battery-sizing")}`}
                      className="inline-flex items-center gap-2 px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg transition-colors text-sm"
                    >
                      Create Free Account
                    </Link>
                    <p className="text-xs text-amber-300/70">
                      Already have an account?{" "}
                      <Link href={`/auth/login?returnTo=${encodeURIComponent("/tools/ieee-485-battery-sizing")}`} className="underline hover:text-amber-200">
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

      {/* Results Accordion */}
      {calculatedCapacity !== null && (
        <Accordion
          title="Calculation Results"
          icon={Battery}
          expanded={expandedSections.has("results")}
          onToggle={() => toggleSection("results")}
        >
          <div className="space-y-4">
            <ResultCard
              label="Required Battery Capacity"
              value={calculatedCapacity.toLocaleString()}
              unit="Ah"
              highlight
              note={`At ${systemVoltage}V DC = ${((calculatedCapacity * parseFloat(systemVoltage)) / 1000).toFixed(1)} kWh`}
            />

            {ieee485Result && (
              <IEEE485CellCountSummary
                result={ieee485Result}
                variant="legacy"
                attributeIeee485={!isNicadResult}
              />
            )}

            {ieee485Result && (
              <IEEE485RatingBasisLine result={ieee485Result} variant="legacy" />
            )}

            {ieee485Result && isNicadResult && (
              <IEEE485NicdMethodLine result={ieee485Result} variant="legacy" />
            )}

            {ieee485Result && (
              <IEEE485ChargeCompensationLine result={ieee485Result} variant="legacy" />
            )}

            {/* Find Best Battery — selection engine integration (EBATT-006A Sprint 2) */}
            {ieee485Result && authentication.isAuthenticated && (
              <div className="space-y-3">
                {!selectionResult && !selectionLoading && !selectionError && (
                  <button
                    onClick={handleFindBestBattery}
                    disabled={selectionLoading}
                    className="w-full py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20 hover:border-amber-400/50 transition-all flex items-center justify-center gap-2 text-sm font-medium"
                  >
                    <Search size={16} />
                    Find Best Battery for This Requirement
                  </button>
                )}
                <BatterySelectionResults
                  result={selectionResult}
                  loading={selectionLoading}
                  error={selectionError}
                  onSelectBattery={handleCatalogBatterySelected}
                  onRetry={handleFindBestBattery}
                />
              </div>
            )}

            {/* Request Quote bridge (EBATT-040 Sprint 10) */}
            {ieee485Result && authentication.isAuthenticated && (
              <div className="space-y-2">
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

            {/* Calculation Record download (EBATT-043 Sprint 3, renamed by EBATT-424 Sprint 2) */}
            {ieee485Result && authentication.isAuthenticated && (
              <IEEE485ComplianceCertDownload
                batterySpecs={pdfProps.batterySpecs}
                calculations={pdfProps.calculations}
                ieee485Result={ieee485Result}
              />
            )}

            {/* Single-Line Diagram download (EBATT-045 Sprint 2) */}
            {ieee485Result && authentication.isAuthenticated && (
              <SingleLineDiagramDownload
                systemVoltage={parseFloat(systemVoltage)}
                batteryType={batteryType}
                ieee485Result={ieee485Result}
              />
            )}

            {/* Save SLD to project (EBATT-226 Sprint 4) — hidden without an active project.
                The hook lives inside SLDSaveButton so it's only invoked when a
                ProjectContextProvider is in the tree (the calculator can be rendered
                outside a provider — see EBATT-203 Sprint 1). */}
            {ieee485Result && authentication.isAuthenticated && pcProject?.id && (
              <SLDSaveButton
                systemVoltage={parseFloat(systemVoltage)}
                batteryType={batteryType}
                ieee485Result={ieee485Result}
              />
            )}

            {calculationDetails && (
              <>
                <div className="grid grid-cols-2 gap-3">
                  <ResultCard
                    label="Temperature correction factor"
                    value={calculationDetails.temperatureFactors.Kt.toFixed(4)}
                    note="Capacity correction for cell temperature"
                  />
                  <ResultCard
                    label="Peukert Number (n)"
                    value={calculationDetails.temperatureFactors.adjustedPeukertN.toFixed(
                      4,
                    )}
                    note={REFERENCE_ONLY_NOTE}
                  />
                  <ResultCard
                    label="Total Design Margin"
                    value={(
                      calculationDetails.capacityFactors.totalMargin * 100
                    ).toFixed(1)}
                    unit="%"
                    note="Combined safety and industry margins"
                  />
                  <ResultCard
                    label="Effective Aging Factor"
                    value={calculationDetails.capacityFactors.effectiveAgingFactor.toFixed(
                      2,
                    )}
                    note="End-of-life capacity compensation"
                  />
                </div>

                <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                  <h4 className="text-sm font-medium text-slate-300 mb-3">
                    Load Profile Analysis
                  </h4>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
                    <div>
                      <span className="text-slate-400">Duration:</span>
                      <span className="ml-2 text-white">
                        {(
                          calculationDetails.loadAnalysis.totalDuration * 60
                        ).toFixed(0)}{" "}
                        min
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Avg Current:</span>
                      <span className="ml-2 text-white">
                        {calculationDetails.loadAnalysis.avgCurrent.toFixed(1)}{" "}
                        A
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Peak Current:</span>
                      <span className="ml-2 text-white">
                        {calculationDetails.loadAnalysis.peakCurrent.toFixed(1)}{" "}
                        A
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400">Peak/Avg Ratio:</span>
                      <span className="ml-2 text-white">
                        {calculationDetails.loadAnalysis.peakToAverageRatio.toFixed(
                          2,
                        )}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-blue-500/10 rounded-xl border border-blue-500/30">
                  <h4 className="text-sm font-medium text-blue-300 mb-2">
                    System Configuration Summary
                  </h4>
                  <ul className="text-sm text-blue-200 space-y-1">
                    <li>Battery Type: {BATTERY_SPECS[batteryType].name}</li>
                    <li>
                      Max Depth of Discharge:{" "}
                      {(BATTERY_SPECS[batteryType].maxDOD * 100).toFixed(0)}% —{" "}
                      {CHECKED_NOT_SIZED_NOTE}
                    </li>
                    <li>{TEMPERATURE_INPUT_LABEL}: {temperature}°C</li>
                    <li>Industry: {INDUSTRY_FACTORS[industry].description}</li>
                    <li>System Voltage: {systemVoltage}V DC</li>
                    <li>
                      Design Margin:{" "}
                      {marginFactorToPercent(parseFloat(designMargin))}%
                    </li>
                  </ul>
                </div>

                {/* IEEE 485 Duty Cycle Worksheet */}
                {ieee485Result && ieee485Result.periods.length > 0 && (
                  <div className="p-4 bg-slate-800/50 rounded-xl border border-slate-700/50">
                    <h4 className="text-sm font-medium text-white mb-3 flex items-center gap-2">
                      <BarChart3 size={16} className="text-cyan-400" />
                      {isNicadResult ? NICAD_WORKSHEET_HEADING : "IEEE 485-2020 Duty Cycle Worksheet"}
                    </h4>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-slate-700/50">
                          <tr>
                            <th className="p-2 text-left text-slate-300">
                              Period
                            </th>
                            <th className="p-2 text-right text-slate-300">
                              Time (min)
                            </th>
                            <th className="p-2 text-right text-slate-300">
                              Load (A)
                            </th>
                            <th className="p-2 text-right text-slate-300">
                              ΔI (A)
                            </th>
                            <th className="p-2 text-right text-slate-300">
                              t to section end
                            </th>
                            <th className="p-2 text-right text-slate-300">
                              {KT_HOURS_HEADER}
                            </th>
                            <th className="p-2 text-right text-slate-300">
                              Section term (Ah)
                            </th>
                            <th className="p-2 text-right text-slate-300 font-semibold">
                              Cum. in section
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {ieee485Result.periods.map((period) => {
                            // EBATT-437 / ADR-015 D2 — selected by POSITION,
                            // never by `value === 0`: a zero-valued term inside
                            // the section is real and must print as `0.00`.
                            const inSection =
                              period.periodNumber <=
                              ieee485Result.worstCasePeriod;
                            return (
                              <tr
                                key={period.periodNumber}
                                className={
                                  period.periodNumber ===
                                  ieee485Result.worstCasePeriod
                                    ? "bg-amber-500/20 border-l-2 border-amber-400"
                                    : "hover:bg-slate-700/30"
                                }
                              >
                                <td className="p-2 text-slate-300">
                                  {period.periodNumber}
                                  {period.periodNumber ===
                                    ieee485Result.worstCasePeriod && (
                                    <span className="ml-1 text-amber-400">★</span>
                                  )}
                                </td>
                                <td className="p-2 text-right text-slate-300">
                                  {period.startTime}
                                </td>
                                <td className="p-2 text-right text-slate-300">
                                  {period.loadAtEnd.toFixed(1)}
                                </td>
                                <td
                                  className={`p-2 text-right ${period.loadChange > 0 ? "text-green-400" : period.loadChange < 0 ? "text-red-400" : "text-slate-400"}`}
                                >
                                  {period.loadChange > 0 ? "+" : ""}
                                  {period.loadChange.toFixed(1)}
                                </td>
                                <td className="p-2 text-right text-slate-300">
                                  {inSection
                                    ? period.timeToEnd
                                    : IEEE485_OUT_OF_SECTION_CELL}
                                </td>
                                <td className="p-2 text-right text-cyan-300">
                                  {inSection
                                    ? formatKtHours(period.Kt, period.timeToEnd)
                                    : IEEE485_OUT_OF_SECTION_CELL}
                                </td>
                                {/* Signed. NEVER Math.abs, and never the
                                    `+`-prefixed formatter the ΔI column above
                                    uses — ADR-015 rules sign suppression here a
                                    parity defect. */}
                                <td className="p-2 text-right text-slate-300">
                                  {inSection
                                    ? period.cellSizeContribution.toFixed(2)
                                    : IEEE485_OUT_OF_SECTION_CELL}
                                </td>
                                <td className="p-2 text-right font-semibold text-white">
                                  {inSection
                                    ? period.cumulativeCellSize.toFixed(2)
                                    : IEEE485_OUT_OF_SECTION_CELL}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                        <tfoot className="border-t border-slate-600">
                          <tr className="bg-slate-700/30">
                            <td
                              colSpan={6}
                              className="p-2 text-right text-slate-300 font-medium"
                            >
                              Maximum (Uncorrected):
                            </td>
                            <td
                              colSpan={2}
                              className="p-2 text-right font-bold text-cyan-400"
                            >
                              {ieee485Result.uncorrectedCellSize.toFixed(2)} Ah
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                    <div className="mt-3 text-xs text-slate-400">
                      <span className="text-amber-400">★</span> Last period of
                      the governing section S ={" "}
                      {ieee485Result.worstCasePeriod}{" "}
                      {isNicadResult
                        ? NICAD_WORKSHEET_NOTE
                        : "(IEEE 485-2020 §6.4.2: the battery is sized on the largest section total, not on the whole cycle)."}{" "}
                      Periods after it fall outside that section and show{" "}
                      {IEEE485_OUT_OF_SECTION_CELL}.
                    </div>
                  </div>
                )}

                {/* IEEE 485 Compliance Notes */}
                {ieee485Result && ieee485Result.complianceNotes.length > 0 && (
                  <div className="p-4 bg-green-500/10 rounded-xl border border-green-500/30">
                    <h4 className="text-sm font-medium text-green-300 mb-2">
                      {isNicadResult ? NICAD_COMPLIANCE_HEADING : "IEEE 485-2020 Compliance"}
                    </h4>
                    <ul className="text-sm text-green-200 space-y-1">
                      {ieee485Result.complianceNotes.map((note, i) => {
                        // EBATT-993 amendment 5b: display-only filter — the table
                        // note below repeats the same basis. Never change the note.
                        if (isNicadResult && i === 0 && note === GENERIC_ESTIMATE_LABEL) return null;
                        return <li key={i}>• {note}</li>;
                      })}
                    </ul>
                  </div>
                )}

                {/* EBATT-456 (P24): sizing provenance. Gated on the field alone, not on
                    complianceNotes.length — plan §2 F2. */}
                {ieee485Result?.sizingProvenance && (
                  <div className="p-4 bg-green-500/10 rounded-xl border border-green-500/30">
                    <h4 className="text-sm font-medium text-green-300 mb-2">
                      {SIZING_PROVENANCE_HEADING}
                    </h4>
                    <p className="text-sm text-green-200">
                      {isNicadResult
                        ? NICAD_PROVENANCE_COPY
                        : SIZING_PROVENANCE_COPY[ieee485Result.sizingProvenance]}
                    </p>
                  </div>
                )}
              </>
            )}

            {/* PDF Download Button */}
            {isClient && calculationDetails && (
              <button
                onClick={showPaymentFlow}
                disabled={isGenerating}
                className={`w-full py-3 rounded-xl border text-white flex items-center justify-center gap-2 transition-all ${
                  isGenerating
                    ? "bg-slate-700/30 border-slate-600/30 cursor-wait"
                    : "bg-cyan-600/20 border-cyan-500/30 hover:bg-cyan-600/30 hover:border-cyan-400/50"
                }`}
              >
                {isGenerating ? (
                  <>
                    <Loader2 size={18} className="animate-spin" />
                    Generating PDF...
                  </>
                ) : (
                  <>
                    <FileDown size={18} />
                    Download PDF Report
                  </>
                )}
              </button>
            )}

            {/* Auto-save banner (EBATT-214 Sprint 5) — info or error, auto-dismiss 5s */}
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

            {/* Expert Review Section */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-700/50">
              <button
                onClick={() => {
                  // Reset calculator
                  window.location.reload();
                }}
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
                creditsRemaining={liveCredits}
                initialQuestion={askExpertPrefill}
                onSubmitted={() => setIsAskExpertOpen(false)}
              />
            )}
          </div>
        </Accordion>
      )}

      {/* EBATT-223 Sprint 2: NextStepCard — render once we have a result and an active project. */}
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
          <NextStepCard
            projectId={pcProject.id}
            fromStage={4}
            recommendedNext={next.recommendedNext}
            alsoOption={next.alsoOption}
          />
        ) : null;
      })() : null}

      {/* Methodology Accordion */}
      <Accordion
        title="IEEE 485 Methodology"
        icon={Info}
        expanded={expandedSections.has("methodology")}
        onToggle={() => toggleSection("methodology")}
      >
        <div className="space-y-4 text-sm text-slate-300">
          <div>
            <h4 className="font-semibold text-white mb-2">
              Temperature Correction
            </h4>
            <p className="mb-2">
              Below the 25 °C reference, the required capacity is scaled up. At
              or above 25 °C no correction is applied.
            </p>
            <code className="block p-3 bg-slate-800 rounded-lg text-cyan-300">
              Correction = 1 / [1 - 0.01 × (25 - T)] (T &lt; 25 °C; otherwise
              1.0)
            </code>
          </div>

          <div>
            <h4 className="font-semibold text-white mb-2">Peukert Effect</h4>
            <p className="mb-2">
              Higher discharge rates reduce effective capacity. This
              calculator reports the cell&apos;s Peukert exponent for
              reference; it is not applied to the sizing result, which
              follows the IEEE 485 duty-cycle method below.
            </p>
          </div>

          <div>
            <h4 className="font-semibold text-white mb-2">
              IEEE 485-2020 Duty Cycle Method
            </h4>
            <p className="mb-2">
              Per IEEE Std 485-2020 Section 6, battery capacity is determined by
              analyzing discrete duty cycle periods:
            </p>
            <code className="block p-3 bg-slate-800 rounded-lg text-cyan-300 space-y-1">
              <div>1. Identify load changes as period boundaries</div>
              <div>2. Section S: sum ΔI × Kt (h) over periods 1…S, signed</div>
              <div>3. C_uncorrected = the largest section sum</div>
              <div>4. C_required = C_uncorrected × K_temp × K_age × K_dm</div>
            </code>
            <p className="mt-2 text-xs text-slate-400">
              Where Kt (h) is the Capacity Rating Factor per IEEE Std 485-2020{" "}
              {IEEE485_KT_CLAUSE} in hours (time to section end ÷ 60 ÷ capacity fraction),
              K_temp is temperature correction, K_age is aging factor, and K_dm is design margin.
            </p>
          </div>

          <div className="p-4 bg-cyan-500/10 border border-cyan-500/30 rounded-lg">
            <h4 className="font-semibold text-cyan-300 mb-2">
              Industry Design Margins
            </h4>
            <p className="text-slate-300">
              Different industries have varying reliability requirements.
              Critical applications like data centers and healthcare require
              higher margins (15-20%) compared to residential solar (10%).
            </p>
          </div>
        </div>
      </Accordion>

      {/* Print Styles */}
      <style jsx global>{`
        @media print {
          body {
            background: white !important;
            color: black !important;
          }
          .print\\:hidden {
            display: none !important;
          }
          .print\\:text-black {
            color: black !important;
          }
          .print\\:text-gray-600 {
            color: #4b5563 !important;
          }
          .print\\:mb-4 {
            margin-bottom: 1rem !important;
          }
          .print\\:max-w-none {
            max-width: none !important;
          }
        }
      `}</style>

      {/* Lead Capture Modal */}
      <LeadCaptureForm
        isOpen={showLeadCapture}
        onClose={handleLeadCaptureClose}
        onSuccess={handleLeadCaptureSuccess}
        calculatorType="ieee-485"
        projectName={undefined}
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
              <div className="mb-2">
                <strong>IEEE 485 Battery Sizing Report</strong>
              </div>
              <div className="text-sm">
                Capacity: {calculatedCapacity?.toLocaleString()} Ah
              </div>
              {ieee485Result && (
                <div className="text-xs text-gray-400 mt-1">
                  {ieee485Result.periods.length} duty cycle periods analyzed
                </div>
              )}
            </div>
          ) : undefined
        }
      />

      {/* Battery Picker Modal (EBATT-022 Sprint 4) */}
      <BatteryPickerModal
        isOpen={showBatteryPicker}
        onClose={() => setShowBatteryPicker(false)}
        onSelect={handleBatterySelected}
        preFilterCalculatorType={batteryType}
      />
    </div>
  );
}

export default LegacyIEEE485SizingCalculator;
