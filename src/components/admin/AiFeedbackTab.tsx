"use client";

/**
 * Admin AI-feedback tab (EBATT-480 / program assistant-feedback-capture P05,
 * Sprint 5). Self-fetching, no props — mirrors `ExpertRequestsAdmin`.
 *
 * Reads the three routes shipped in Sprints 3-4:
 *   GET /api/v1/admin/ai-feedback            → { rows, pagination }
 *   GET /api/v1/admin/ai-feedback/aggregate  → AdminFeedbackAggregate
 *   GET /api/v1/admin/ai-feedback/export     → CSV (plain <a> navigation)
 *
 * TWO CONSTRAINTS THAT LOOK COSMETIC AND ARE NOT:
 *
 * 1. Every import from `@/lib/ai/admin-feedback-queries` MUST be `import type`.
 *    That module runtime-imports `extractTextFromContent` from `./chat-store`,
 *    which runtime-imports `generateText` from the `ai` package — so a value
 *    import here drags the Vercel AI SDK and the Anthropic provider into the
 *    admin client bundle. The tab registry (`admin-tabs.tsx`) imports its tabs
 *    eagerly, so that cost would not be code-split away. Guarded by a test.
 *
 * 2. Date filters are sent as unix SECONDS, never as the raw `YYYY-MM-DD`
 *    string. `admin-feedback-filters.ts:29` parses bounds with
 *    `parseInt(raw, 10)`, and `parseInt("2026-09-01", 10)` is `2026` — finite,
 *    therefore ACCEPTED, as a bound of 1970-01-01. The admin would see zero rows
 *    and conclude there is no feedback; nothing 400s and nothing logs.
 */
import React, { useCallback, useEffect, useState } from "react";
import type {
  AdminFeedbackAggregate,
  AdminFeedbackPage,
  AdminFeedbackView,
} from "@/lib/ai/admin-feedback-queries";
import AiFeedbackAggregateStrip, {
  ADMIN_FEEDBACK_ROW_CAP,
} from "./AiFeedbackAggregateStrip";
import AiFeedbackFilterBar, {
  EMPTY_FILTERS,
  type AiFeedbackFilterValues,
} from "./AiFeedbackFilterBar";

/** Mirrors the list route's DEFAULT_PAGE_SIZE (`admin-feedback-filters.ts:20`). */
const PAGE_SIZE = 20;

const MS_PER_SECOND = 1000;

/**
 * `timeZone: "UTC"` is load-bearing, not a default: `created_at` is
 * `unixepoch()` and the From/To bounds are UTC day boundaries
 * (`toUnixEndOfDay`). Rendering in the browser's zone made the table disagree
 * with its own filter — at UTC+2 a row at 2026-09-01T23:30Z is included by
 * `to=2026-09-01` yet displayed as "Sep 2", which reads as a filter bug.
 */
const formatDate = (ts: number): string =>
  new Date(ts * MS_PER_SECOND).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });

/** `YYYY-MM-DD` → inclusive UTC start-of-day in unix seconds, or undefined. */
function toUnixStartOfDay(d: string): number | undefined {
  const ms = Date.parse(`${d}T00:00:00Z`);
  return Number.isNaN(ms) ? undefined : Math.floor(ms / MS_PER_SECOND);
}

/**
 * `YYYY-MM-DD` → inclusive UTC END-of-day in unix seconds, or undefined.
 * End-of-day is load-bearing: the SQL bound is `f.created_at <= ?`, so a
 * start-of-day `to` would silently exclude every row recorded on the very day
 * the admin selected. UTC because `created_at` is `unixepoch()`.
 */
function toUnixEndOfDay(d: string): number | undefined {
  const ms = Date.parse(`${d}T23:59:59Z`);
  return Number.isNaN(ms) ? undefined : Math.floor(ms / MS_PER_SECOND);
}

type Pagination = AdminFeedbackPage["pagination"];

