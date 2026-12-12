"use client";

/**
 * The Public issues tab (EBATT-951 Sprint 6, SPEC §4.8): the operator list, its
 * filter/search, the row decisions and the on-demand sync, then the two Sprint-5
 * configuration panels. Self-fetching and prop-less like its admin siblings. The row
 * type is imported type-only and the panels are client components; a value import of
 * `@/lib/public-issues/operator.ts` or a route would drag server code into the
 * eagerly-imported admin bundle.
 */
import React, { useCallback, useEffect, useState } from "react";
import type { PublicIssue } from "@/lib/public-issues/types";
import PublicIssueTerms from "./PublicIssueTerms";
import PublicIssueSources from "./PublicIssueSources";

const LIST_ENDPOINT = "/api/v1/admin/public-issues";
const SYNC_ENDPOINT = "/api/v1/admin/public-issues/sync";
const OPERATOR_ONLY = "This tab is limited to platform operator staff.";
const SESSION_EXPIRED = "Your session has expired. Sign in again.";
const SHOW_BLOCKED = "Show does not lift a security or spam hold.";
const NO_DETAIL = "No detail is stored for this row.";
const VISIBILITIES = ["all", "shown", "held_security", "held_filter", "held_backlog", "hidden_spam"] as const;
const VISIBILITY_LABELS: Record<(typeof VISIBILITIES)[number], string> = {
  all: "All", shown: "Shown", held_security: "Held security",
  held_filter: "Held filter", held_backlog: "Held backlog", hidden_spam: "Hidden spam",
};
const SHOW_BLOCKED_SET: ReadonlySet<string> = new Set(["held_security", "hidden_spam"]);

type Status = "loading" | "ready" | "forbidden" | "expired" | "error";
interface SyncSummary {
  counts: Record<string, number>;
  failed: number;
  failures: { source: string }[];
}
type PatchBody = Record<string, unknown>;

const errorMessage = (body: unknown, status: number): string =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? `Error ${status}`;

function Filters({ visibility, refValue, onVisibility, onRef, onSearch }: {
  visibility: string;
  refValue: string;
  onVisibility: (value: string) => void;
  onRef: (value: string) => void;
  onSearch: () => void;
}): React.ReactElement {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => { event.preventDefault(); onSearch(); }}
    >
      <label>Visibility
        <select aria-label="Visibility" value={visibility} onChange={(event) => onVisibility(event.target.value)}>
          {VISIBILITIES.map((value) => <option key={value} value={value}>{VISIBILITY_LABELS[value]}</option>)}
        </select>
      </label>
      <label>Reference
        <input aria-label="Reference" value={refValue} onChange={(event) => onRef(event.target.value)} />
      </label>
      <button type="submit">Search</button>
    </form>
  );
}

function IssueRow({ row, onPatch }: {
  row: PublicIssue;
  onPatch: (ref: string, body: PatchBody) => void;
}): React.ReactElement {
  const blocked = SHOW_BLOCKED_SET.has(row.visibility);
  return (
    <tr data-testid="public-issue-row">
      <td data-testid="public-issue-ref">{row.ref}</td>
      <td>{row.title_public}</td>
      <td>{row.kind}</td>
      <td>{row.state}</td>
      <td>{row.visibility}</td>
      <td>{row.operator_override ?? "—"}</td>
      <td className="space-x-2">
        <button type="button" disabled={blocked} title={blocked ? SHOW_BLOCKED : undefined}
          onClick={() => onPatch(row.ref, { operatorOverride: "show" })}>Show</button>
        <button type="button" onClick={() => onPatch(row.ref, { operatorOverride: "hide" })}>Hide</button>
        <button type="button" onClick={() => onPatch(row.ref, { operatorOverride: null })}>Clear</button>
        {row.detail_public === null
          ? <button type="button" disabled>{NO_DETAIL}</button>
          : <button type="button" onClick={() => onPatch(row.ref, { detailShown: row.detail_shown !== 1 })}>
              {row.detail_shown === 1 ? "Hide detail" : "Show detail"}
            </button>}
        {blocked ? <span>{SHOW_BLOCKED}</span> : null}
      </td>
    </tr>
  );
}

function SyncResult({ sync }: { sync: SyncSummary | null }): React.ReactElement | null {
  if (sync === null) return null;
  if (sync.failed > 0) {
    return <div role="alert">{`${sync.failed} source(s) failed: ${sync.failures.map((failure) => failure.source).join(", ")}`}</div>;
  }
  const c = sync.counts;
  return <p data-testid="sync-result">{`shown: ${c.shown ?? 0} · held_security: ${c.held_security ?? 0} · held_filter: ${c.held_filter ?? 0} · held_backlog: ${c.held_backlog ?? 0} · hidden_spam: ${c.hidden_spam ?? 0}`}</p>;
}

