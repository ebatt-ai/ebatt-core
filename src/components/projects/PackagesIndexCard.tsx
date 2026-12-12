/**
 * PackagesIndexCard (EBATT-211 Phase 2).
 * Pure presentational — accepts pre-fetched DesignPackage[] (newest first from
 * getPackagesByProject) and renders up to 10 links to /design-packages/<id>.
 * The empty state has no action since EBATT-551 (D4).
 */
import React from "react";
import type { DesignPackage } from "@/lib/design-package/types";
import { EmptyState } from "@/components/shared/EmptyState";

const MAX_VISIBLE = 10;

const STATUS_CLASS: Record<string, string> = {
  COMPLETE: "bg-emerald-500/20 text-emerald-300 border-emerald-500/40",
  GENERATING: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  PENDING: "bg-slate-500/20 text-slate-300 border-slate-500/40",
  PARTIAL_RETRY: "bg-amber-500/20 text-amber-300 border-amber-500/40",
  FAILED: "bg-red-500/20 text-red-300 border-red-500/40",
};

interface Props {
  /** The owning project. Unused since EBATT-551 removed the empty-state link; kept so callers do not change. */
  projectId: string;
  packages: DesignPackage[];
}

export default function PackagesIndexCard({ packages }: Props): React.ReactElement {
  const visible = packages.slice(0, MAX_VISIBLE);

  return (
    <section
      data-testid="packages-index-card"
      className="rounded-lg border border-slate-700/60 bg-slate-800/40 p-4 space-y-3"
    >
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-medium text-slate-200">Design Packages</h2>
        {packages.length > MAX_VISIBLE ? (
          <span className="text-xs text-slate-500">
            Showing {MAX_VISIBLE} of {packages.length}
          </span>
        ) : null}
      </header>

      {visible.length === 0 ? (
        // EBATT-551 (D4): no call to action. "Generate one in the AI Assistant" opened the
        // withdrawn design-package intent; the E6 fold's Assemble button sits above this card.
        <EmptyState headline="No design packages yet." />
      ) : (
        <ul className="divide-y divide-slate-700/60">
          {visible.map((pkg) => {
            const createdAt = new Date(pkg.createdAt * 1000)
              .toISOString()
              .slice(0, 10);
            const statusClass =
              STATUS_CLASS[pkg.status] ?? STATUS_CLASS.PENDING;
            return (
              <li key={pkg.id}>
                <a
                  href={`/design-packages/${pkg.id}`}
                  className="flex items-center justify-between px-2 py-2 text-sm hover:bg-slate-700/30 rounded"
                >
                  <div className="flex flex-col">
                    <span className="text-slate-200">{pkg.packageType}</span>
                    <span className="text-xs text-slate-500">
                      {createdAt} · {pkg.docCountGenerated}/
                      {pkg.docCountExpected} docs
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded border text-xs font-medium ${statusClass}`}
                  >
                    {pkg.status}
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