export default function AiFeedbackTab(): React.ReactElement {
  const [rows, setRows] = useState<AdminFeedbackView[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [aggregate, setAggregate] = useState<AdminFeedbackAggregate | null>(null);
  /**
   * Whether the aggregate now on screen was fetched WITH a manufacturer filter.
   * Captured when that response lands, never read from live filter state: the
   * strip is not gated on `loading`, so a live flag would describe the incoming
   * filters over the still-displayed previous aggregate.
   */
  const [aggregateManufacturerFiltered, setAggregateManufacturerFiltered] = useState(false);
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<AiFeedbackFilterValues>(EMPTY_FILTERS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /** Any filter edit returns to page 1 — page 3 of the old filter is not a
   *  meaningful position in the new result set. */
  const applyFilters = (patch: Partial<AiFeedbackFilterValues>): void => {
    setPage(1);
    setFilters((f) => ({ ...f, ...patch }));
  };

  /**
   * The one place a filter becomes a query string — the client-side counterpart
   * of the server's `parseAdminFeedbackFilters`. List, aggregate and export all
   * build on this, so they cannot disagree about what a filter means. Paging is
   * NOT included: the aggregate and export routes ignore it.
   */
  const buildParams = useCallback((): URLSearchParams => {
    const qs = new URLSearchParams();
    const fromSec = filters.from ? toUnixStartOfDay(filters.from) : undefined;
    const toSec = filters.to ? toUnixEndOfDay(filters.to) : undefined;
    if (fromSec !== undefined) qs.set("from", String(fromSec));
    if (toSec !== undefined) qs.set("to", String(toSec));
    if (filters.vote) qs.set("vote", filters.vote);
    if (filters.qualifier) qs.set("qualifier", filters.qualifier);
    if (filters.manufacturer.trim()) qs.set("manufacturer", filters.manufacturer.trim());
    return qs;
  }, [filters]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    const filterQs = buildParams();
    const listQs = new URLSearchParams(filterQs);
    listQs.set("page", String(page));
    listQs.set("pageSize", String(PAGE_SIZE));
    const aggregateSuffix = filterQs.toString() ? `?${filterQs.toString()}` : "";
    // Read off the query string actually being sent, not off `filters` — this
    // is by construction the same condition the server uses to pick
    // `aggregateAdminFeedback`'s slow path, and it is frozen for this request.
    const requestManufacturerFiltered = filterQs.has("manufacturer");

    const opts = { credentials: "include", cache: "no-store" } as const;

    Promise.all([
      fetch(`/api/v1/admin/ai-feedback?${listQs.toString()}`, opts),
      fetch(`/api/v1/admin/ai-feedback/aggregate${aggregateSuffix}`, opts),
    ])
      .then(async ([listRes, aggRes]) => {
        if (!listRes.ok || !aggRes.ok) {
          const bad = listRes.ok ? aggRes : listRes;
          const e = await bad.json().catch(() => null);
          if (!cancelled) {
            setError(e?.error?.message ?? `Error ${bad.status}`);
            setRows([]);
            setPagination(null);
            setAggregate(null);
          }
          return;
        }
        const [listBody, aggBody] = await Promise.all([listRes.json(), aggRes.json()]);
        if (cancelled) return;
        setRows(listBody.result?.rows ?? []);
        setPagination(listBody.result?.pagination ?? null);
        setAggregate(aggBody.result ?? null);
        setAggregateManufacturerFiltered(requestManufacturerFiltered);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Failed to load");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [page, buildParams]);

  // Derived from the SAME predicate the export route uses to set
  // `X-Export-Truncated` (`export/route.ts:156-158`), because a plain <a>
  // navigation is handled by the browser and JS never sees that response's
  // headers. Inherited blind spot, stated rather than hidden: with a
  // manufacturer filter active the server's scan is itself capped, so `total`
  // can never exceed the cap and a truncated export is indistinguishable from a
  // complete one (`export/route.ts:150-155`). The warning therefore stays
  // SILENT when it cannot tell — it never claims the export is complete.
  const exportTruncated = pagination !== null && pagination.total > ADMIN_FEEDBACK_ROW_CAP;

  /**
   * LIVE filter state — correct for the empty-state wording below, which
   * describes the filters as they are right now. NOT for the strip: that must
   * describe the aggregate on screen, so it takes
   * `aggregateManufacturerFiltered` instead.
   */
  const manufacturerFiltered = filters.manufacturer.trim() !== "";

  /** Any filter narrowing the result set, used only to word the empty state. */
  const anyFilterActive =
    manufacturerFiltered ||
    filters.from !== "" ||
    filters.to !== "" ||
    filters.vote !== "" ||
    filters.qualifier !== "";

  return (
    <div className="space-y-4">
      <AiFeedbackFilterBar
        filters={filters}
        onChange={applyFilters}
        exportHref={`/api/v1/admin/ai-feedback/export?${buildParams().toString()}`}
        exportTruncated={exportTruncated}
      />

      {error && (
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">
          {error}
        </div>
      )}

      {!error && (
        <AiFeedbackAggregateStrip
          aggregate={aggregate}
          manufacturerFiltered={aggregateManufacturerFiltered}
        />
      )}

      {!error && (
        <section className="bg-slate-900 border border-slate-700 rounded-lg overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-slate-400">Loading AI feedback...</div>
          ) : rows.length === 0 ? (
            /* Distinguish "nothing exists" from "nothing matched": the
               unfiltered wording told an admin whose filter matched nothing
               that no feedback had ever been recorded. */
            <div className="p-8 text-center text-slate-500">
              {anyFilterActive
                ? "No feedback matches these filters"
                : "No feedback recorded yet"}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-800/60 text-slate-400 text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-2">Date</th>
                  <th className="text-left px-4 py-2">Vote</th>
                  <th className="text-left px-4 py-2">Qualifier</th>
                  <th className="text-left px-4 py-2">Model</th>
                  <th className="text-left px-4 py-2">Manufacturers</th>
                  <th className="text-left px-4 py-2">Question</th>
                  <th className="text-left px-4 py-2">Answer</th>
                  <th className="text-left px-4 py-2">Comment</th>
                </tr>
              </thead>
              <tbody>
                {/* Question/answer text is already clipped server-side by
                    LIST_TEXT_LIMITS; re-truncating here would be a second,
                    drifting limit. */}
                {rows.map((r) => (
                  <tr key={r.id} className="border-t border-slate-700 align-top">
                    <td className="px-4 py-2 text-slate-400">{formatDate(r.createdAt)}</td>
                    <td className="px-4 py-2">{r.vote === 1 ? "👍" : "👎"}</td>
                    <td className="px-4 py-2 text-slate-300">{r.qualifier ?? "—"}</td>
                    <td className="px-4 py-2 text-slate-300">{r.modelId ?? "—"}</td>
                    <td className="px-4 py-2 text-slate-400">
                      {r.manufacturers.length > 0 ? r.manufacturers.join(", ") : "—"}
                    </td>
                    <td className="px-4 py-2 text-slate-300 max-w-xs">
                      {r.questionText ?? "—"}
                    </td>
                    <td className="px-4 py-2 text-slate-300 max-w-md">{r.answerText}</td>
                    <td className="px-4 py-2 text-slate-300 max-w-xs">{r.comment ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {pagination && pagination.totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-700 flex items-center justify-between text-sm">
              <span className="text-slate-400">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <div className="flex gap-2">
                <button
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  disabled={page <= 1}
                  className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
                >
                  Previous
                </button>
                <button
                  onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                  disabled={page >= pagination.totalPages}
                  className="px-3 py-1 bg-slate-800 border border-slate-600 rounded text-slate-300 disabled:opacity-50 min-h-[44px]"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
