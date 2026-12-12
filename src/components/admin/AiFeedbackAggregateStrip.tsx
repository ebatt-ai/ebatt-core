"use client";

/**
 * Presentational aggregate strip for the admin AI-feedback tab (EBATT-480 /
 * program assistant-feedback-capture P05, Sprint 5).
 *
 * Renders the four `AdminFeedbackAggregate` breakdowns as up/down count blocks.
 * No fetching, no state — `AiFeedbackTab` owns loading, error and the request.
 * Split out of the container so neither file approaches the 300-line file limit
 * in `.claude/rules/quality-gates.md`, and so the §2.4 manufacturer empty state
 * is testable without mocking two fetches.
 *
 * TYPE-ONLY import below is load-bearing, not style: `admin-feedback-queries.ts`
 * runtime-imports `extractTextFromContent` from `./chat-store`, which
 * runtime-imports `generateText` from the `ai` package. A VALUE import here
 * would pull the Vercel AI SDK and the Anthropic provider into the admin client
 * bundle. `import type` is erased at compile time and costs nothing.
 */
import React from "react";
import type { AdminFeedbackAggregate } from "@/lib/ai/admin-feedback-queries";

/**
 * Client-side mirror of `AGGREGATE_ROW_CAP` (`admin-feedback-queries.ts:67`),
 * which bounds both the aggregate scan and the export-truncation header. It is
 * re-declared rather than imported for the bundle reason in this file's header
 * comment; `src/__tests__/components/ai-feedback-tab.test.tsx` value-imports the
 * server constant and asserts the two are equal, so they cannot drift.
 *
 * Homed here (not in `AiFeedbackTab`) because `AiFeedbackTab` imports this
 * module — the reverse direction would be a cycle.
 */
export const ADMIN_FEEDBACK_ROW_CAP = 10_000;

interface CountRow {
  label: string;
  up: number;
  down: number;
}

function CountBlock({ title, rows }: { title: string; rows: CountRow[] }): React.ReactElement {
  return (
    <div className="bg-slate-900 border border-slate-700 rounded-lg p-3">
      <h4 className="text-xs uppercase tracking-wide text-slate-400 mb-2">{title}</h4>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">No data</p>
      ) : (
        <ul className="space-y-1">
          {rows.map((r) => (
            <li key={r.label} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-100 truncate">{r.label}</span>
              <span className="text-cyan-300 whitespace-nowrap">
                👍 {r.up} · 👎 {r.down}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function AiFeedbackAggregateStrip({
  aggregate,
  manufacturerFiltered,
}: {
  aggregate: AdminFeedbackAggregate | null;
  /**
   * Whether the aggregate was produced with a manufacturer filter active, i.e.
   * by `aggregateAdminFeedback`'s SLOW path. Load-bearing for the truncation
   * notice, not cosmetic: `truncated` is derived from the capped manufacturer
   * scan on BOTH paths (`admin-feedback-queries.ts:486,513`), but only on the
   * slow path does that scan feed every bucket. On the fast path
   * `byWeek`/`byQualifier`/`byModel`/`totals` come from an uncapped `GROUP BY`
   * (:489-502) and are COMPLETE — as the `AdminFeedbackAggregate` doc states at
   * :338-342. Without this flag the notice would tell an admin looking at a
   * correct "Totals: 43,201 votes" that it describes only 10,000.
   */
  manufacturerFiltered: boolean;
}): React.ReactElement | null {
  // The container owns loading and error; nothing to say without data.
  if (aggregate === null) return null;

  const weekRows: CountRow[] = aggregate.byWeek.map((w) => ({
    label: w.week,
    up: w.up,
    down: w.down,
  }));
  const qualifierRows: CountRow[] = aggregate.byQualifier.map((q) => ({
    label: q.qualifier === "none" ? "no qualifier" : q.qualifier,
    up: q.up,
    down: q.down,
  }));
  const modelRows: CountRow[] = aggregate.byModel.map((m) => ({
    label: m.modelId === "unknown" ? "unknown model" : m.modelId,
    up: m.up,
    down: m.down,
  }));
  const manufacturerRows: CountRow[] = aggregate.byManufacturer.map((m) => ({
    label: m.manufacturer,
    up: m.up,
    down: m.down,
  }));

  return (
    <section className="space-y-3">
      <div className="text-sm text-slate-400">
        Totals:{" "}
        <span className="text-slate-100 font-medium">{aggregate.totals.rows}</span> votes (
        {aggregate.totals.up} up, {aggregate.totals.down} down)
      </div>

      {/* Scope the claim to the path that produced it — see the
          `manufacturerFiltered` prop doc. Saying "these counts" on the fast
          path would contradict the complete totals rendered directly above. */}
      {aggregate.truncated &&
        (manufacturerFiltered ? (
          <div className="bg-amber-900/30 border border-amber-600/40 rounded-lg p-3 text-amber-200 text-sm">
            Aggregate scan was capped: with a manufacturer filter active, every count
            here describes only the newest{" "}
            {ADMIN_FEEDBACK_ROW_CAP.toLocaleString("en-US")} votes, not the full history.
          </div>
        ) : (
          <div className="bg-amber-900/30 border border-amber-600/40 rounded-lg p-3 text-amber-200 text-sm">
            Manufacturer scan was capped: the By-manufacturer counts below describe only
            the newest {ADMIN_FEEDBACK_ROW_CAP.toLocaleString("en-US")} votes. The
            totals, week, qualifier and model counts are complete.
          </div>
        ))}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <CountBlock title="By week" rows={weekRows} />
        <CountBlock title="By qualifier" rows={qualifierRows} />
        <CountBlock title="By model" rows={modelRows} />
        {/* Spec §2.4: an empty manufacturer list means the signal was never
            recorded, which is NOT the same as every manufacturer scoring zero.
            Say so in words rather than rendering a zero-filled list. */}
        {manufacturerRows.length === 0 ? (
          <div className="bg-slate-900 border border-slate-700 rounded-lg p-3">
            <h4 className="text-xs uppercase tracking-wide text-slate-400 mb-2">
              By manufacturer
            </h4>
            <p className="text-sm text-slate-500">no manufacturer attribution recorded yet</p>
          </div>
        ) : (
          <CountBlock title="By manufacturer" rows={manufacturerRows} />
        )}
      </div>
    </section>
  );
}
