"use client";

/**
 * PublisherVersionHistory (EBATT-680 Sprint 2) — every version of one system
 * code, fetched with `{ status: "all", systemCode }`. Rows render in the API's
 * order (version descending); nothing is re-sorted here.
 */
import { useEffect, useId, useState } from "react";

import { Button } from "@/components/ui/Button";
import {
  fetchPublisherList,
  type PublisherListView,
} from "@/lib/dc-systems/publisher-console-client";
import { STATUS_LABEL } from "./PublisherSystemsTable";

export interface PublisherVersionHistoryProps {
  systemCode: string;
  onClose: () => void;
}

type HistoryState =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; view: PublisherListView };

const cellClass = "px-3 py-2";

/** One fetch per code, cancelled when the code changes or the panel unmounts. */
function useVersionHistory(systemCode: string): HistoryState {
  const [state, setState] = useState<HistoryState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    void (async (): Promise<void> => {
      const call = await fetchPublisherList({ status: "all", systemCode });
      if (cancelled) return;
      setState(
        call.ok
          ? { kind: "ready", view: call.result }
          : { kind: "failed", message: call.message },
      );
    })();
    return () => {
      cancelled = true;
    };
  }, [systemCode]);

  return state;
}

function HistoryTable({ view }: { view: PublisherListView }): React.ReactElement {
  return (
    <table className="mt-4 w-full border-collapse text-left text-sm">
      <thead>
        <tr className="text-slate-400">
          <th scope="col" className={cellClass}>Version</th>
          <th scope="col" className={cellClass}>Status</th>
          <th scope="col" className={cellClass}>Published</th>
          <th scope="col" className={cellClass}>Data vintage</th>
          <th scope="col" className={cellClass}>List price</th>
        </tr>
      </thead>
      <tbody>
        {view.rows.map((row) => (
          <tr key={row.id} className="border-t border-slate-700">
            <td className={cellClass}>{row.version}</td>
            <td className={cellClass}>{STATUS_LABEL[row.status]}</td>
            <td className={cellClass}>{row.published_at?.slice(0, 10) ?? "—"}</td>
            <td className={cellClass}>{row.data_vintage}</td>
            <td className={cellClass}>{`${row.total_price} ${row.currency_type}`}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The loading / failed / empty / table branches; text unchanged from Sprint 2. */
function HistoryBody({ state }: { state: HistoryState }): React.ReactElement {
  if (state.kind === "loading") {
    return <p className="mt-4 text-slate-400">Loading…</p>;
  }
  if (state.kind === "failed") {
    return (
      <p role="alert" className="mt-4 text-red-300">
        {state.message}
      </p>
    );
  }
  if (state.view.rows.length === 0) {
    return <p className="mt-4 text-slate-400">No versions found.</p>;
  }
  return <HistoryTable view={state.view} />;
}

export default function PublisherVersionHistory({
  systemCode,
  onClose,
}: PublisherVersionHistoryProps): React.ReactElement {
  const headingId = useId();
  const state = useVersionHistory(systemCode);

  return (
    <section aria-labelledby={headingId} className="mt-8">
      <div className="flex items-center justify-between gap-4">
        <h2 id={headingId} className="text-lg font-semibold">
          Version history of {systemCode}
        </h2>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Close
        </Button>
      </div>
      <HistoryBody state={state} />
    </section>
  );
}
