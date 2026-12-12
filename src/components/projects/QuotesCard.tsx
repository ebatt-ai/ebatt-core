/**
 * QuotesCard (EBATT-213 Sprint 3).
 * Pure presentational — accepts pre-fetched ProjectQuoteSummary[] (newest first
 * from getQuotesByProject) and renders up to 10 links to /quotes/<id>.
 * Empty state links to the AI Assistant for the same project.
 */
import React from "react";
import type { ProjectQuoteSummary } from "@/lib/quotes/queries";
import { EmptyState } from "@/components/shared/EmptyState";

const MAX_VISIBLE = 10;

const STATUS_CLASS: Record<string, string> = {
  draft: "bg-slate-500/20 text-slate-300 border-slate-500/40",
  submitted: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  sent: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  completed: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  accepted: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  expired: "bg-red-500/20 text-red-300 border-red-500/40",
  cancelled: "bg-red-500/20 text-red-300 border-red-500/40",
};

interface Props {
  projectId: string;
  quotes: ProjectQuoteSummary[];
}

export default function QuotesCard({
  projectId,
  quotes,
}: Props): React.ReactElement {
  const visible = quotes.slice(0, MAX_VISIBLE);

  return (
    <section
      data-testid="quotes-card"
      className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-slate-200">Quotes</h2>
        {quotes.length > MAX_VISIBLE ? (
          <span className="text-xs text-slate-500">
            Showing {MAX_VISIBLE} of {quotes.length}
          </span>
        ) : null}
      </header>

      {visible.length === 0 ? (
        <EmptyState
          headline="No quotes yet."
          cta={{
            label: "Request one in the AI Assistant",
            href: `/ai-assistant?projectId=${encodeURIComponent(projectId)}`,
          }}
        />
      ) : (
        <ul className="divide-y divide-slate-700/60">
          {visible.map((q) => {
            const statusClass =
              STATUS_CLASS[q.status] ?? STATUS_CLASS.draft;
            const metaParts: string[] = [];
            if (q.chemistry) metaParts.push(q.chemistry);
            if (q.systemVoltage !== null) metaParts.push(`${q.systemVoltage}V`);
            if (q.minCapacityAh !== null) metaParts.push(`${q.minCapacityAh}Ah`);
            return (
              <li key={q.id}>
                <a
                  href={`/quotes/${q.id}`}
                  className="flex items-center justify-between px-2 py-2 text-sm hover:bg-slate-700/30 rounded"
                >
                  <div className="flex flex-col">
                    <span className="text-slate-200">{q.title}</span>
                    <span className="text-xs text-slate-500">
                      {metaParts.join(" · ")}
                      {metaParts.length > 0 ? " · " : ""}
                      {q.responseCount} {q.responseCount === 1 ? "response" : "responses"}
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded border text-xs font-medium ${statusClass}`}
                  >
                    {q.status}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
