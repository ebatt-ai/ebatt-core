"use client";
/**
 * useDcConfiguratorState — EBATT-305 Sprint 4 (spec §4.4).
 *
 * The DC configurator's single stateful module: form state from
 * defaultFormState(); load-row ops via the Sprint-1 builders; auth via
 * useAuthCheck; the debounced progressive-calculate effect; the recommend
 * flow (POST /recommend). Both consumers — the flattened
 * CosmicDcSystemConfigurator page and the Add Charger drawer — render the
 * shared single-scroll DcConfiguratorStack, so there is no section rail:
 * the 2026-08-14 flatten removed the CalculatorShell stepper and this
 * hook's former sections/currentSectionId/setSection pass-through with it.
 */
import { useEffect, useMemo, useState } from "react";

import { dcSystemCalculateInputSchema } from "@/lib/calculations/shared/dc-system-schemas";
import type { DcSystemDisplayOutputs } from "@/lib/calculations/shared/dc-system-types";
import {
  buildCalculationInput,
  buildRecommendBody,
  defaultFormState,
  setContinuousRow,
  validateForm,
} from "@/lib/dc-systems/configurator-form";
import type {
  DcConfiguratorFormState,
  DcConfiguratorValidation,
  DcLoadFormRow,
  DcRecommendApiResult,
} from "@/lib/dc-systems/configurator-form";
import { useAuthCheck } from "@/hooks/useAuthCheck";

/** Debounce window for the progressive-calculate effect (spec §4.4).
 *  Exported so tests advance fake timers by the named constant (plan D6). */
export const CALCULATE_DEBOUNCE_MS = 400;

export interface DcConfiguratorState {
  form: DcConfiguratorFormState;
  patchForm: (patch: Partial<DcConfiguratorFormState>) => void;
  setLoads: (rows: DcLoadFormRow[]) => void;
  addLoadRow: () => void; // momentary, next numeric id
  removeLoadRow: (id: number) => void; // never removes the continuous row
  markContinuous: (id: number) => void; // setContinuousRow
  validation: DcConfiguratorValidation;
  auth: "loading" | "unauthenticated" | "authenticated"; // useAuthCheck state
  requirement: DcSystemDisplayOutputs | null; // progressive feedback (EBATT-462: carries `warnings`)
  requirementStatus: "idle" | "loading" | "ready" | "error";
  recommendation: DcRecommendApiResult | null;
  recommendStatus: "idle" | "loading" | "ready" | "error";
  errorMessage: string | null; // envelope error message, if any
  runRecommend: () => Promise<void>; // POST /recommend
}

/** Wizard state hook — dormant until Sprint 5 mounts CosmicDcSystemConfigurator.tsx.
 *  EBATT-335 §4.1: accepts an optional prefill override (Partial) merged over
 *  defaultFormState() on mount, so the Add Charger drawer can seed the form
 *  from IEEE 485 state. Backward-compatible — both existing call sites pass
 *  no argument (spreading `undefined` is a no-op). */
