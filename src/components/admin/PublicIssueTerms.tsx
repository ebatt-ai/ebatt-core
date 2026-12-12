"use client";

/**
 * Operator redaction-term panel (EBATT-951 Sprint 5, SPEC §4.8). Self-fetching, no props.
 * Every request is same-origin with `credentials: "include"` / `cache: "no-store"`.
 * The row type is imported type-only: `@/lib/public-issues/operator.ts` is a server
 * module and the tab registry imports panels eagerly, so a value import would drag
 * server code into the client bundle.
 */
import React, { useCallback, useEffect, useState } from "react";
import type { RedactionTerm, RedactionTermKind } from "@/lib/public-issues/types";

const ENDPOINT = "/api/v1/admin/public-issues/terms";
const KINDS: readonly RedactionTermKind[] = ["name", "abuse"];
const OPERATOR_ONLY = "This tab is limited to platform operator staff.";
const NEXT_SYNC_NOTE =
  "A term change applies at the next sync. Sync now re-reads every issue.";

const errorMessage = (body: unknown, status: number): string =>
  (body as { error?: { message?: string } } | null)?.error?.message ?? `Error ${status}`;

export default function PublicIssueTerms(): React.ReactElement {
  const [terms, setTerms] = useState<RedactionTerm[]>([]);
  const [term, setTerm] = useState("");
  const [kind, setKind] = useState<RedactionTermKind>("name");
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const res = await fetch(ENDPOINT, { credentials: "include", cache: "no-store" });
      if (res.status === 403) { setForbidden(true); setTerms([]); return; }
      if (!res.ok) { setError(errorMessage(await res.json().catch(() => null), res.status)); return; }
      const body = await res.json();
      setTerms(body.result?.terms ?? []); setForbidden(false); setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load terms");
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  /** One write path: show the envelope's message on failure, reload on success. */
  const write = async (path: string, init: RequestInit): Promise<boolean> => {
    setError(null);
    try {
      const res = await fetch(path, { credentials: "include", ...init });
      if (!res.ok) { setError(errorMessage(await res.json().catch(() => null), res.status)); return false; }
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Request failed");
      return false;
    }
  };

  const add = (event: React.FormEvent): void => {
    event.preventDefault();
    void write(ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ term: term.trim(), kind }),
    }).then((saved) => { if (saved) setTerm(""); });
  };

  const remove = (value: string): void => {
    void write(`${ENDPOINT}?term=${encodeURIComponent(value)}`, { method: "DELETE" });
  };

  if (forbidden) return <div className="text-sm text-amber-300">{OPERATOR_ONLY}</div>;

  return (
    <div className="space-y-4">
      {error ? <div role="alert" className="text-sm text-red-300">{error}</div> : null}
      <p className="text-sm text-slate-400">{NEXT_SYNC_NOTE}</p>
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <label htmlFor="redaction-term">Term</label>
        <input id="redaction-term" value={term} onChange={(e) => setTerm(e.target.value)} />
        <label htmlFor="redaction-kind">Kind</label>
        <select id="redaction-kind" value={kind} onChange={(e) => setKind(e.target.value as RedactionTermKind)}>
          {KINDS.map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
        <button type="submit">Add term</button>
      </form>
      <table className="w-full text-sm">
        <thead><tr><th>Term</th><th>Kind</th><th>Action</th></tr></thead>
        <tbody>
          {terms.length === 0 ? (
            <tr><td colSpan={3}>No redaction terms</td></tr>
          ) : terms.map((row) => (
            <tr key={row.term}>
              <td>{row.term}</td><td>{row.kind}</td>
              <td><button type="button" aria-label={`Remove ${row.term}`} onClick={() => remove(row.term)}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
