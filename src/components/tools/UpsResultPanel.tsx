import type { UpsFactor, UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";

/** The response's own source mark; the panel never keeps form state for it. */
export function factorSourceLabel(factor: UpsFactor): string {
  return factor.source === "default" ? "default" : "entered";
}

export function UpsResultPanel({ result }: { result: UpsSizingResult }) {
  const row = result.tableEntry;
  return (
    <section
      data-testid="ups-result-panel"
      className="space-y-3 rounded-lg border border-slate-800 bg-slate-950/60 p-4"
    >
      <p className="text-lg font-semibold text-white">{result.modules} modules</p>
      <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
        <div>
          <dt className="text-slate-400">Printed row</dt>
          <dd className="text-slate-100">
            {row.durationMinutes} min to {row.endVoltageV} V — {row.valueW} W at{" "}
            {row.temperatureC} °C, {row.lifeBasis}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Module power at end of life</dt>
          <dd className="text-slate-100">{result.modulePowerAtEndOfLifeW} W</dd>
        </div>
        <div>
          <dt className="text-slate-400">Design margin</dt>
          <dd className="text-slate-100">
            {result.factors.designMargin.value} ({factorSourceLabel(result.factors.designMargin)})
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">End-of-life fraction</dt>
          <dd className="text-slate-100">
            {result.factors.endOfLifeFraction.value} (
            {factorSourceLabel(result.factors.endOfLifeFraction)})
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Discharge window</dt>
          <dd className="text-slate-100">
            {result.temperatureBasis.windowCheck === "ok"
              ? "checked against the stored bounds"
              : "not checked — a discharge-temperature bound is not stored"}
          </dd>
        </div>
        <div>
          <dt className="text-slate-400">Method</dt>
          <dd className="text-slate-100">{result.methodVersion}</dd>
        </div>
      </dl>
      <p className="text-xs text-amber-200/90">{result.provisional}</p>
    </section>
  );
}
