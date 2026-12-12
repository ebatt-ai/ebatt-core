"use client";

/**
 * PublisherRankingPreview (EBATT-680 Sprint 6) — how the public recommender
 * ranks the organisation's published rows for a sample requirement. The form
 * is collapsed by default, so the console's first paint adds no table and no
 * fetch. Every form edit clears the held result, and a request-sequence ref
 * drops a response a newer edit or request has superseded.
 */
import { useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  DcRecommendationCards,
  DcRequirementPanel,
} from "@/components/tools/DcRecommendationCards";
import { DcEnvironmentForm } from "@/components/tools/DcEnvironmentForm";
import { DcLoadProfileTable } from "@/components/tools/DcLoadProfileTable";
import {
  buildRecommendBody,
  defaultFormState,
  setContinuousRow,
  validateForm,
  type DcConfiguratorFormState,
  type DcLoadFormRow,
} from "@/lib/dc-systems/configurator-form";
import {
  ownRowSummary,
  postRankingPreview,
  type PublisherRankingView,
} from "@/lib/dc-systems/publisher-console-client";

/** A new momentary row, id = max + 1 (the configurator hook's reducer). */
function withAddedRow(prev: DcConfiguratorFormState): DcConfiguratorFormState {
  const id = prev.loads.reduce((max, row) => Math.max(max, row.id), 0) + 1;
  return {
    ...prev,
    loads: [...prev.loads, { id, isContinuous: false, powerWatts: "", durationMinutes: "" }],
  };
}

/** The continuous row is never removed (the configurator hook's reducer). */
function withoutRow(prev: DcConfiguratorFormState, id: number): DcConfiguratorFormState {
  const target = prev.loads.find((row) => row.id === id);
  if (!target || target.isContinuous) return prev;
  return { ...prev, loads: prev.loads.filter((row) => row.id !== id) };
}

/** Form state, the last result and the guards that keep them in step. */
function useRankingForm() {
  const [form, setForm] = useState<DcConfiguratorFormState>(defaultFormState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<PublisherRankingView | null>(null);
  const seq = useRef(0);
  const validation = useMemo(() => validateForm(form), [form]);

  // A result never describes a form that has since changed (S5 lesson).
  function edit(next: (prev: DcConfiguratorFormState) => DcConfiguratorFormState): void {
    seq.current += 1;
    setForm(next);
    setView(null);
    setError(null);
    setBusy(false);
  }

  const patch = (p: Partial<DcConfiguratorFormState>): void =>
    edit((prev) => ({ ...prev, ...p }));
  const setLoads = (rows: DcLoadFormRow[]): void => edit((prev) => ({ ...prev, loads: rows }));
  const markContinuous = (id: number): void =>
    edit((prev) => ({ ...prev, loads: setContinuousRow(prev.loads, id) }));
  const addRow = (): void => edit(withAddedRow);
  const removeRow = (id: number): void => edit((prev) => withoutRow(prev, id));

  async function run(): Promise<void> {
    const body = buildRecommendBody(form);
    if (body === null || !validation.valid) return;
    const id = ++seq.current;
    setBusy(true);
    setError(null);
    const call = await postRankingPreview(body);
    if (id !== seq.current) return; // a newer edit or request superseded this one
    setBusy(false);
    if (call.ok) {
      setView(call.result);
      setError(null);
    } else {
      setView(null);
      setError(call.message);
    }
  }

  return { form, validation, busy, error, view, patch, setLoads, markContinuous, addRow, removeRow, run };
}

function RankingResult({ view }: { view: PublisherRankingView }): React.ReactElement {
  return (
    <>
      <p data-testid="publisher-ranking-own" className="mt-4 text-sm text-slate-300">
        {ownRowSummary(view)}
      </p>
      <div className="mt-4">
        <DcRequirementPanel requirement={view.requirement} />
      </div>
      <div className="mt-4">
        <DcRecommendationCards result={view} />
      </div>
    </>
  );
}

/** The open body: the sample requirement, the action and its result. */
function RankingForm(): React.ReactElement {
  const {
    form,
    validation,
    busy,
    error,
    view,
    patch,
    setLoads,
    markContinuous,
    addRow,
    removeRow,
    run,
  } = useRankingForm();

  return (
    <div id="publisher-ranking-form" className="mt-4 space-y-4">
      <DcLoadProfileTable
        rows={form.loads}
        onChange={setLoads}
        onMarkContinuous={markContinuous}
        onAddRow={addRow}
        onRemoveRow={removeRow}
        loadErrors={validation.loadErrors}
        aria-label="Sample load profile"
      />
      <DcEnvironmentForm state={form} onChange={patch} envErrors={validation.envErrors} />
      {validation.formError !== null && (
        <p className="text-sm text-red-300">{validation.formError}</p>
      )}
      <Button
        variant="primary"
        size="sm"
        loading={busy}
        disabled={!validation.valid || busy}
        onClick={() => void run()}
      >
        Preview ranking
      </Button>
      {error !== null && (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      )}
      {view !== null && <RankingResult view={view} />}
    </div>
  );
}

export default function PublisherRankingPreview(): React.ReactElement {
  const [open, setOpen] = useState(false);
  return (
    <section
      aria-labelledby="publisher-ranking-heading"
      data-testid="publisher-ranking-preview"
      className="mt-8"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="publisher-ranking-heading" className="text-lg font-semibold">
          Ranking preview
        </h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls="publisher-ranking-form"
          onClick={() => setOpen((value) => !value)}
          className="inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-sm border border-rim-hair bg-surface-raised px-3 py-1.5 font-sans text-sm text-ink transition-colors hover:bg-surface focus-visible:bg-surface focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2"
        >
          {open ? "Close ranking preview" : "Open ranking preview"}
        </button>
      </div>
      <p className="mt-2 text-sm text-slate-400">
        See how the public recommender ranks your published rows for a sample requirement. Rows
        pending review are not ranked. Buyers are not offered them yet.
      </p>
      {open && <RankingForm />}
    </section>
  );
}
