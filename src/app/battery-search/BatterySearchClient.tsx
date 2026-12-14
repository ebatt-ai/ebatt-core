"use client";

/**
 * Battery Search — guided multi-section form with application-context-aware scoring.
 * Form on left, results on right. Auth-gated with amber prompt.
 */
import React, { useState, useCallback, useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";
import { normalizeTerm, suggestTerms } from "@/lib/batteries/normalizer";
import type { TaxonomyTerm } from "@/lib/batteries/taxonomy";
import { useProjectContext } from "@/hooks/useProjectContext";
import { patchSettled } from "@/contexts/ProjectContextProvider";
import {
  hydrateBatterySearchFromProject,
  buildShortlistPatch,
  buildSelectedBatteryPatch,
  type BatterySearchHydration,
} from "@/lib/project-context/calculator-hydrate";
import type { BatterySnapshot, ProjectContextPatch } from "@/lib/project-context/types";
import NextStepCard from "@/components/wizard/NextStepCard";
import { getNextStepFor } from "@/lib/wizard/recommendations";
// EBATT-328 Sprint 4 — visible save chip + shared attach-to-project modal.
import { SaveChip } from "@/components/projects/SaveChip";
import { AttachToProjectModal } from "@/components/projects/AttachToProjectModal";
import { usePendingSave } from "@/hooks/usePendingSave";
import DesignLifeNotice, { type DesignLifeAssessmentView } from "@/components/batteries/DesignLifeNotice";
import type { ExcludedCandidateView } from "@/components/batteries/ExcludedCandidatesPanel";
import DesignLifeRequirementField, {
  toDesignLifeRequirement,
  type DesignLifeStrength,
} from "@/components/batteries/DesignLifeRequirementField";
// EBATT-548 (#1129, #1130): project voltage in the select; bank capacity on the card.
import { voltageOptions } from "./search-form";
import { ResultCard, type CtaState, type RankedBattery } from "./ResultCard";

const APPLICATION_TYPES = [
  { value: "substation", label: "Substation" },
  { value: "telecom", label: "Telecom" },
  { value: "ups", label: "UPS" },
  { value: "industrial", label: "Industrial" },
  { value: "renewable", label: "Renewable Energy" },
] as const;

const CRITICALITY_OPTIONS = [
  { value: "critical", label: "Critical" },
  { value: "essential", label: "Essential" },
  { value: "standard", label: "Standard" },
] as const;

export const CHEMISTRY_OPTIONS = [
  { value: "VRLA", label: "VRLA (Sealed Lead-Acid)" },
  { value: "VLA", label: "VLA (Flooded Lead-Acid)" },
  { value: "LiFePO4", label: "LiFePO4 (Lithium)" },
] as const;

interface FormState {
  applicationType: string;
  criticality: string;
  temperatureMin: string;
  temperatureMax: string;
  systemVoltage: number | "";
  chemistry: string;
  minCapacityAh: string;
  maxCapacityAh: string;
  backupTimeMinutes: string;
  peakCurrentA: string;
  designLifeMinYears: string;
  designLifeStrength: DesignLifeStrength;
  /** EBATT-548 (D-3): the design-life minimum came from the project and is not confirmed here yet. */
  designLifePending: boolean;
}

const INITIAL_FORM: FormState = {
  applicationType: "",
  criticality: "standard",
  temperatureMin: "",
  temperatureMax: "",
  systemVoltage: 125,
  chemistry: "VRLA",
  minCapacityAh: "",
  maxCapacityAh: "",
  backupTimeMinutes: "",
  peakCurrentA: "",
  designLifeMinYears: "",
  designLifeStrength: "soft",
  designLifePending: false,
};

interface AppliedWeights {
  capacityFit: number;
  dischargeRate: number;
  weightEfficiency: number;
  source: string;
}

interface SearchResult {
  recommendation: RankedBattery | null;
  alternatives: RankedBattery[];
  metadata: {
    candidatesEvaluated: number;
    candidatesFiltered: number;
    processingTimeMs: number;
    appliedWeights?: AppliedWeights;
  };
  guidance?: {
    needsCriteria: boolean;
    missing: string[];
    message: string;
  };
  /** Present on a ranked result; absent on the no-systemVoltage guidance return. */
  excluded?: ExcludedCandidateView[];
  /** EBATT-526: present iff the search carried a design-life requirement. */
  designLifeAssessment?: DesignLifeAssessmentView;
}


function SectionHeading({ children }: { children: React.ReactNode }): React.ReactElement {
  return <h3 className="text-sm font-medium text-slate-300 mb-2 mt-4 first:mt-0">{children}</h3>;
}

const INPUT_CLASS = "w-full rounded bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-slate-200 focus:border-blue-500 focus:outline-none";

function NumberInput({ label, value, onChange, placeholder, disabled }: {
  label: string; value: string; onChange: (v: string) => void; placeholder: string; disabled: boolean;
}): React.ReactElement {
  // EBATT-548: associate the label, so every number field has an accessible name.
  const id = React.useId();
  return (
    <div>
      <label htmlFor={id} className="block text-xs text-slate-400 mb-1">{label}</label>
      <input id={id} type="number" value={value} onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder} className={INPUT_CLASS} disabled={disabled} />
    </div>
  );
}

