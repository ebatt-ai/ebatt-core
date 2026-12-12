"use client";

/**
 * PublisherConsoleClient (EBATT-680 Sprint 1, seeding copy + filter + history in
 * Sprint 2, role-gated withdraw in Sprint 3, CSV upload in Sprint 4) — the
 * /publisher/standard-systems page's own-rows list. The section, h1 and seeding copy render in every state,
 * including the server pass before the fetch (RA-680b reads the SSR HTML). The
 * API enforces every rule; a refusal is shown verbatim in an alert. The filter
 * appears only after a first successful list, so a non-publisher never sees it.
 * Sprint 3 fetches the acting role once, and only owner/admin sees the actions
 * column; every write outcome shows a status message and reloads the list.
 * Sprint 4: CSV upload (owner/admin, ready list only). The upload panel unmounts
 * during a reload, so the console owns every confirm message (amendment A6/A5).
 * Sprint 5: single-row edit (owner/admin, live rows, ready list only).
 * Sprint 6: ranking preview (all roles, after a first successful list).
 */
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/Button";
import PublisherCsvUpload from "./PublisherCsvUpload";
import PublisherListFilter from "./PublisherListFilter";
import PublisherRankingPreview from "./PublisherRankingPreview";
import PublisherRowEditForm from "./PublisherRowEditForm";
import PublisherSystemsTable from "./PublisherSystemsTable";
import PublisherVersionHistory from "./PublisherVersionHistory";
import PublisherWithdrawControl from "./PublisherWithdrawControl";
import type { SeedingCopy } from "@/lib/credits/seeding-copy";
import {
  canWriteCatalogue,
  fetchMembershipRole,
  fetchPublisherList,
  type PublisherListView,
  type PublisherListQuery,
} from "@/lib/dc-systems/publisher-console-client";
import type { DcSystemRow, DcSystemStatus } from "@/lib/dc-systems/types";

export interface PublisherConsoleClientProps {
  seedingCopy: SeedingCopy;
}

type ListState =
  | { kind: "loading" }
  | { kind: "denied"; message: string }
  | { kind: "ready"; view: PublisherListView };

const DEFAULT_QUERY: PublisherListQuery = { status: "live" };

function isDefaultQuery(query: PublisherListQuery): boolean {
  return (
    query.status === DEFAULT_QUERY.status &&
    query.batteryVoltage === undefined &&
    query.systemCode === undefined
  );
}

/** Edit and Withdraw are offered only on live rows (A6); superseded/withdrawn get none. */
const LIVE_STATUSES: ReadonlySet<DcSystemStatus> = new Set(["pending_review", "published"]);

function rowActions(
  onDone: (message: string) => void,
  onEdit: (row: DcSystemRow) => void,
): (row: DcSystemRow) => React.ReactNode {
  return (row) =>
    row.system_code !== null && LIVE_STATUSES.has(row.status) ? (
      <span className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" onClick={() => onEdit(row)}>
          Edit
        </Button>
        <PublisherWithdrawControl systemCode={row.system_code} onDone={onDone} />
      </span>
    ) : null;
}

/** The list query, fetch state and loader; the effect keeps the first fetch first. */
function useConsoleList(): {
  query: PublisherListQuery;
  setQuery: React.Dispatch<React.SetStateAction<PublisherListQuery>>;
  list: ListState;
  listed: boolean;
  load: () => Promise<void>;
} {
  const [query, setQuery] = useState<PublisherListQuery>(DEFAULT_QUERY);
  const [list, setList] = useState<ListState>({ kind: "loading" });
  const [listed, setListed] = useState(false);

  const load = useCallback(async (): Promise<void> => {
    setList({ kind: "loading" });
    const call = await fetchPublisherList(query);
    if (call.ok) setListed(true);
    setList(call.ok ? { kind: "ready", view: call.result } : { kind: "denied", message: call.message });
  }, [query]);

  useEffect(() => {
    void load();
  }, [load]);

  return { query, setQuery, list, listed, load };
}

