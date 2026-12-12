"use client";

/**
 * OrgSwitcher (EBATT-669) — the per-session acting-org control.
 *
 * On mount it reads GET /api/v1/orgs. It renders nothing while loading, on any fetch failure,
 * and when the caller has fewer than two orgs (a switcher with one option is noise). Otherwise
 * it renders one `menuitemradio` per org, marks the acting one, and on a click of another org
 * PUTs the choice and reloads. Mounted in AccountMenu (Sprint 6); its optional onLoaded
 * callback lets the menu hide the "Organisation" link when the caller has no business org (A8).
 */
import { useEffect, useRef, useState } from "react";
import type { SwitchableOrg } from "@/lib/orgs/types";

export interface OrgSwitcherProps {
  /** Called once with GET /api/v1/orgs's list after a successful read; never on failure. */
  onLoaded?: (orgs: SwitchableOrg[]) => void;
}

interface ListResponse {
  success?: boolean;
  result?: { orgs?: SwitchableOrg[] };
}

/** The item classes copied from AccountMenu.tsx so Sprint 6 can mount this without restyling. */
const ITEM_CLASS =
  "account-menu-item block w-full text-left px-3 py-2 text-sm text-slate-200 hover:text-blue-300 hover:bg-slate-800/60 transition-colors duration-150 disabled:opacity-50 disabled:cursor-not-allowed";

const labelOf = (entry: SwitchableOrg): string =>
  entry.org.kind === "personal" ? "Personal workspace" : entry.org.name;

export default function OrgSwitcher({ onLoaded }: OrgSwitcherProps) {
  const [orgs, setOrgs] = useState<SwitchableOrg[] | null>(null);
  // Read once at mount on purpose: the effect below has an empty dependency array, so a
  // parent that passes an inline arrow cannot make this component refetch on every render.
  const onLoadedRef = useRef(onLoaded);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/v1/orgs", { credentials: "include", cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as ListResponse;
        if (!cancelled && body.success === true) {
          const list = body.result?.orgs ?? [];
          setOrgs(list);
          onLoadedRef.current?.(list);
        }
      } catch {
        /* any fetch failure renders nothing */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function switchTo(orgId: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/orgs/current", {
        method: "PUT",
        credentials: "include",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ orgId }),
      });
      if (res.ok) {
        window.location.reload();
        return;
      }
      const body = (await res.json().catch(() => null)) as { error?: { message?: unknown } } | null;
      const message = typeof body?.error?.message === "string" ? body.error.message : null;
      setError(message ?? "Could not switch organisation.");
    } catch {
      setError("Could not switch organisation.");
    } finally {
      setBusy(false);
    }
  }

  if (orgs === null || orgs.length < 2) return null;

  return (
    <div role="group" aria-label="Acting as" className="account-menu-org-switcher">
      <div className="px-3 py-2 text-xs text-slate-400">Acting as</div>
      {orgs.map((entry) => (
        <button
          key={entry.org.id}
          type="button"
          role="menuitemradio"
          aria-checked={entry.acting}
          disabled={busy}
          onClick={() => {
            if (!entry.acting) void switchTo(entry.org.id);
          }}
          className={ITEM_CLASS}
        >
          {labelOf(entry)}
        </button>
      ))}
      {error !== null && (
        <div role="alert" className="px-3 py-2 text-xs text-red-300">
          {error}
        </div>
      )}
    </div>
  );
}