/** EBATT-549 (#1140): a save this page made, and the project it went to. */
type PageSave = { projectId: string; state: "saving" | "saved" | "failed" };

const SHORTLIST_NOT_SAVED = "Couldn't save the shortlist to the project. Please try again.";
const notSavedText = (model: string): string => `${model} was not saved to the project. Please try again.`;

const ACTIONABLE_FIELDS = new Set(["chemistry", "applicationType", "systemVoltage", "temperaturePreset"]);

export default function BatterySearchClient(): React.ReactElement {
  // EBATT-204-Sprint2: replaced useAdminAuth gate with inline /api/auth/check probe.
  // Battery Search is available to every authenticated user (not only admins);
  // anonymous visitors still see the page but the "Use in this project" CTA is disabled.
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/check", { credentials: "include", cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({ authenticated: false }));
        if (!cancelled) setIsAuthenticated(Boolean(body?.authenticated));
      })
      .catch(() => {
        if (!cancelled) setIsAuthenticated(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const { project, patchContext, patchContextDebounced, advanceStage, activate } =
    useProjectContext();
  const [form, setForm] = useState<FormState>(INITIAL_FORM);
  const [hydrated, setHydrated] = useState(false);
  // Local shortlist fallback used when no active project (project === null).
  const [localShortlist, setLocalShortlist] = useState<string[]>([]);
  const [result, setResult] = useState<SearchResult | null>(null);
  // EBATT-548 (#1130): the minimum sent with the search whose cards are on screen.
  const [searchedMinAh, setSearchedMinAh] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [smartQuery, setSmartQuery] = useState("");
  const [resolvedTerms, setResolvedTerms] = useState<Array<{ input: string; canonical: string; field: string }>>([]);
  const [suggestions, setSuggestions] = useState<TaxonomyTerm[]>([]);
  // EBATT-204-Sprint2: inline "Start a project first" banner replaces the old alert().
  const [ctaFeedback, setCtaFeedback] = useState<string | null>(null);
  // EBATT-223 Sprint 3: tracks the battery just locked in so NextStepCard renders.
  const [lockedInBatteryId, setLockedInBatteryId] = useState<string | null>(null);
  // EBATT-549 (#1140): the battery whose "Use in this project" save is in flight, and
  // this page's last shortlist save (keyed to its project, so an attach cannot race it).
  const [selectingBatteryId, setSelectingBatteryId] = useState<string | null>(null);
  const [shortlistSave, setShortlistSave] = useState<PageSave | null>(null);
  // Only the newest shortlist save may report (S1 review appendix item 1): a superseded
  // batch that settles late must not overwrite the newest outcome.
  const shortlistSeq = useRef(0);
  const shortlistSaveHere =
    shortlistSave && shortlistSave.projectId === project?.id ? shortlistSave.state : null;
  const selectionFor = (batteryId: string): "saving" | "saved" | null =>
    selectingBatteryId === batteryId ? "saving" : lockedInBatteryId === batteryId ? "saved" : null;
  // EBATT-328 Sprint 4: save-chip / attach-modal orchestration for both the
  // shortlist "Save shortlist to project" chip and the "Use in this project"
  // no-project path. Both route through the single `pending` instance below.
  const pending = usePendingSave();

  // One-shot hydration from ProjectContext when the active project first resolves.
  useEffect(() => {
    if (hydrated || !project) return;
    const defaults: BatterySearchHydration = {
      applicationType: INITIAL_FORM.applicationType,
      chemistry: INITIAL_FORM.chemistry,
      // BatterySearchHydration.systemVoltage is a plain number; INITIAL_FORM is
      // always 125 but is typed number|"" after EBATT-261, so narrow it here.
      systemVoltage: typeof INITIAL_FORM.systemVoltage === "number" ? INITIAL_FORM.systemVoltage : 125,
      minCapacityAh: INITIAL_FORM.minCapacityAh,
      temperatureMin: INITIAL_FORM.temperatureMin,
      temperatureMax: INITIAL_FORM.temperatureMax,
    };
    const h = hydrateBatterySearchFromProject(project, defaults);
    setForm((prev) => ({
      ...prev,
      applicationType: h.applicationType,
      chemistry: h.chemistry,
      systemVoltage:
        typeof h.systemVoltage === "number"
          ? h.systemVoltage
          : Number(h.systemVoltage) || prev.systemVoltage,
      minCapacityAh: h.minCapacityAh != null ? String(h.minCapacityAh) : prev.minCapacityAh,
      temperatureMin: h.temperatureMin,
      temperatureMax: h.temperatureMax,
      // EBATT-548 (#1129, D-5): the new fields fill only a field the user left blank. A project
      // design life arrives pending: shown, never sent until the user confirms it (D-3).
      backupTimeMinutes: prev.backupTimeMinutes === "" ? (h.backupTimeMinutes ?? "") : prev.backupTimeMinutes,
      ...(prev.designLifeMinYears === "" && h.designLifeMinYears
        ? { designLifeMinYears: h.designLifeMinYears, designLifePending: true }
        : {}),
    }));
    setHydrated(true);
  }, [project, hydrated]);

  const shortlistIds = project ? project.shortlistBatteryIds : localShortlist;

  const handleToggleShortlist = useCallback(
    (batteryId: string): void => {
      const has = shortlistIds.includes(batteryId);
      if (project) {
        const projectId = project.id;
        const seq = ++shortlistSeq.current;
        setShortlistSave({ projectId, state: "saving" });
        patchContextDebounced(
          buildShortlistPatch(project.shortlistBatteryIds, {
            type: has ? "remove" : "add",
            batteryId,
          }),
          (ok) => {
            if (seq !== shortlistSeq.current) return; // superseded by a newer toggle
            setShortlistSave({ projectId, state: ok ? "saved" : "failed" });
            if (!ok) setCtaFeedback(SHORTLIST_NOT_SAVED);
          },
        );
      } else {
        setLocalShortlist((prev) =>
          has ? prev.filter((id) => id !== batteryId) : [...prev, batteryId].slice(0, 64),
        );
      }
    },
    [project, patchContextDebounced, shortlistIds],
  );

  // EBATT-328 Sprint 4 — B1-safe explicit-id persist. Threads the resolved
  // projectId straight into a plain PATCH (mirroring the provider's private
  // apiFetch shape: credentials, JSON header, {success,result} envelope) and
  // NEVER goes through patchContext, whose `project` closure is still null in
  // the tick right after attach (the Sprint-3 B1 hazard). On success it calls
  // activate(projectId) so the in-memory project — hence shortlistIds — reflects
  // the write. The caller records the save outcome (EBATT-549).
  const persistToProject = useCallback(
    async (projectId: string, patch: ProjectContextPatch): Promise<boolean> => {
      try {
        const res = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
          method: "PATCH",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(patch),
        });
        const json = (await res.json().catch(() => null)) as { success?: boolean } | null;
        if (res.ok && json?.success) {
          await activate(projectId);
          return true;
        }
        return false;
      } catch {
        return false;
      }
    },
    [activate],
  );

  // EBATT-328 Sprint 4 — migrate a pre-attach LOCAL shortlist into the freshly
  // attached project as ONE coalesced patch (not a per-id loop — the spec's
  // sample loops buildShortlistPatch([], …) which overwrites down to the last
  // id). Overwrite (not union) is correct for the dominant new/empty-project
  // flow; the rarer attach-to-existing-shortlist union is a documented
  // low-severity follow-up (must NOT be "fixed" with a B1-reopening patchContext
  // path). Empty local shortlist → just activate; nothing was written, so the
  // chip claims nothing (EBATT-549).
  const migrateShortlist = useCallback(
    async (projectId: string): Promise<void> => {
      const ids = localShortlist.slice(0, 64);
      if (ids.length === 0) {
        await activate(projectId);
        return;
      }
      const ok = await persistToProject(projectId, { shortlistBatteryIds: ids });
      if (ok) {
        setLocalShortlist([]);
        shortlistSeq.current += 1; // a pending project-toggle callback must not overwrite this
        setShortlistSave({ projectId, state: "saved" });
      } else setCtaFeedback(SHORTLIST_NOT_SAVED);
    },
    [localShortlist, activate, persistToProject],
  );

  const handleUseInProject = useCallback(
    async (item: RankedBattery): Promise<void> => {
      const batteryId = String(item.battery.id);
      // EBATT-248 Sprint 2: freeze catalog facts at selection time so BOM and
      // drawings don't drift against later catalog edits.
      const snapshot: BatterySnapshot = {
        batteryId,
        model: item.battery.model_name,
        manufacturer: item.battery.manufacturer,
        chemistry: item.battery.chemistry,
        blockVoltageV: item.battery.nominal_voltage,
        cellCount: item.battery.cell_count,
        capacityAh: item.battery.nominal_capacity_ah,
        dimensionsMm: {
          lengthMm: item.battery.dimensions.length_mm,
          widthMm: item.battery.dimensions.width_mm,
          heightMm: item.battery.dimensions.height_mm,
        },
        weightKg: item.battery.weight_kg,
        capturedAt: new Date().toISOString(),
      };
      const configuration = {
        cellsInSeries: item.configuration.cellsInSeries,
        stringsInParallel: item.configuration.stringsInParallel,
        totalUnits: item.configuration.totalUnits,
      };

      // EBATT-328 Sprint 4 — no active project: open the shared attach modal
      // instead of the old "Start a project first" dead-end, and persist the
      // frozen selection against the RESOLVED id (never patchContext — B1).
      // We persist ONLY selectedBattery: we lack the freshly-attached project's
      // real stage here, and folding a literal stage:5 into the PATCH could
      // regress a project already past stage 5. Stage advances on the next
      // in-project interaction (documented low-severity follow-up).
      if (!project) {
        pending.requestSave(async (projectId) => {
          const patch = buildSelectedBatteryPatch({
            batteryId,
            priorStage: 1,
            configuration,
            snapshot,
          });
          const ok = await persistToProject(projectId, {
            selectedBattery: patch.selectedBattery,
          });
          if (ok) setLockedInBatteryId(batteryId);
          else setCtaFeedback(notSavedText(item.battery.model_name));
        });
        return;
      }

      const patch = buildSelectedBatteryPatch({
        batteryId,
        priorStage: project.stage,
        configuration,
        snapshot,
      });
      setSelectingBatteryId(batteryId);
      const saved = await patchSettled(patchContext, patch);
      setSelectingBatteryId(null);
      if (!saved) {
        setCtaFeedback(notSavedText(item.battery.model_name));
        return;
      }
      setCtaFeedback(null);
      setLockedInBatteryId(batteryId);
      // EBATT-223 Sprint 3: explicit advance(5) — idempotent (provider's
      // Math.max early-return makes this a no-op when patch already advanced
      // the local stage). Belt-and-suspenders for tester visibility.
      await advanceStage(5);
    },
    [project, patchContext, advanceStage, pending, persistToProject],
  );

  const updateField = useCallback((field: keyof FormState, value: string | number): void => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, []);

  const handleSmartQueryChange = useCallback((value: string): void => {
    setSmartQuery(value);
    if (value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const raw = suggestTerms(value.trim(), 10);
    setSuggestions(
      raw.filter((s) => s.mapTo && ACTIONABLE_FIELDS.has(s.mapTo.field)).slice(0, 5),
    );
  }, []);

  const applySmartTerm = useCallback((term: TaxonomyTerm): void => {
    if (!term.mapTo) return;
    const { field, value } = term.mapTo;
    if (field === "chemistry") {
      setForm((prev) => ({ ...prev, chemistry: value }));
    } else if (field === "applicationType") {
      setForm((prev) => ({ ...prev, applicationType: value }));
    } else if (field === "systemVoltage") {
      setForm((prev) => ({ ...prev, systemVoltage: Number(value) }));
    } else if (field === "temperaturePreset") {
      if (value === "hot") {
        setForm((prev) => ({ ...prev, temperatureMin: "35", temperatureMax: "55" }));
      } else if (value === "cold") {
        setForm((prev) => ({ ...prev, temperatureMin: "-40", temperatureMax: "5" }));
      }
    }
    setResolvedTerms((prev) => {
      const filtered = prev.filter((r) => r.field !== field);
      return [...filtered, { input: smartQuery.trim(), canonical: term.canonical, field }];
    });
    setSmartQuery("");
    setSuggestions([]);
  }, [smartQuery]);

  const handleSmartKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === "Enter" && smartQuery.trim()) {
      e.preventDefault();
      const norm = normalizeTerm(smartQuery.trim());
      if (norm.matched && norm.mapTo) {
        const term: TaxonomyTerm = {
          canonical: norm.canonical,
          category: norm.category as TaxonomyTerm["category"],
          aliases: [],
          description: "",
          mapTo: norm.mapTo,
        };
        applySmartTerm(term);
      }
    }
  }, [smartQuery, applySmartTerm]);

  const handleSearch = useCallback(async (): Promise<void> => {
    setError(null);
    setLoading(true);
    setResult(null);

    try {
      const body: Record<string, unknown> = {
        systemVoltage: typeof form.systemVoltage === "number" ? form.systemVoltage : undefined,
        chemistry: form.chemistry || undefined,
        applicationType: form.applicationType || undefined,
        criticality: form.criticality || undefined,
        temperatureMin: form.temperatureMin ? Number(form.temperatureMin) : undefined,
        temperatureMax: form.temperatureMax ? Number(form.temperatureMax) : undefined,
        minCapacityAh: form.minCapacityAh ? Number(form.minCapacityAh) : undefined,
        maxCapacityAh: form.maxCapacityAh ? Number(form.maxCapacityAh) : undefined,
        dischargeTimeMinutes: form.backupTimeMinutes ? Number(form.backupTimeMinutes) : undefined,
        peakCurrentA: form.peakCurrentA ? Number(form.peakCurrentA) : undefined,
        // EBATT-548 (D-3): a pending project value is not a user-confirmed requirement (ADR-0009 guard 1).
        designLifeRequirement: form.designLifePending
          ? undefined
          : toDesignLifeRequirement(form.designLifeMinYears, form.designLifeStrength),
      };

      // Remove undefined values
      for (const key of Object.keys(body)) {
        if (body[key] === undefined) delete body[key];
      }

      const res = await fetch("/api/v1/batteries/search/advanced", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
        cache: "no-store",
      });

      if (res.status === 401) {
        setError("Session expired. Please log in again.");
        return;
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Search failed (${res.status})`);
      }

      const data = await res.json();
      if (!data.success || !data.result) {
        throw new Error(data.error?.message ?? "No results returned");
      }
      // Set with the result, from what was sent (not the live form), so edits do not relabel old cards.
      setSearchedMinAh(typeof body.minCapacityAh === "number" ? body.minCapacityAh : null);
      setResult(data.result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Search failed");
    } finally {
      setLoading(false);
    }
  }, [form]);

  // Treat the null (loading) state as "not yet authenticated" so interactive
  // controls gated by isAuthenticated stay disabled until the probe resolves —
  // matches the previous useAdminAuth loading window.
  const isAuthedResolved = isAuthenticated === true;
  // EBATT-328 Sprint 4 — the "Use in this project" CTA is now ENABLED for any
  // authenticated user, with or without an active project: the no-project click
  // opens the shared attach modal instead of the old "Start a project first"
  // disabled dead-end. (Previously `startProject` disabled the button, which
  // made handleUseInProject's no-project branch unreachable — that dead-end is
  // exactly what this sprint removes, so the button must be clickable to deliver
  // it.) "signIn" (unauthenticated) stays disabled.
  const ctaState: CtaState = isAuthedResolved ? "enabled" : "signIn";

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-6">
          <h1 className="text-2xl font-bold text-white">Battery Search</h1>
          <p className="text-slate-400 text-sm mt-1">
            Find the right battery for your application with context-aware scoring
          </p>
        </div>

        {ctaFeedback && (
          <div
            role="status"
            aria-live="polite"
            className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex items-start justify-between"
          >
            <span>{ctaFeedback}</span>
            <button
              type="button"
              onClick={() => setCtaFeedback(null)}
              className="ml-3 text-amber-200/70 hover:text-amber-200"
              aria-label="Dismiss"
            >
              ×
            </button>
          </div>
        )}

        {/* EBATT-549 (#1140): the chip reports this page's own shortlist save, never
            Boolean(project). With a project and no save yet there is nothing to report;
            without one, a local shortlist offers the attach CTA (EBATT-328 Sprint 4). */}
        {((!project && localShortlist.length > 0) ||
          shortlistSaveHere === "saving" ||
          shortlistSaveHere === "saved") && (
          <div className="mb-4">
            <SaveChip
              saved={shortlistSaveHere === "saved"}
              saving={shortlistSaveHere === "saving"}
              projectName={project?.name ?? null}
              projectId={project?.id ?? null}
              saveLabel="Save shortlist to project"
              onSave={() =>
                pending.requestSave((projectId) => migrateShortlist(projectId))
              }
              testId="shortlist-save-chip"
            />
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left: Search Form */}
          <div className="lg:col-span-1">
            <div className="rounded-lg border border-slate-700 bg-slate-900 p-4">
              {/* Smart search input */}
              <div className="mb-4 relative">
                <label className="block text-xs text-slate-400 mb-1">Quick Search</label>
                <input
                  type="text"
                  value={smartQuery}
                  onChange={(e) => handleSmartQueryChange(e.target.value)}
                  onKeyDown={handleSmartKeyDown}
                  placeholder='Try "AGM", "data center", "solar"...'
                  className={INPUT_CLASS}
                />
                {suggestions.length > 0 && (
                  <div className="absolute z-10 w-full mt-1 rounded-lg border border-slate-600 bg-slate-800 shadow-lg max-h-48 overflow-y-auto">
                    {suggestions.map((s) => (
                      <button
                        key={`${s.category}-${s.canonical}`}
                        onClick={() => applySmartTerm(s)}
                        className="w-full text-left px-3 py-2 text-sm hover:bg-slate-700 transition-colors border-b border-slate-700 last:border-b-0 flex items-center justify-between"
                      >
                        <span>
                          <span className="text-slate-200 font-medium">{s.canonical}</span>
                          {s.mapTo && (
                            <span className="text-blue-400 text-xs ml-1">&rarr; {s.mapTo.value}</span>
                          )}
                        </span>
                        <span className="text-xs text-slate-500 bg-slate-700/50 rounded px-1.5 py-0.5 ml-2 shrink-0">
                          {s.category.replace(/_/g, " ")}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {resolvedTerms.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {resolvedTerms.map((r) => (
                      <span key={r.field} className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 border border-blue-500/30 px-2 py-0.5 text-xs text-blue-300">
                        {r.input} &rarr; {r.canonical}
                        <button
                          onClick={() => setResolvedTerms((prev) => prev.filter((p) => p.field !== r.field))}
                          className="text-blue-400 hover:text-blue-200 ml-0.5"
                        >&times;</button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <SectionHeading>Application Context</SectionHeading>
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Application Type</label>
                  <select
                    value={form.applicationType}
                    onChange={(e) => updateField("applicationType", e.target.value)}
                    className={INPUT_CLASS}
                  >
                    <option value="">Any / General</option>
                    {APPLICATION_TYPES.map((t) => (
                      <option key={t.value} value={t.value}>{t.label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Criticality</label>
                  <div className="flex gap-2">
                    {CRITICALITY_OPTIONS.map((c) => (
                      <button
                        key={c.value}
                        onClick={() => updateField("criticality", c.value)}
                        className={`flex-1 rounded px-2 py-1.5 text-xs font-medium transition-colors ${
                          form.criticality === c.value
                            ? "bg-blue-600 text-white"
                            : "bg-slate-800 text-slate-400 hover:bg-slate-700"
                        }`}
                          >
                        {c.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <SectionHeading>Environment</SectionHeading>
              <div className="grid grid-cols-2 gap-3">
                <NumberInput label="Min Temp (°C)" value={form.temperatureMin}
                  onChange={(v) => updateField("temperatureMin", v)} placeholder="-20" disabled={!isAuthenticated} />
                <NumberInput label="Max Temp (°C)" value={form.temperatureMax}
                  onChange={(v) => updateField("temperatureMax", v)} placeholder="40" disabled={!isAuthenticated} />
              </div>

              <SectionHeading>Design life requirement (optional)</SectionHeading>
              <DesignLifeRequirementField
                minimumYears={form.designLifeMinYears}
                strength={form.designLifeStrength}
                pendingFromProject={form.designLifePending}
                onMinimumYearsChange={(v) => setForm((prev) => ({ ...prev, designLifeMinYears: v, designLifePending: false }))}
                onStrengthChange={(s) => setForm((prev) => ({ ...prev, designLifeStrength: s, designLifePending: false }))}
                disabled={!isAuthenticated}
                inputClassName={INPUT_CLASS}
              />

              <SectionHeading>Technical Parameters</SectionHeading>
              <div className="space-y-3">
                <div>
                  <label htmlFor="battery-search-voltage" className="block text-xs text-slate-400 mb-1">System Voltage</label>
                  <select
                    id="battery-search-voltage"
                    value={form.systemVoltage}
                    onChange={(e) =>
                      updateField("systemVoltage", e.target.value === "" ? "" : Number(e.target.value))
                    }
                    className={INPUT_CLASS}
                  >
                    <option value="">Any / not sure yet</option>
                    {voltageOptions(form.systemVoltage, project?.systemVoltageV).map((v) => (
                      <option key={v} value={v}>{v}V</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Chemistry</label>
                  <select
                    value={form.chemistry}
                    onChange={(e) => updateField("chemistry", e.target.value)}
                    className={INPUT_CLASS}
                  >
                    {CHEMISTRY_OPTIONS.map((c) => (
                      <option key={c.value} value={c.value}>{c.label}</option>
                    ))}
                    {form.chemistry === "NiCd" && (
                      <option value="NiCd" disabled>NiCd (no longer offered)</option>
                    )}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <NumberInput label="Min Capacity (Ah)" value={form.minCapacityAh}
                    onChange={(v) => updateField("minCapacityAh", v)} placeholder="100" disabled={!isAuthenticated} />
                  <NumberInput label="Max Capacity (Ah)" value={form.maxCapacityAh}
                    onChange={(v) => updateField("maxCapacityAh", v)} placeholder="500" disabled={!isAuthenticated} />
                </div>
                <NumberInput label="Backup Time (minutes)" value={form.backupTimeMinutes}
                  onChange={(v) => updateField("backupTimeMinutes", v)} placeholder="480" disabled={!isAuthenticated} />
                <NumberInput label="Peak Current (A)" value={form.peakCurrentA}
                  onChange={(v) => updateField("peakCurrentA", v)} placeholder="Optional" disabled={!isAuthenticated} />
              </div>

              <button
                onClick={handleSearch}
                disabled={loading}
                className="mt-4 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? "Searching..." : "Search Batteries"}
              </button>
            </div>
          </div>

          {/* Right: Results */}
          <div className="lg:col-span-2">
            {error && (
              <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 mb-4">
                <p className="text-red-300 text-sm">{error}</p>
              </div>
            )}

            {!result && !loading && !error && (
              <div className="rounded-lg border border-slate-700 bg-slate-900 p-8 text-center">
                <p className="text-slate-400">
                  Configure your search criteria and click Search to find matching batteries.
                </p>
              </div>
            )}

            {loading && (
              <div className="rounded-lg border border-slate-700 bg-slate-900 p-8 flex items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400 mr-2" />
                <span className="text-slate-400">Searching and scoring batteries...</span>
              </div>
            )}

            {result && (
              <div className="space-y-4">
                {/* Applied weights info */}
                {result.metadata.appliedWeights && (
                  <div className="rounded-lg border border-slate-700 bg-slate-900 p-3">
                    <div className="text-xs font-medium text-slate-400 mb-1">
                      Weight Profile: {result.metadata.appliedWeights.source}
                    </div>
                    <div className="flex gap-4 text-xs text-slate-500">
                      <span>Capacity: {(result.metadata.appliedWeights.capacityFit * 100).toFixed(0)}%</span>
                      <span>Discharge: {(result.metadata.appliedWeights.dischargeRate * 100).toFixed(0)}%</span>
                      <span>Weight: {(result.metadata.appliedWeights.weightEfficiency * 100).toFixed(0)}%</span>
                    </div>
                  </div>
                )}

                {/* EBATT-526: what a design-life requirement did, above the results it shaped. */}
                <DesignLifeNotice assessment={result.designLifeAssessment} excluded={result.excluded ?? []} />

                {/* Top recommendation (or guidance hint for under-specified queries) */}
                {result.guidance?.needsCriteria ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-200"
                  >
                    {result.guidance.message}
                  </div>
                ) : result.recommendation ? (
                  <ResultCard
                    item={result.recommendation}
                    isTop
                    isShortlisted={shortlistIds.includes(String(result.recommendation.battery.id))}
                    onToggleShortlist={handleToggleShortlist}
                    onUseInProject={handleUseInProject}
                    ctaState={ctaState}
                    minimumAh={searchedMinAh}
                    selection={selectionFor(String(result.recommendation.battery.id))}
                  />
                ) : (
                  <div className="rounded-lg border border-slate-700 bg-slate-900 p-4">
                    <p className="text-slate-400 text-sm">No matching batteries found.</p>
                  </div>
                )}

                {/* Alternatives */}
                {!result.guidance?.needsCriteria && result.alternatives.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-medium text-slate-400">
                      {result.alternatives.length} alternative{result.alternatives.length !== 1 ? "s" : ""}
                    </h3>
                    {result.alternatives.map((alt, i) => (
                      <ResultCard
                        key={i}
                        item={alt}
                        isShortlisted={shortlistIds.includes(String(alt.battery.id))}
                        onToggleShortlist={handleToggleShortlist}
                        onUseInProject={handleUseInProject}
                        ctaState={ctaState}
                        minimumAh={searchedMinAh}
                        selection={selectionFor(String(alt.battery.id))}
                      />
                    ))}
                  </div>
                )}

                {/* Search stats */}
                {!result.guidance?.needsCriteria && (
                  <div className="text-xs text-slate-500">
                    {result.metadata.candidatesFiltered} of {result.metadata.candidatesEvaluated} batteries matched
                    &middot; {result.metadata.processingTimeMs}ms
                  </div>
                )}
              </div>
            )}

            {/* EBATT-223 Sprint 3: NextStepCard after lock-in. */}
            {lockedInBatteryId && project ? (() => {
              const next = getNextStepFor(
                project.id,
                Math.max(project.stage, 5),
                project.ieee485Result != null,
                project.h2VentResult != null,
                true,
                project.roomDimensions?.lengthM != null,
                project.h2ZoneResult != null,
              );
              return next ? (
                <NextStepCard
                  projectId={project.id}
                  fromStage={5}
                  recommendedNext={next.recommendedNext}
                  alsoOption={next.alsoOption}
                />
              ) : null;
            })() : null}
          </div>
        </div>

        {/* EBATT-328 Sprint 4 — single page-level attach modal. Both the
            shortlist chip and the "Use in this project" no-project path route
            through the one `pending` instance, so one modal serves both. Guarded
            on `pending.attachOpen` so the modal's throwing useProjectContext()
            only mounts when an authenticated user has actually opened it. */}
        {pending.attachOpen && (
          <AttachToProjectModal
            open={pending.attachOpen}
            onClose={() => pending.cancelAttach()}
            onAttached={pending.resolveAttach}
          />
        )}
      </div>
    </div>
  );
}