/** The acting role read once; false until it answers, so nothing renders too early. */
function useCanWrite(): boolean {
  const [canWrite, setCanWrite] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void (async (): Promise<void> => {
      const role = await fetchMembershipRole();
      if (!cancelled) setCanWrite(canWriteCatalogue(role));
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  return canWrite;
}

function ConsoleListBody({
  list,
  query,
  onHistory,
  renderActions,
}: {
  list: ListState;
  query: PublisherListQuery;
  onHistory: (systemCode: string) => void;
  renderActions?: (row: DcSystemRow) => React.ReactNode;
}): React.ReactElement {
  if (list.kind === "loading") {
    return <p className="mt-4 text-slate-400">Loading…</p>;
  }
  if (list.kind === "denied") {
    return (
      <p role="alert" className="mt-4 text-red-300">
        {list.message}
      </p>
    );
  }
  if (list.view.rows.length === 0 && !isDefaultQuery(query)) {
    return <p className="mt-4 text-slate-400">No standard systems match this filter.</p>;
  }
  return (
    <PublisherSystemsTable
      rows={list.view.rows}
      truncated={list.view.truncated}
      onHistory={onHistory}
      renderActions={renderActions}
    />
  );
}

function ConsoleResults({
  list,
  query,
  message,
  historyCode,
  onHistory,
  onCloseHistory,
  renderActions,
}: {
  list: ListState;
  query: PublisherListQuery;
  message: string | null;
  historyCode: string | null;
  onHistory: (systemCode: string) => void;
  onCloseHistory: () => void;
  renderActions?: (row: DcSystemRow) => React.ReactNode;
}): React.ReactElement {
  return (
    <>
      {message !== null && (
        <p role="status" className="mt-4 text-slate-300">
          {message}
        </p>
      )}
      <ConsoleListBody
        list={list}
        query={query}
        onHistory={onHistory}
        renderActions={renderActions}
      />
      {historyCode !== null && (
        <PublisherVersionHistory
          key={historyCode}
          systemCode={historyCode}
          onClose={onCloseHistory}
        />
      )}
    </>
  );
}

/** The page heading and the server-seeded copy; rendered in every state (RA-680b/d). */
function ConsoleHeader({ seedingCopy }: PublisherConsoleClientProps): React.ReactElement {
  return (
    <>
      <h1 id="publisher-console-heading" className="text-2xl font-semibold">
        Standard systems
      </h1>
      <div data-testid="publisher-seeding-copy" className="mt-2 text-sm text-slate-300">
        <p>{seedingCopy.headline}</p>
        <p className="mt-1 text-slate-400">{seedingCopy.detail}</p>
      </div>
    </>
  );
}

/** CSV upload plus the row being edited; unmounted whenever the list is not writable. */
function ConsoleWritePanels({
  editing,
  onWriteOutcome,
  onCancelEdit,
}: {
  editing: DcSystemRow | null;
  onWriteOutcome: (message: string) => void;
  onCancelEdit: () => void;
}): React.ReactElement {
  return (
    <>
      <PublisherCsvUpload onConfirmOutcome={onWriteOutcome} />
      {editing !== null && (
        <PublisherRowEditForm
          key={editing.id}
          row={editing}
          onConfirmOutcome={onWriteOutcome}
          onCancel={onCancelEdit}
        />
      )}
    </>
  );
}

export default function PublisherConsoleClient({
  seedingCopy,
}: PublisherConsoleClientProps): React.ReactElement {
  const { query, setQuery, list, listed, load } = useConsoleList();
  const [historyCode, setHistoryCode] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [editing, setEditing] = useState<DcSystemRow | null>(null);

  // Declared after the list hook so the list fetch stays the first call.
  const canWrite = useCanWrite();

  const onWriteOutcome = useCallback((text: string): void => {
    setMessage(text);
    setEditing(null); // every write outcome closes the form (A5)
    void load(); // every outcome: a partial 409 means part of the write applied
  }, [load]);

  // A form must not outlive the list it was opened from.
  const onApply = useCallback((next: PublisherListQuery): void => {
    setEditing(null);
    setQuery(next);
  }, [setQuery]);

  const writable = canWrite && list.kind === "ready";

  return (
    <section
      data-testid="publisher-console-page"
      aria-labelledby="publisher-console-heading"
      className="mx-auto max-w-6xl px-4 py-8 text-slate-200"
    >
      <ConsoleHeader seedingCopy={seedingCopy} />
      {listed && <PublisherListFilter query={query} onApply={onApply} />}
      {writable && (
        <ConsoleWritePanels editing={editing} onWriteOutcome={onWriteOutcome} onCancelEdit={() => setEditing(null)} />
      )}
      <ConsoleResults
        list={list}
        query={query}
        message={message}
        historyCode={historyCode}
        onHistory={setHistoryCode}
        onCloseHistory={() => setHistoryCode(null)}
        renderActions={writable ? rowActions(onWriteOutcome, setEditing) : undefined}
      />
      {listed && <PublisherRankingPreview />}
    </section>
  );
}
