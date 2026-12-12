/**
 * useIEEE485CalculatorState — EBATT-COSMIC-006 Sprint 0.5
 *
 * Lifts all calculator-state from IEEE485SizingCalculator.tsx into this hook.
 * Consumers destructure the return object and call handlers directly.
 *
 * Deviation from original component:
 *   - `calculateCapacity` no longer calls `reportResult` or `pcPatch` inline.
 *     These side-effects are driven by `useEffect`s in the consumer that watch
 *     `ieee485Result`. This avoids threading lifecycle-hook references into this
 *     module and eliminates stale-closure risk across module boundaries.
 */
import React, {
  useState,
  useMemo,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { config } from "@/lib/config";
import { calculateIEEE485 as calculateIEEE485API } from "@/lib/api/calculate-client";
import { shouldGateCalculation } from "@/lib/calc-gate";
import {
  BATTERY_SPECS_DISPLAY as BATTERY_SPECS,
  STANDARD_VOLTAGES,
} from "@/lib/calculations/shared/constants-public";
import {
  SEEDED_DC_LOAD,
  loadCurrentAmps,
  withLoadCurrentsAt,
} from "@/lib/calculations/shared/load-current";
import { buildLoadProfile } from "@/lib/calculations/shared/load-profile";
import {
  LITHIUM_DESIGN_MARGIN,
  LEAD_ACID_DESIGN_MARGIN,
} from "@/lib/calculations/shared/lithium-defaults";
import {
  useLithiumSizingInputs,
  type LithiumSizingInputsState,
} from "@/hooks/useLithiumSizingInputs";
import { toCalculatorType, toBatteryChemistry } from "@/lib/batteries/chemistry-map";
import {
  applyCatalogueFill,
  catalogueFillMarks,
  catalogueLithiumFill,
  type LithiumCatalogueField,
} from "@/lib/batteries/lithium-catalogue-fill";
import type { BatteryRow, PickerBattery, DischargeRateMap } from "@/lib/batteries/schemas";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";
import type {
  LoadStep,
  CalculationDetails,
  IEEE485Result,
  LoadProfileDataPoint,
} from "../../generated/types";

// ─── Return type interface ────────────────────────────────────────────────────

export interface IEEE485CalculatorState {
  // State values
  batteryType: string;
  /** The lithium form state; the hook is always called, the query is sent only for lithium. */
  lithiumInputs: LithiumSizingInputsState;
  /**
   * EBATT-953: the lithium fields whose current value equals the selected
   * catalogue module's fill. Derived, never stored: empty when no battery is
   * selected, and a value's key leaves this set as soon as the operator edits it.
   */
  lithiumCatalogueFields: ReadonlySet<LithiumCatalogueField>;
  industry: string;
  systemVoltage: string;
  temperature: string;
  designMargin: string;
  /** EBATT-413: "" means "omitted" — the engine applies the chemistry default. */
  agingFactor: string;
  /**
   * EBATT-441 / ADR-019 (a)(b)(c). String state, `""` = omitted, mirroring the
   * `agingFactor` idiom above. Omitted reaches the engine as `undefined` and
   * reproduces pre-EBATT-441 behaviour exactly (spec §3 Journey A).
   */
  endOfDischargeVoltage: string;
  equalizeVoltage: string;
  minOperatingVoltage: string;
  maxChargeVoltage: string;
  selectedBattery: PickerBattery | null;
  selectedBatteryDischargeRates: DischargeRateMap | null;
  showBatteryPicker: boolean;
  showDischargeRates: boolean;
  selectionResult: SelectionResult | null;
  selectionLoading: boolean;
  selectionError: string | null;
  loads: LoadStep[];
  calculatedCapacity: number | null;
  calculationDetails: CalculationDetails | null;
  warnings: string[];
  ieee485Result: IEEE485Result | null;
  isCalculating: boolean;
  expandedSections: Set<string>;
  chartDataUrl: string | null;
  isClient: boolean;
  isChartMounted: boolean;
  // Setters (for consumer lifecycle effects to call)
  setBatteryType: (value: string) => void;
  setIndustry: (value: string) => void;
  /**
   * EBATT-776 (PRD Z1): sets the voltage AND recomputes every load's `current`
   * at it, in one batch. No caller can change the voltage without the currents.
   */
  setSystemVoltage: (value: string) => void;
  setTemperature: (value: string) => void;
  setDesignMargin: (value: string) => void;
  setAgingFactor: (value: string) => void;
  /** EBATT-441: the four voltage-window setters, string in / string out. */
  setEndOfDischargeVoltage: (value: string) => void;
  setEqualizeVoltage: (value: string) => void;
  setMinOperatingVoltage: (value: string) => void;
  setMaxChargeVoltage: (value: string) => void;
  setLoads: React.Dispatch<React.SetStateAction<LoadStep[]>>;
  setShowBatteryPicker: React.Dispatch<React.SetStateAction<boolean>>;
  setShowDischargeRates: React.Dispatch<React.SetStateAction<boolean>>;
  // Ref (consumer syncs isAuthenticatedRef.current = authentication.isAuthenticated)
  isAuthenticatedRef: React.MutableRefObject<boolean>;
  // Derived
  designMarginError: string | null;
  /** EBATT-413: null when blank (omitted) or within the schema's 1.0-2.0 bound. */
  agingFactorError: string | null;
  /**
   * Row-attributed pre-flight errors, keyed by `LoadStep.id`.
   *
   * The server contract (`loadStepSchema`, schemas.ts:14) requires a strictly
   * positive power. `addLoad` seeds `power: 0`, and clearing a power field also
   * yields 0 (CosmicIEEE485SizingCalculator.tsx:1212), so the UI can reach a
   * state it cannot submit. Before EBATT-371 that state produced a generic
   * "Input validation failed" banner naming neither row nor field.
   *
   * Empty map = every row is submittable.
   */
  loadErrors: ReadonlyMap<number, string>;
  availableVoltages: number[];
  chartData: LoadProfileDataPoint[];
  // Handlers
  toggleSection: (section: string) => void;
  handleBatterySelected: (battery: PickerBattery, dischargeRates: DischargeRateMap) => void;
  handleCatalogBatterySelected: (battery: BatteryRow, dischargeRates: DischargeRateMap) => void;
  handleClearBattery: () => void;
  handleFindBestBattery: () => Promise<void>;
  addLoad: () => void;
  removeLoad: (id: number) => void;
  updateLoad: (id: number, field: keyof LoadStep, value: string | number) => void;
  handleVoltageChange: (newVoltage: string) => void;
  calculateCapacity: () => Promise<void>;
  /**
   * EBATT-540 (#1127): shows a result saved on the project without calling the
   * calculate API. Applied on the next render, after the caller's hydration
   * setters commit, so it reads the hydrated battery type and loads (D-5).
   */
  restoreResult: (result: IEEE485Result) => void;
  getChartDataURL: () => Promise<string | null>;
  generateLoadProfileData: () => LoadProfileDataPoint[];
  calculateCurrent: (
    power: number,
    voltage: number,
    type: "dc" | "ac",
    powerFactor?: number,
    inverterEfficiency?: number,
  ) => number;
}

// ─── Hook implementation ──────────────────────────────────────────────────────

/**
 * EBATT-441. Blank (or unparseable) input -> `undefined`, which `JSON.stringify`
 * drops from the request body (calculate-client.ts:30). Generalises the
 * `agingFactor` idiom below so the four voltage fields share ONE implementation
 * and cannot drift from each other.
 *
 * `NaN` is deliberately mapped to `undefined` rather than passed through: it
 * serialises as `null` and would produce a Zod 400 for what is really an empty
 * control.
 */
function optionalVoltage(raw: string): number | undefined {
  if (raw.trim() === "") return undefined;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** LFP-2 rule 1: `LithiumSizingFieldValues.ratingRows` holds six temperature/rating rows. */
const LITHIUM_RATING_ROW_COUNT = 6;

export function useIEEE485CalculatorState(): IEEE485CalculatorState {
  // ── Auth ref (consumer syncs this after useAuthenticatedPDFDownload) ────────
  const isAuthenticatedRef = useRef(false);

  // ── Load ID counter — avoids Date.now() collisions in fast-tick envs (tests) ─
  const loadIdCounterRef = useRef(0);

  // ── Inputs ───────────────────────────────────────────────────────────────────
  const [batteryType, setBatteryTypeState] = useState("vrla");
  const [industry, setIndustry] = useState("dataCenter");
  const [systemVoltage, setSystemVoltageState] = useState(
    config.ui.calculator.ieee485.systemVoltage,
  );
  const [temperature, setTemperature] = useState(
    config.ui.calculator.ieee485.temperature,
  );
  const [designMargin, setDesignMarginState] = useState("1.15"); // 15% margin default per IEEE 485
  // EBATT-413: "" means "omitted" — use the per-chemistry default. Held as a
  // string like temperature and designMargin above so the field can be cleared
  // back to that default.
  const [agingFactor, setAgingFactor] = useState("");
  // EBATT-441 / ADR-019 (a)(b)(c). Four independent string states, `""` =
  // "omit from the request body". No default is seeded for any of them: the
  // engine owns DEFAULT_EODV_VPC, and ADR-019 (b) forbids the tool picking a
  // construction (and therefore an equalize voltage) on the operator's behalf.
  const [endOfDischargeVoltage, setEndOfDischargeVoltage] = useState("");
  const [equalizeVoltage, setEqualizeVoltage] = useState("");
  const [minOperatingVoltage, setMinOperatingVoltage] = useState("");
  const [maxChargeVoltage, setMaxChargeVoltage] = useState("");

  // ── EBATT-914: per-chemistry margin and lithium form state ───────────────────
  // ADR-077: lithium defaults to 10 %, lead-acid/NiCd to 15 %. A margin the
  // operator typed is "entered" and survives a chemistry switch; an untouched
  // one follows the chemistry. Any switch also clears the hidden ageing factor
  // (a lithium request refuses an ageing factor beside an end-of-life fraction).
  const lithiumInputs = useLithiumSizingInputs();
  const {
    setField: setLithiumField,
    setTier: setLithiumTier,
    setRatingRow: setLithiumRatingRow,
  } = lithiumInputs;
  const marginTouchedRef = useRef(false);
  const previousBatteryTypeRef = useRef("vrla");

  const setDesignMargin = useCallback((value: string): void => {
    marginTouchedRef.current = true;
    setDesignMarginState(value);
  }, []);

  const setBatteryType = useCallback((value: string): void => {
    if (previousBatteryTypeRef.current !== value) {
      previousBatteryTypeRef.current = value;
      setAgingFactor("");
      if (!marginTouchedRef.current) {
        setDesignMarginState(
          value === "lithium"
            ? String(LITHIUM_DESIGN_MARGIN) // "1.1"
            : String(LEAD_ACID_DESIGN_MARGIN), // "1.15"
        );
      }
    }
    setBatteryTypeState(value);
  }, []);

  // ── Battery selection state (EBATT-022 Sprint 4) ──────────────────────────
  const [selectedBattery, setSelectedBattery] = useState<PickerBattery | null>(null);
  const [selectedBatteryDischargeRates, setSelectedBatteryDischargeRates] = useState<DischargeRateMap | null>(null);
  const [showBatteryPicker, setShowBatteryPicker] = useState(false);

  // EBATT-953: the selected catalogue module's fill and the form values still equal
  // to it. Editing a filled value breaks the equality and drops its mark.
  const lithiumCatalogueFill = useMemo(
    () => (selectedBattery === null ? null : catalogueLithiumFill(selectedBattery)),
    [selectedBattery],
  );
  const lithiumCatalogueFields = useMemo(
    () =>
      lithiumCatalogueFill === null
        ? new Set<LithiumCatalogueField>()
        : catalogueFillMarks(lithiumCatalogueFill, lithiumInputs.fields),
    [lithiumCatalogueFill, lithiumInputs.fields],
  );
  // showDischargeRates is tightly coupled: handleBatterySelected and handleClearBattery set it
  const [showDischargeRates, setShowDischargeRates] = useState(false);

  // ── Battery selection engine state (EBATT-006A Sprint 2) ─────────────────
  const [selectionResult, setSelectionResult] = useState<SelectionResult | null>(null);
  const [selectionLoading, setSelectionLoading] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  // ── Load profile state ────────────────────────────────────────────────────
  const [loads, setLoads] = useState<LoadStep[]>(() => [
    { id: ++loadIdCounterRef.current, ...SEEDED_DC_LOAD },
  ]);

  // EBATT-776 (PRD Z1): the only voltage setter this hook returns. Project
  // hydration and the workflow pre-fill call it directly, not
  // handleVoltageChange, so a bare state setter left the seeded 48 V current
  // beside a 125 V readout and in the PDF load table. A later whole-array
  // setLoads in the same batch (saved steps, workflow rows) still wins.
  const setSystemVoltage = useCallback((value: string): void => {
    setSystemVoltageState(value);
    setLoads((prev) => withLoadCurrentsAt(prev, value));
  }, []);

  // ── Calculation state ─────────────────────────────────────────────────────
  const [calculatedCapacity, setCalculatedCapacity] = useState<number | null>(null);
  const [calculationDetails, setCalculationDetails] = useState<CalculationDetails | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [ieee485Result, setIeee485Result] = useState<IEEE485Result | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);

  // ── Accordion state — tightly coupled: calculateCapacity expands "results" ─
  const [expandedSections, setExpandedSections] = useState<Set<string>>(
    new Set(["config", "loads"]),
  );

  // ── SSR guard ────────────────────────────────────────────────────────────
  const [isClient, setIsClient] = useState(false);
  useEffect(() => {
    setIsClient(true);
  }, []);

  // Recharts ResponsiveContainer logs width(-1)/height(-1) when measured before
  // first layout; gating the chart on this flag suppresses the warning on mount.
  const [isChartMounted, setIsChartMounted] = useState(false);
  useEffect(() => {
    setIsChartMounted(true);
  }, []);

  // ── Chart data URL (set inside calculateCapacity via setTimeout) ──────────
  const [chartDataUrl, setChartDataUrl] = useState<string | null>(null);

  // EBATT-BUGFIX-953: the chart-capture timer is owned, not fire-and-forget.
  const chartCaptureTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  // EBATT-BUGFIX-953: clear any pending chart capture on unmount so the
  // callback cannot run after teardown, and mark the hook unmounted so a
  // capture already suspended on its await cannot setState afterwards.
  // useRef(true) plus the re-assert below is deliberate: React StrictMode's dev
  // double-invoke mounts, unmounts, then remounts, and a flag only ever set in
  // cleanup would latch the hook as permanently unmounted.
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (chartCaptureTimerRef.current !== null) {
        clearTimeout(chartCaptureTimerRef.current);
        chartCaptureTimerRef.current = null;
      }
    };
  }, []);

  // ─── Derived memos ──────────────────────────────────────────────────────────

  // BUG-FIX-196: validate the user-facing percent (10-50% client-side range,
  // helper text recommends 10-15%). Backend wire format remains multiplier.
  const designMarginError = useMemo<string | null>(() => {
    const p = (parseFloat(designMargin) - 1) * 100;
    if (!Number.isFinite(p) || p < 10 || p > 50) {
      return "Enter a margin between 10% and 50% (IEEE 485 recommends 10-15%).";
    }
    return null;
  }, [designMargin]);

  // EBATT-413: mirror ieee485InputSchema's 1.0-2.0 bound (schemas.ts:36) so the
  // client refuses what the server would reject. Blank is valid — it is how the
  // caller says "use the chemistry default".
  //
  // Like designMarginError above, this uses parseFloat, which accepts trailing
  // garbage ("1.5abc" → 1.5). That looseness is the file's existing idiom and is
  // deliberately not tightened here; this validator is a range check, not a
  // strict numeric parser.
  const agingFactorError = useMemo<string | null>(() => {
    if (agingFactor.trim() === "") return null;
    const v = parseFloat(agingFactor);
    if (!Number.isFinite(v) || v < 1.0 || v > 2.0) {
      return "Enter an aging factor between 1.0 and 2.0, or leave blank to use the chemistry default.";
    }
    return null;
  }, [agingFactor]);

  /**
   * EBATT-371: mirror `loadStepSchema`'s power constraint (schemas.ts:14) on the
   * client so a row the server will reject is named before the request.
   *
   * Scope is deliberately ONLY the power constraint. The other row fields cannot
   * reach an invalid state through the UI: `duration` is derived
   * (updateLoad, :539), `current` is derived (:548-554) and only has to be
   * non-negative, and start/end are `min`-bounded number inputs. Mirroring the
   * whole schema here would duplicate a contract that already has one owner.
   */
  const loadErrors = useMemo<ReadonlyMap<number, string>>(() => {
    const errors = new Map<number, string>();
    for (const load of loads) {
      const power = typeof load.power === "number" ? load.power : NaN;
      if (!Number.isFinite(power) || power <= 0) {
        errors.set(load.id, "power must be greater than 0");
      }
    }
    return errors;
  }, [loads]);

  const availableVoltages = useMemo(() => {
    return [...new Set(STANDARD_VOLTAGES[industry])].sort((a, b) => a - b);
  }, [industry]);

  // ─── Pure helpers ───────────────────────────────────────────────────────────

  // EBATT-776: one client formula, shared with withLoadCurrentsAt. A module
  // function is referentially stable, so updateLoad's deps are unchanged.
  const calculateCurrent = loadCurrentAmps;

  // Time series for the load profile chart and the PDF chart image. EBATT-786:
  // half-open load intervals, the engine's rule (load-profile.ts).
  const generateLoadProfileData = useCallback(
    (): LoadProfileDataPoint[] => buildLoadProfile(loads),
    [loads],
  );

  // Memoized chart data
  const chartData = useMemo(
    () => generateLoadProfileData(),
    [generateLoadProfileData],
  );

  // Generate a static SVG chart for PDF export (bypasses Recharts cloning issues)
  const getChartDataURL = useCallback(async (): Promise<string | null> => {
    if (chartData.length === 0 || loads.length === 0) return null;

    try {
      const width = 600;
      const height = 256;
      const padding = { top: 20, right: 30, bottom: 40, left: 50 };
      const chartWidth = width - padding.left - padding.right;
      const chartHeight = height - padding.top - padding.bottom;

      const maxTime = Math.max(...chartData.map((d) => d.time));
      let maxPower = 0;
      chartData.forEach((d) => {
        let total = 0;
        loads.forEach((_, i) => {
          total += (d[`load${i}`] as number) || 0;
        });
        maxPower = Math.max(maxPower, total);
      });
      maxPower = Math.ceil(maxPower * 1.1);

      const xScale = (time: number) =>
        padding.left + (time / maxTime) * chartWidth;
      const yScale = (power: number) =>
        padding.top + chartHeight - (power / maxPower) * chartHeight;

      const pdfColors = ["#0891b2", "#7c3aed", "#059669", "#dc2626", "#ea580c"];

      let svgContent = `
				<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
					<rect width="${width}" height="${height}" fill="#ffffff"/>

					<!-- Grid lines -->
					<g stroke="#e2e8f0" stroke-width="1">
			`;

      const yTicks = 5;
      for (let i = 0; i <= yTicks; i++) {
        const y = padding.top + (i * chartHeight) / yTicks;
        svgContent += `<line x1="${padding.left}" y1="${y}" x2="${width - padding.right}" y2="${y}"/>`;
      }

      const xTicks = Math.min(10, chartData.length);
      for (let i = 0; i <= xTicks; i++) {
        const x = padding.left + (i * chartWidth) / xTicks;
        svgContent += `<line x1="${x}" y1="${padding.top}" x2="${x}" y2="${height - padding.bottom}"/>`;
      }

      svgContent += `</g>`;

      loads.forEach((load, loadIndex) => {
        const color = pdfColors[loadIndex % pdfColors.length];
        let pathD = "";

        chartData.forEach((d, i) => {
          const x = xScale(d.time);
          let cumulative = 0;
          for (let j = 0; j <= loadIndex; j++) {
            cumulative += (d[`load${j}`] as number) || 0;
          }
          const y = yScale(cumulative);

          if (i === 0) {
            pathD += `M ${x} ${yScale(0)} L ${x} ${y}`;
          } else {
            pathD += ` L ${x} ${y}`;
          }
        });

        for (let i = chartData.length - 1; i >= 0; i--) {
          const d = chartData[i];
          const x = xScale(d.time);
          let prevCumulative = 0;
          for (let j = 0; j < loadIndex; j++) {
            prevCumulative += (d[`load${j}`] as number) || 0;
          }
          const y = loadIndex === 0 ? yScale(0) : yScale(prevCumulative);
          pathD += ` L ${x} ${y}`;
        }
        pathD += " Z";

        svgContent += `<path d="${pathD}" fill="${color}" fill-opacity="0.7" stroke="${color}" stroke-width="1"/>`;
      });

      svgContent += `
				<g stroke="#475569" stroke-width="1">
					<line x1="${padding.left}" y1="${height - padding.bottom}" x2="${width - padding.right}" y2="${height - padding.bottom}"/>
					<line x1="${padding.left}" y1="${padding.top}" x2="${padding.left}" y2="${height - padding.bottom}"/>
				</g>
			`;

      svgContent += `<g fill="#334155" font-size="10" text-anchor="middle">`;
      const xLabelCount = Math.min(6, Math.ceil(maxTime / 10));
      for (let i = 0; i <= xLabelCount; i++) {
        const time = Math.round((i * maxTime) / xLabelCount);
        const x = xScale(time);
        svgContent += `<text x="${x}" y="${height - padding.bottom + 15}">${time}</text>`;
      }
      svgContent += `<text x="${width / 2}" y="${height - 5}" font-size="11">Time (minutes)</text>`;
      svgContent += `</g>`;

      svgContent += `<g fill="#334155" font-size="10" text-anchor="end">`;
      for (let i = 0; i <= yTicks; i++) {
        const power = Math.round((maxPower * (yTicks - i)) / yTicks);
        const y = padding.top + (i * chartHeight) / yTicks;
        svgContent += `<text x="${padding.left - 5}" y="${y + 3}">${power}</text>`;
      }
      svgContent += `</g>`;
      svgContent += `<text x="15" y="${height / 2}" fill="#334155" font-size="11" text-anchor="middle" transform="rotate(-90 15 ${height / 2})">Power (kW)</text>`;

      svgContent += `<g font-size="9">`;
      loads.forEach((load, i) => {
        const color = pdfColors[i % pdfColors.length];
        const legendX = padding.left + 10 + i * 100;
        const legendY = 12;
        const label = load.description || `Load ${i + 1}`;
        svgContent += `
					<rect x="${legendX}" y="${legendY - 6}" width="12" height="12" fill="${color}" fill-opacity="0.7"/>
					<text x="${legendX + 16}" y="${legendY + 3}" fill="#334155">${label.substring(0, 12)}</text>
				`;
      });
      svgContent += `</g>`;

      svgContent += `</svg>`;

      const svgData = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgContent)}`;

      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement("canvas");
          canvas.width = width * 2;
          canvas.height = height * 2;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.scale(2, 2);
          ctx.drawImage(img, 0, 0);
          resolve(canvas.toDataURL("image/png"));
        };
        img.onerror = () => resolve(null);
        img.src = svgData;
      });
    } catch (_error) {
      return null;
    }
  }, [chartData, loads]);

  // EBATT-540: one path from a result to the panel, shared by calculate and restore.
  const applyResult = useCallback((result: IEEE485Result): void => {
    // Update state from API result
    setIeee485Result(result);
    setCalculatedCapacity(result.requiredCellCapacity);
    setWarnings(result.warnings);

    // Map to CalculationDetails for PDF display
    const batterySpec = BATTERY_SPECS[batteryType];

    setCalculationDetails({
      temperatureFactors: {
        Kt: result.temperatureFactor,
        adjustedPeukertN: batterySpec?.peukertN ?? 1.0,
        tempRateFactor: 1.0,
      },
      loadAnalysis: {
        totalDuration: result.totalDurationHours,
        avgCurrent: result.avgCurrent,
        peakCurrent: result.peakCurrent,
        peakToAverageRatio: result.peakToAverageRatio,
      },
      capacityFactors: {
        tempMarginAdjustment: 1.0,
        effectiveAgingFactor: result.agingFactor,
        effectiveEfficiency: result.effectiveEfficiency,
        totalMargin: result.designMargin,
      },
      finalCapacity: result.requiredCellCapacity,
    });

    // Auto-expand results section
    setExpandedSections((prev) => new Set([...prev, "results"]));

    // Capture chart for PDF export. EBATT-BUGFIX-953: repeated calculations
    // must not stack timers, and the capture must not outlive the component.
    if (chartCaptureTimerRef.current !== null) {
      clearTimeout(chartCaptureTimerRef.current);
    }
    chartCaptureTimerRef.current = setTimeout(async () => {
      chartCaptureTimerRef.current = null;
      const dataUrl = await getChartDataURL();
      // The guard belongs AFTER the await: unmount can happen while the
      // capture is suspended here, at which point the timer no longer exists
      // and clearTimeout can do nothing.
      if (!isMountedRef.current) return;
      setChartDataUrl(dataUrl);
    }, 500);
  }, [batteryType, getChartDataURL]);

  // EBATT-540 (#1127, D-5): a restored result is applied one render after it is
  // queued, so applyResult reads the battery type and loads the caller hydrated
  // in the same batch rather than the pre-hydration defaults.
  const [resultToRestore, setResultToRestore] = useState<IEEE485Result | null>(null);
  useEffect(() => {
    if (!resultToRestore) return;
    applyResult(resultToRestore);
    setResultToRestore(null);
  }, [resultToRestore, applyResult]);
  const restoreResult = useCallback(
    (result: IEEE485Result): void => setResultToRestore(result),
    [],
  );

  // ─── Handlers ──────────────────────────────────────────────────────────────

  // Toggle accordion section (keeps others open)
  const toggleSection = useCallback((section: string) => {
    setExpandedSections((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(section)) {
        newSet.delete(section);
      } else {
        newSet.add(section);
      }
      return newSet;
    });
  }, []);

  // Handle battery selection from picker modal (EBATT-022 Sprint 4)
  const handleBatterySelected = useCallback(
    (battery: PickerBattery, dischargeRates: DischargeRateMap) => {
      setSelectedBattery(battery);
      setSelectedBatteryDischargeRates(dischargeRates);
      setShowBatteryPicker(false);
      setShowDischargeRates(false);
      // Auto-map chemistry to calculator batteryType
      const calcType = toCalculatorType(battery.chemistry);
      if (calcType) {
        setBatteryType(calcType);
      }
      // EBATT-953: a lithium catalogue row's stored ratings fill the form; an absent
      // column fills nothing, so LFP-2's own "not entered" statements stand.
      const fit = catalogueLithiumFill(battery);
      if (fit !== null) {
        // A single catalogue rating replaces an entered temperature table:
        // buildLithiumQuery refuses `continuousC` beside `ratingRows`.
        if (fit.continuousC !== undefined) {
          for (let row = 0; row < LITHIUM_RATING_ROW_COUNT; row += 1) {
            setLithiumRatingRow(row, "temperatureC", "");
            setLithiumRatingRow(row, "continuousC", "");
          }
        }
        applyCatalogueFill(
          fit,
          (field, value) => setLithiumField(field, value),
          (part, value) => setLithiumTier(0, part, value),
        );
      }
    },
    [setBatteryType, setLithiumField, setLithiumTier, setLithiumRatingRow],
  );

  // Bridge for BatterySelectionResults which passes BatteryRow (not PickerBattery)
  const handleCatalogBatterySelected = useCallback(
    (battery: BatteryRow, dischargeRates: DischargeRateMap) => {
      handleBatterySelected({ ...battery, source: "catalog" }, dischargeRates);
    },
    [handleBatterySelected],
  );

  const handleClearBattery = useCallback(() => {
    setSelectedBattery(null);
    setSelectedBatteryDischargeRates(null);
    setShowDischargeRates(false);
  }, []);

  // Find best battery via selection engine API (EBATT-006A Sprint 2)
  const handleFindBestBattery = useCallback(async () => {
    if (!ieee485Result) return;

    const chemistry = toBatteryChemistry(batteryType);
    if (!chemistry) {
      setSelectionError("Unsupported battery type for selection");
      return;
    }

    setSelectionLoading(true);
    setSelectionError(null);
    setSelectionResult(null);

    try {
      const res = await fetch("/api/v1/batteries/select", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          requiredCapacityAh: ieee485Result.requiredCellCapacity,
          systemVoltage: parseFloat(systemVoltage) || 48,
          chemistry,
          dischargeTimeMinutes: ieee485Result.totalDurationHours * 60,
          peakCurrentA: ieee485Result.peakCurrent,
          maxResults: 5,
        }),
      });

      if (res.status === 401) {
        setSelectionError("Sign in to use battery recommendations");
        return;
      }
      if (!res.ok) {
        throw new Error(`Selection failed (${res.status})`);
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error?.message ?? "Selection failed");
      }
      // CRITICAL: Read from data.result, NOT data directly
      // Anti-pattern ref: API response envelope mismatch (3 prior occurrences)
      setSelectionResult(data.result);
    } catch (err) {
      setSelectionError(err instanceof Error ? err.message : "Selection failed");
    } finally {
      setSelectionLoading(false);
    }
  }, [ieee485Result, batteryType, systemVoltage]);

  // Load management
  const addLoad = useCallback(() => {
    const newLoad: LoadStep = {
      id: ++loadIdCounterRef.current,
      type: "dc",
      power: 0,
      current: 0,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "",
    };
    setLoads((prev) => [...prev, newLoad]);
  }, []);

  const removeLoad = useCallback((id: number) => {
    setLoads((prev) => prev.filter((load) => load.id !== id));
  }, []);

  const updateLoad = useCallback(
    (id: number, field: keyof LoadStep, value: string | number) => {
      const voltage = parseFloat(systemVoltage) || 48;
      setLoads((prev) =>
        prev.map((load) => {
          if (load.id !== id) return load;

          const updatedLoad = { ...load, [field]: value };

          // Update timing calculations
          if (field === "startTime" || field === "endTime") {
            const startTime =
              field === "startTime"
                ? parseFloat(value as string)
                : load.startTime;
            const endTime =
              field === "endTime" ? parseFloat(value as string) : load.endTime;
            updatedLoad.duration = Math.max(0, endTime - startTime);
          }

          // Update current calculation
          if (
            ["power", "powerFactor", "inverterEfficiency", "type"].includes(
              field,
            )
          ) {
            updatedLoad.current = calculateCurrent(
              parseFloat(String(updatedLoad.power)),
              voltage,
              updatedLoad.type,
              parseFloat(String(updatedLoad.powerFactor)),
              parseFloat(String(updatedLoad.inverterEfficiency)),
            );
          }

          return updatedLoad;
        }),
      );
    },
    [systemVoltage, calculateCurrent],
  );

  // The voltage and industry controls call this name; it is the recomputing
  // setter above (EBATT-776).
  const handleVoltageChange = setSystemVoltage;

  // ============== ASYNC API CALCULATION ==============
  // Calls the server-side IEEE 485-2020 calculation engine via /api/v1/calculate/ieee485.
  // All proprietary formulas, Kt tables, and engineering constants stay server-side.
  //
  // DEVIATION (EBATT-COSMIC-006 Sprint 0.5):
  //   The original calculateCapacity called reportResult(...) and pcPatch(...) inline.
  //   These are removed here and replaced by useEffect hooks in the consumer that
  //   watch ieee485Result. This avoids threading lifecycle-hook references into this
  //   module and eliminates stale-closure risk across module boundaries.
  const calculateCapacity = useCallback(async () => {
    if (loads.length === 0) {
      setWarnings(["Please add at least one load before calculating"]);
      return;
    }

    // BUG-FIX-196: gate on the client-side design-margin error so the generic
    // top-level "Input validation failed" banner is not triggered for an
    // out-of-range margin (the inline per-field error is the user signal).
    if (designMarginError) {
      setWarnings([]);
      return;
    }

    // EBATT-413: same shape as the designMargin gate above — an out-of-range
    // aging factor is signalled inline per-field, not as a top-level banner.
    if (agingFactorError) {
      setWarnings([]);
      return;
    }

    // EBATT-914: the lithium form errors gate exactly like the two input-range
    // gates above — inline per-field, never a top-level banner.
    if (batteryType === "lithium" && lithiumInputs.hasErrors) {
      setWarnings([]);
      return;
    }

    // EBATT-371: a load row the server will reject must be named here, not
    // surfaced as a generic "Input validation failed" 400. Unlike the two
    // input-range gates above, this DOES set a warning: the Legacy variant
    // renders no inline per-row error, so the banner is its only signal.
    //
    // No setIsCalculating(false) here on purpose: setIsCalculating(true) is
    // below this gate, so the spinner was never started.
    //
    // Ordering is load-bearing in both directions: AFTER both input-range gates
    // above — the designMargin gate (BUG-FIX-196) and the agingFactor gate
    // (EBATT-413), either of which still wins over this one — and BEFORE the
    // registration gate below, so a visitor is not asked to sign up in order to
    // submit a body the server would reject anyway.
    if (loadErrors.size > 0) {
      setWarnings(
        [...loadErrors.entries()].map(([id, msg]) => `Load ${id}: ${msg}`),
      );
      return;
    }

    // Registration gate: redirect after 3 anonymous uses
    if (!isAuthenticatedRef.current && shouldGateCalculation()) {
      window.location.href = "/auth/signup?returnTo=" + encodeURIComponent("/tools/ieee-485-battery-sizing");
      return;
    }

    setIsCalculating(true);
    // Clear stale battery recommendations on recalculate
    setSelectionResult(null);
    setSelectionError(null);

    try {
      const parsedAging =
        agingFactor.trim() === "" ? undefined : parseFloat(agingFactor);
      // EBATT-914: an untouched lithium margin is OMITTED so the route marks it
      // "default"; sending the displayed 1.10 would label a default "entered".
      // Every other chemistry keeps sending its margin as before.
      const parsedMargin = parseFloat(designMargin);
      const designMarginForRequest =
        batteryType === "lithium" && !marginTouchedRef.current
          ? undefined
          : Number.isFinite(parsedMargin)
            ? parsedMargin
            : undefined;
      const { result, error, status } = await calculateIEEE485API({
        loads,
        batteryType,
        temperature: parseFloat(temperature) || 25,
        designMargin: designMarginForRequest,
        systemVoltage: parseFloat(systemVoltage) || 48,
        // EBATT-413: `undefined` is dropped by JSON.stringify
        // (calculate-client.ts:30), so a user who never touches this field sends
        // the identical five-key wire body and the engine's
        // `?? batterySpec.agingFactor` default (engine-ieee485.ts:262) applies.
        agingFactor: Number.isFinite(parsedAging as number)
          ? parsedAging
          : undefined,
        // EBATT-914: only a lithium request carries the LFP-1 figures; undefined
        // is dropped by JSON.stringify, so every other body is unchanged.
        lithium: batteryType === "lithium" ? lithiumInputs.query : undefined,
        // EBATT-441 / ADR-019 (a)(b)(c). Same mechanism as agingFactor above:
        // a blank control yields `undefined`, JSON.stringify drops the key, and
        // the wire body is byte-identical to its pre-EBATT-441 self (spec §3 A).
        endOfDischargeVoltage: optionalVoltage(endOfDischargeVoltage),
        equalizeVoltage: optionalVoltage(equalizeVoltage),
        minOperatingVoltage: optionalVoltage(minOperatingVoltage),
        maxChargeVoltage: optionalVoltage(maxChargeVoltage),
        // EBATT-454: catalogue ids only. `PickerBattery.source` is
        // 'catalog' | 'user' (batteries/schemas.ts:85) and user rows live in
        // `user_batteries` (migrations/0013), which getBatteryById does not read.
        // A user-typed model name carries no catalogue construction class, so
        // omitting the id resolves the aggregate — correct, not a coverage gap.
        // `undefined` (never null) so JSON.stringify drops the key and an
        // unselected calculation sends a byte-identical body, exactly as
        // agingFactor does above.
        batteryId:
          selectedBattery && selectedBattery.source === "catalog"
            ? Number(selectedBattery.id)
            : undefined,
      });

      // EBATT-363: the server-side quota is the enforcement point; the
      // shouldGateCalculation() redirect above is UX only, and a visitor who
      // cleared localStorage bypasses it and lands here instead. This branch
      // MUST stay above the `if (error || !result)` block — a 429 body is
      // success:false, so `error` is non-null and the early-return would
      // otherwise swallow it.
      if (status === 429) {
        setIsCalculating(false);
        window.location.href =
          "/auth/signup?returnTo=" + encodeURIComponent("/tools/ieee-485-battery-sizing");
        return;
      }

      if (error || !result) {
        setWarnings([
          error || "Calculation failed. Please check your load configuration.",
        ]);
        setIsCalculating(false);
        return;
      }

      applyResult(result);
    } catch {
      setWarnings(["An unexpected error occurred. Please try again."]);
    } finally {
      setIsCalculating(false);
    }
    // EBATT-441: the four voltage states are READ inside this callback, so they
    // MUST be listed here. Omitting one ships a stale closure whose control
    // accepts a value that never reaches the request, while every
    // control-presence test still passes.
  }, [loads, batteryType, temperature, designMargin, designMarginError, agingFactor, agingFactorError, loadErrors, systemVoltage, applyResult, endOfDischargeVoltage, equalizeVoltage, minOperatingVoltage, maxChargeVoltage, selectedBattery, lithiumInputs.hasErrors, lithiumInputs.query]);

  // ─── Return ─────────────────────────────────────────────────────────────────

  return {
    // State
    batteryType,
    lithiumInputs,
    lithiumCatalogueFields,
    industry,
    systemVoltage,
    temperature,
    designMargin,
    agingFactor,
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
    expandedSections,
    chartDataUrl,
    isClient,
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
    toggleSection,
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
    getChartDataURL,
    generateLoadProfileData,
    calculateCurrent,
  };
}
