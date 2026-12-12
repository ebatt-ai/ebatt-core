"use client";
/**
 * Vendor leads inbox table (EBATT-229b Sprint 1).
 *
 * Anonymisation gate (spec §2.2): the server prefetch hands us
 * VendorLeadSummary[] with NO contact_details_json. The full row is
 * obtained client-side only after a successful POST to the unlock route
 * (200 or 409 — never on initial render).
 */
import React, { useState } from "react";
import Link from "next/link";
import { CREDIT_COSTS } from "@/lib/credits/types";
import type {
  VendorLeadRow,
  VendorLeadStatus,
  VendorLeadSummary,
} from "@/lib/vendor-listings/types";

export interface VendorLeadsInboxProps {
  initialLeads: VendorLeadSummary[];
  manufacturerId: number;
}

export interface VendorContactDetails {
  name?: string;
  email?: string;
  phone?: string;
  message?: string;
}

export interface VendorLocationSummary {
  country?: string;
  region?: string;
  suburb?: string;
}

export interface VendorSystemSpec {
  pv_kw?: number;
  battery_kwh?: number;
  generator_kw?: number;
  load_kwh_day?: number;
}

const STATUS_BADGE: Record<string, string> = {
  new: "bg-blue-500/20 text-blue-300",
  viewed: "bg-slate-500/20 text-slate-300",
  contacted: "bg-yellow-500/20 text-yellow-300",
  converted: "bg-green-500/20 text-green-300",
  declined: "bg-red-500/20 text-red-300",
};

const STATUS_MUTATION_OPTIONS: { value: VendorLeadStatus; label: string }[] = [
  { value: "viewed", label: "Viewed" },
  { value: "contacted", label: "Contacted" },
  { value: "converted", label: "Converted" },
  { value: "declined", label: "Declined" },
];

const TRIGGER_LABEL: Record<string, string> = {
  calculator_match: "Calculator match",
  quote_request: "Quote request",
  ai_inquiry: "AI inquiry",
};

function safeParse<T>(raw: string | null | undefined): T {
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return {} as T;
  }
}

function formatLocation(loc: VendorLocationSummary): string {
  const parts = [loc.suburb, loc.region, loc.country].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "Location unknown";
}

function formatSystemTeaser(spec: VendorSystemSpec): string {
  const bits: string[] = [];
  if (typeof spec.pv_kw === "number") bits.push(`${spec.pv_kw} kWp PV`);
  if (typeof spec.battery_kwh === "number") bits.push(`${spec.battery_kwh} kWh battery`);
  if (typeof spec.generator_kw === "number") bits.push(`${spec.generator_kw} kW generator`);
  return bits.length > 0 ? bits.join(" + ") : "System spec pending";
}

interface UnlockedState {
  contact: VendorContactDetails;
  fullRow: VendorLeadRow;
}

interface Toast {
  kind: "info" | "error" | "warning";
  text: string;
  link?: { href: string; label: string };
}