export function useDcConfiguratorState(
  initialForm?: Partial<DcConfiguratorFormState>,
): DcConfiguratorState {
  const [form, setForm] = useState<DcConfiguratorFormState>(() => ({
    ...defaultFormState(),
    ...initialForm,
  }));
  const [requirement, setRequirement] = useState<DcSystemDisplayOutputs | null>(null);
  const [requirementStatus, setRequirementStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [recommendation, setRecommendation] = useState<DcRecommendApiResult | null>(null);
  const [recommendStatus, setRecommendStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const { state: auth } = useAuthCheck();

  // Load ops (plan D4) — every op produces new object identity so the
  // debounced calculate effect below refires.
  const patchForm = (patch: Partial<DcConfiguratorFormState>): void =>
    setForm((prev) => ({ ...prev, ...patch }));
  const setLoads = (rows: DcLoadFormRow[]): void =>
    setForm((prev) => ({ ...prev, loads: rows }));
  const addLoadRow = (): void =>
    setForm((prev) => ({
      ...prev,
      loads: [
        ...prev.loads,
        { id: prev.loads.reduce((max, row) => Math.max(max, row.id), 0) + 1, isContinuous: false, powerWatts: "", durationMinutes: "" },
      ],
    }));
  const removeLoadRow = (id: number): void =>
    setForm((prev) => {
      const target = prev.loads.find((row) => row.id === id);
      if (!target || target.isContinuous) return prev;
      return { ...prev, loads: prev.loads.filter((row) => row.id !== id) };
    });
  const markContinuous = (id: number): void =>
    setForm((prev) => ({ ...prev, loads: setContinuousRow(prev.loads, id) }));

  // Derived per render from the shared validator (plan D5).
  const validation = useMemo(() => validateForm(form), [form]);

  // Debounced progressive calculate (spec §4.4 — real code, verbatim).
  useEffect(() => {
    if (auth !== "authenticated") return;
    const calculation = buildCalculationInput(form);
    if (
      calculation === null ||
      !dcSystemCalculateInputSchema.safeParse(calculation).success
    ) {
      setRequirementStatus("idle");
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setRequirementStatus("loading");
      try {
        const res = await fetch("/api/v1/dc-systems/calculate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(calculation),
          signal: controller.signal,
        });
        const json = await res.json();
        if (!res.ok || json?.success !== true) {
          setRequirementStatus("error");
          setErrorMessage(json?.error?.message ?? `Calculation failed (${res.status})`);
          return;
        }
        // EBATT-462 Sprint 4: this cast is a client-side CLAIM about an unvalidated
        // wire payload — it asserts nothing. The runtime never checks that
        // `warnings` arrived, and TypeScript cannot: widening the annotation does
        // not make the field present. What actually checks it is spec §8.A probe A
        // (Sprint 5), which asserts `warnings` in the REAL HTTP response over a
        // Workers preview. Until then the field's presence here is unproven.
        setRequirement(json.result as DcSystemDisplayOutputs);
        setRequirementStatus("ready");
      } catch {
        if (!controller.signal.aborted) setRequirementStatus("error");
      }
    }, CALCULATE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [form, auth]);

  // Recommend flow (plan D3): guarded so the hook is safe standalone.
  const runRecommend = async (): Promise<void> => {
    if (auth !== "authenticated") return;
    if (!validateForm(form).valid) return;
    const body = buildRecommendBody(form);
    if (body === null) return;
    setRecommendStatus("loading");
    try {
      const res = await fetch("/api/v1/dc-systems/recommend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok || json?.success !== true) {
        setRecommendStatus("error");
        setErrorMessage(json?.error?.message ?? `Recommendation failed (${res.status})`);
        return;
      }
      const recommended = json.result as DcRecommendApiResult;
      setRecommendation(recommended);
      // EBATT-357 (row 23): /recommend derives `requirement` from the SAME
      // computeDcSystemDemand(buildCalculationInput(form)) the debounced
      // /calculate effect uses (recommend/route.ts:82, calculate/route.ts:67;
      // buildRecommendBody delegates to buildCalculationInput), so adopting it
      // here is value-identical, not an approximation. It makes `requirement`
      // non-null for every render in which recommendation cards — and therefore
      // the "Request quotes for this DC system" button — exist. Without it a
      // click landing inside the 400 ms CALCULATE_DEBOUNCE_MS window hits the
      // null-requirement guard in CosmicDcSystemConfigurator and posts nothing.
      // The guard is load-bearing, not defensive noise: it stops a malformed or
      // requirement-less response from clobbering an already-ready value.
      if (recommended.requirement) {
        setRequirement(recommended.requirement);
        setRequirementStatus("ready");
      }
      setRecommendStatus("ready");
    } catch {
      setRecommendStatus("error");
      setErrorMessage("Recommendation request failed");
    }
  };

  return {
    form, patchForm, setLoads, addLoadRow, removeLoadRow, markContinuous,
    validation, auth,
    requirement, requirementStatus, recommendation, recommendStatus,
    errorMessage, runRecommend,
  };
}
