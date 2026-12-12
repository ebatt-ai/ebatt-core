"use client";

/**
 * Operator source panel (EBATT-951 Sprint 5, SPEC §4.8, amendments A1/A5/A11).
 * Self-fetching, no props. A1: an existing source's identity (source, owner, repo,
 * prefix) is read-only — the route refuses a changed identity with 409, so the panel
 * must not offer it; only a new source edits all five fields. A5: the date input's value
 * is sent as exactly `${date}T00:00:00.000Z`, never through a Date formatter.
 * The row type is imported type-only: `@/lib/public-issues/operator.ts` is a server
 * module and a value import would drag it into the client bundle.
 */
import React, { useCallback, useEffect, useState } from "react";
import type { PublicIssueSource } from "@/lib/public-issues/types";

const ENDPOINT = "/api/v1/admin/public-issues/sources";
const OPERATOR_ONLY = "This tab is limited to platform operator staff.";
const SECURITY_LABEL = "The open issues have been labelled for security";
const IDENTITY_HINT = "Owner, repo and prefix are fixed after a source is created.";
const IDENTITY_FIELDS = ["source", "owner", "repo", "prefix"] as const;
const EMPTY_FORM: FormValues = { source: "", owner: "", repo: "", prefix: "", date: "" };

const errorMessage = (body: unknown, status: number): string => (body as { error?: { message?: string } } | null)?.error?.message ?? `Error ${status}`;

interface FormValues { source: string; owner: string; repo: string; prefix: string; date: string; }

function SourceForm({ form, editing, onChange, onSubmit, onNew }: {
  form: FormValues; editing: boolean;
  onChange: (patch: Partial<FormValues>) => void;
  onSubmit: (event: React.FormEvent) => void;
  onNew: () => void;
}): React.ReactElement {
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
      {IDENTITY_FIELDS.map((key) => (
        <div key={key}>
          <label htmlFor={`source-${key}`}>{key[0].toUpperCase() + key.slice(1)}</label>
          <input id={`source-${key}`} value={form[key]} readOnly={editing}
            onChange={(e) => onChange({ [key]: e.target.value } as Partial<FormValues>)} />
        </div>
      ))}
      <div>
        <label htmlFor="source-date">Notice live date</label>
        <input id="source-date" type="date" value={form.date}
          onChange={(e) => onChange({ date: e.target.value })} />
      </div>
      {editing ? <p className="text-sm text-slate-400">{IDENTITY_HINT}</p> : null}
      <button type="submit">Save source</button>
      <button type="button" onClick={onNew}>New source</button>
    </form>
  );
}

function SourceRows({ sources, security, onEdit, onRelease }: {
  sources: PublicIssueSource[]; security: boolean;
  onEdit: (row: PublicIssueSource) => void; onRelease: (row: PublicIssueSource) => void;
}): React.ReactElement {
  return (
    <table className="w-full text-sm">
      <thead><tr><th>Source</th><th>Owner</th><th>Repo</th><th>Prefix</th><th>Notice</th><th>Backlog</th><th>Actions</th></tr></thead>
      <tbody>
        {sources.map((row) => (
          <tr key={row.source}>
            <td>{row.source}</td><td>{row.owner}</td><td>{row.repo}</td><td>{row.prefix}</td>
            <td>{row.notice_live_at?.slice(0, 10) ?? "—"}</td>
            <td>{row.backlog_released === 1 ? "Released" : "Held"}</td>
            <td><button type="button" onClick={() => onEdit(row)}>Edit</button>{row.backlog_released === 0 ? <button type="button" disabled={!security} onClick={() => onRelease(row)}>Release backlog</button> : null}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function PublicIssueSources(): React.ReactElement {
  const [sources, setSources] = useState<PublicIssueSource[]>([]);
  const [form, setForm] = useState<FormValues>(EMPTY_FORM);
  const [editing, setEditing] = useState(false);
  const [security, setSecurity] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(ENDPOINT, { credentials: "include", cache: "no-store" });
      if (res.status === 403) { setForbidden(true); setSources([]); return; }
      if (!res.ok) { setError(errorMessage(await res.json().catch(() => null), res.status)); return; }
      const body = await res.json();
      setSources(body.result?.sources ?? []); setForbidden(false); setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sources");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** Every write is a PUT to the same route; a non-2xx shows the envelope message. */
  const put = async (body: unknown): Promise<boolean> => {
    setError(null);
    try {
      const res = await fetch(ENDPOINT, { method: "PUT", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) { setError(errorMessage(await res.json().catch(() => null), res.status)); return false; }
      await load();
      return true;
    } catch (err) { setError(err instanceof Error ? err.message : "Request failed"); return false; }
  };

  const save = (event: React.FormEvent): void => {
    event.preventDefault();
    void put({ source: form.source.trim(), owner: form.owner.trim(), repo: form.repo.trim(),
      prefix: form.prefix.trim(), noticeLiveAt: form.date ? `${form.date}T00:00:00.000Z` : null,
    }).then((saved) => { if (saved) { setForm(EMPTY_FORM); setEditing(false); } });
  };

  const edit = (row: PublicIssueSource): void => {
    setForm({ source: row.source, owner: row.owner, repo: row.repo, prefix: row.prefix, date: row.notice_live_at?.slice(0, 10) ?? "" });
    setEditing(true);
  };

  const release = (row: PublicIssueSource): void => {
    void put({ source: row.source, owner: row.owner, repo: row.repo, prefix: row.prefix, noticeLiveAt: row.notice_live_at, releaseBacklog: true, securityLabelled: true });
  };

  if (forbidden) return <div className="text-sm text-amber-300">{OPERATOR_ONLY}</div>;

  return (
    <div className="space-y-4">
      {error ? <div role="alert" className="text-sm text-red-300">{error}</div> : null}
      <SourceForm form={form} editing={editing} onSubmit={save}
        onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
        onNew={() => { setForm(EMPTY_FORM); setEditing(false); }} />
      <div className="flex items-center gap-2">
        <input id="security-labelled" type="checkbox" checked={security}
          onChange={(e) => setSecurity(e.target.checked)} />
        <label htmlFor="security-labelled">{SECURITY_LABEL}</label>
      </div>
      {sources.length === 0 ? <p>No sources</p> : (
        <SourceRows sources={sources} security={security} onEdit={edit} onRelease={release} />
      )}
    </div>
  );
}