export default function VendorLeadsInbox(
  props: VendorLeadsInboxProps,
): React.ReactElement {
  const [leads, setLeads] = useState<VendorLeadSummary[]>(props.initialLeads);
  const [unlockedById, setUnlockedById] = useState<Record<string, UnlockedState>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);

  async function handleStatusChange(
    lead: VendorLeadSummary,
    next: VendorLeadStatus,
  ): Promise<void> {
    const snapshot = lead;
    setLeads((prev) => prev.map((r) => (r.id === lead.id ? { ...r, status: next } : r)));
    setStatusBusyId(lead.id);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/vendor-leads/${lead.id}/status`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ status: next }),
      });
      if (res.status === 200) {
        const body = (await res.json().catch(() => ({}))) as {
          result?: { lead?: VendorLeadSummary };
        };
        const serverLead = body.result?.lead;
        if (serverLead) {
          setLeads((prev) => prev.map((r) => (r.id === lead.id ? serverLead : r)));
        }
        return;
      }
      setLeads((prev) => prev.map((r) => (r.id === lead.id ? snapshot : r)));
      setToast({ kind: "error", text: "Failed to update status — try again" });
    } catch {
      setLeads((prev) => prev.map((r) => (r.id === lead.id ? snapshot : r)));
      setToast({ kind: "error", text: "Failed to update status — try again" });
    } finally {
      setStatusBusyId(null);
    }
  }

  async function handleUnlock(lead: VendorLeadSummary): Promise<void> {
    setBusyId(lead.id);
    setToast(null);
    try {
      const res = await fetch(`/api/v1/vendor-leads/${lead.id}/unlock`, {
        method: "POST",
        credentials: "include",
      });
      const body = (await res.json().catch(() => ({}))) as {
        result?: { lead?: VendorLeadRow };
      };
      if (res.status === 200 || res.status === 409) {
        const fullRow = body.result?.lead;
        if (fullRow) {
          const contact = safeParse<VendorContactDetails>(fullRow.contact_details_json);
          setUnlockedById((prev) => ({ ...prev, [lead.id]: { contact, fullRow } }));
        }
        return;
      }
      if (res.status === 402) {
        setToast({
          kind: "warning",
          text: "Insufficient credits — top up at /credits",
          link: { href: "/credits", label: "Buy credits" },
        });
        return;
      }
      if (res.status === 403 || res.status === 404) {
        setToast({ kind: "error", text: "Lead unavailable" });
        return;
      }
      setToast({ kind: "error", text: "Network error" });
    } catch {
      setToast({ kind: "error", text: "Network error" });
    } finally {
      setBusyId(null);
    }
  }

  if (leads.length === 0) {
    return (
      <p className="text-slate-400 text-sm py-8 text-center">
        No leads yet. Quote requests from local users will appear here.
      </p>
    );
  }

  const unlockLabel = `Unlock for ${CREDIT_COSTS.vendor_lead_unlock} credit${CREDIT_COSTS.vendor_lead_unlock === 1 ? "" : "s"}`;

  return (
    <div>
      {toast && (
        <div
          role="alert"
          className={`mb-3 rounded-lg border px-3 py-2 text-sm ${
            toast.kind === "warning"
              ? "border-yellow-700 bg-yellow-500/10 text-yellow-200"
              : toast.kind === "error"
                ? "border-red-700 bg-red-500/10 text-red-200"
                : "border-slate-700 bg-slate-500/10 text-slate-200"
          }`}
        >
          <span>{toast.text}</span>
          {toast.link && (
            <>
              {" "}
              <Link href={toast.link.href} className="underline hover:text-white">
                {toast.link.label}
              </Link>
            </>
          )}
        </div>
      )}
      <div className="overflow-x-auto rounded-lg border border-slate-700">
        <table className="w-full text-sm">
          <thead className="bg-slate-800/50 text-slate-300">
            <tr>
              <th className="text-left px-3 py-2">Location</th>
              <th className="text-left px-3 py-2">System</th>
              <th className="text-left px-3 py-2">Source</th>
              <th className="text-left px-3 py-2">Status</th>
              <th className="text-right px-3 py-2">Actions</th>
            </tr>
          </thead>
          <tbody>
            {leads.map((lead) => {
              const location = safeParse<VendorLocationSummary>(lead.location_summary_json);
              const spec = safeParse<VendorSystemSpec>(lead.system_spec_json);
              const unlocked = unlockedById[lead.id];
              const expanded = unlocked != null;
              const busy = busyId === lead.id;
              return (
                <React.Fragment key={lead.id}>
                  <tr className="border-t border-slate-700 text-slate-200">
                    <td className="px-3 py-2">{formatLocation(location)}</td>
                    <td className="px-3 py-2">{formatSystemTeaser(spec)}</td>
                    <td className="px-3 py-2 text-slate-400">
                      {TRIGGER_LABEL[lead.trigger_type] ?? lead.trigger_type}
                    </td>
                    <td className="px-3 py-2">
                      <div className="flex flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <span className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_BADGE[lead.status] ?? "bg-slate-700 text-slate-300"}`}>
                            {lead.status}
                          </span>
                          <select
                            aria-label="Update lead status"
                            value=""
                            disabled={statusBusyId === lead.id}
                            onChange={(e) => {
                              const next = e.target.value as VendorLeadStatus;
                              if (next) void handleStatusChange(lead, next);
                            }}
                            className="bg-slate-800 border border-slate-700 rounded px-1 py-0.5 text-xs text-slate-200 disabled:opacity-60"
                          >
                            <option value="" disabled>
                              Update…
                            </option>
                            {STATUS_MUTATION_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        {lead.viewed_at != null && (
                          <span className="text-[10px] text-slate-400">
                            Viewed: {new Date(lead.viewed_at * 1000).toLocaleString()}
                          </span>
                        )}
                        {lead.contacted_at != null && (
                          <span className="text-[10px] text-slate-400">
                            Contacted: {new Date(lead.contacted_at * 1000).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {expanded ? (
                        <span className="text-xs text-slate-400">Unlocked</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handleUnlock(lead)}
                          disabled={busy}
                          className="px-3 py-1 rounded-md bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          {busy ? "Unlocking…" : unlockLabel}
                        </button>
                      )}
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="border-t border-slate-800 bg-slate-900/40">
                      <td colSpan={5} className="px-3 py-3">
                        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-200">
                          {unlocked.contact.name && (
                            <div><dt className="inline text-slate-400">Name: </dt><dd className="inline">{unlocked.contact.name}</dd></div>
                          )}
                          {unlocked.contact.email && (
                            <div><dt className="inline text-slate-400">Email: </dt><dd className="inline">{unlocked.contact.email}</dd></div>
                          )}
                          {unlocked.contact.phone && (
                            <div><dt className="inline text-slate-400">Phone: </dt><dd className="inline">{unlocked.contact.phone}</dd></div>
                          )}
                          {unlocked.fullRow.contact_preference && (
                            <div><dt className="inline text-slate-400">Prefers: </dt><dd className="inline">{unlocked.fullRow.contact_preference}</dd></div>
                          )}
                          {unlocked.contact.message && (
                            <div className="sm:col-span-2"><dt className="inline text-slate-400">Message: </dt><dd className="inline">{unlocked.contact.message}</dd></div>
                          )}
                        </dl>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