interface IssueList {
  rows: PublicIssue[]; total: number; status: Status; error: string | null;
  setError: React.Dispatch<React.SetStateAction<string | null>>; load: (nextVisibility: string, nextRef: string) => Promise<void>;
}

/** List state and the one loader (A13 split: keeps the orchestrator's body small). */
function useIssueList(): IssueList {
  const [rows, setRows] = useState<PublicIssue[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<Status>("loading");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (nextVisibility: string, nextRef: string): Promise<void> => {
    setStatus("loading");
    setError(null);
    try {
      const params = new URLSearchParams({ visibility: nextVisibility });
      if (nextRef !== "") params.set("ref", nextRef);
      const res = await fetch(`${LIST_ENDPOINT}?${params.toString()}`, { credentials: "include", cache: "no-store" });
      if (res.status === 403) { setRows([]); setTotal(0); setStatus("forbidden"); return; }
      if (res.status === 401) { setRows([]); setTotal(0); setStatus("expired"); return; }
      if (!res.ok) {
        setError(errorMessage(await res.json().catch(() => null), res.status));
        setStatus("error");
        return;
      }
      const body = await res.json();
      setRows(body?.result?.rows ?? []);
      setTotal(body?.result?.total ?? 0);
      setStatus("ready");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load issues");
      setStatus("error");
    }
  }, []);

  useEffect(() => { void load("all", ""); }, [load]);
  return { rows, total, status, error, setError, load };
}

function useIssuePatch(
  load: IssueList["load"], visibility: string, refValue: string, setError: IssueList["setError"],
): (ref: string, body: PatchBody) => Promise<void> {
  return async (ref: string, body: PatchBody): Promise<void> => {
    setError(null);
    try {
      const res = await fetch(`${LIST_ENDPOINT}/${encodeURIComponent(ref)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setError(errorMessage(await res.json().catch(() => null), res.status));
        return;
      }
      await load(visibility, refValue);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
    }
  };
}

interface IssueSync { sync: SyncSummary | null; syncNow: () => Promise<void> }

function useIssueSync(
  load: IssueList["load"], visibility: string, refValue: string, setError: IssueList["setError"],
): IssueSync {
  const [sync, setSync] = useState<SyncSummary | null>(null);

  const syncNow = async (): Promise<void> => {
    setError(null);
    try {
      const res = await fetch(SYNC_ENDPOINT, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ full: true }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(errorMessage(body, res.status)); setSync(null); return; }
      const result = body?.result;
      setSync(result ? { counts: result.counts ?? {}, failed: result.failed ?? 0, failures: result.failures ?? [] } : null);
      await load(visibility, refValue);
    } catch (err) {
      setSync(null);
      setError(err instanceof Error ? err.message : "Sync failed");
    }
  };

  return { sync, syncNow };
}

export default function PublicIssuesTab(): React.ReactElement {
  const [visibility, setVisibility] = useState<string>("all");
  const [refValue, setRefValue] = useState("");
  const list = useIssueList();
  const patch = useIssuePatch(list.load, visibility, refValue, list.setError);
  const { sync, syncNow } = useIssueSync(list.load, visibility, refValue, list.setError);

  if (list.status === "forbidden") return <div className="text-sm text-amber-300">{OPERATOR_ONLY}</div>;
  if (list.status === "expired") return <div className="text-sm text-amber-300">{SESSION_EXPIRED}</div>;

  return (
    <div className="space-y-4">
      {list.error ? <div role="alert" className="bg-red-900/30 border border-red-600/40 rounded-lg p-3 text-red-200 text-sm">{list.error}</div> : null}
      <Filters visibility={visibility} refValue={refValue} onVisibility={(value) => { setVisibility(value); void list.load(value, refValue); }}
        onRef={setRefValue} onSearch={() => void list.load(visibility, refValue)} />
      <div className="flex items-center gap-3">
        {list.status === "ready" ? <span data-testid="public-issue-total">{list.total} row(s)</span> : null}
        <button type="button" onClick={() => void syncNow()}>Sync now</button>
      </div>
      <SyncResult sync={sync} />
      <table className="w-full text-sm">
        <thead><tr><th>Ref</th><th>Title</th><th>Kind</th><th>State</th><th>Visibility</th><th>Override</th><th>Actions</th></tr></thead>
        <tbody>
          {list.rows.map((row) => <IssueRow key={row.ref} row={row} onPatch={(ref, body) => void patch(ref, body)} />)}
        </tbody>
      </table>
      {list.status === "ready" ? <><PublicIssueTerms /><PublicIssueSources /></> : null}
    </div>
  );
}
