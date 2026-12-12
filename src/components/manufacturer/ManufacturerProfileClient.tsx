"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import { useMfrAuthCheck } from "@/hooks/useMfrAuthCheck";

const REGION_LABELS: Record<string, string> = {
  north_america: "North America", europe: "Europe", asia_pacific: "Asia Pacific",
  middle_east: "Middle East", latin_america: "Latin America", africa: "Africa",
};
const REGIONS = Object.keys(REGION_LABELS);

const CHEMISTRY_OPTIONS = ["VRLA", "LiFePO4", "NiCd", "VLA"] as const;

// Vendor taxonomy (EBATT-325 / P15). Typed as string here (like profileStatus)
// to match this component's local-const idiom; the server's Zod enum is the
// validation authority.
const VENDOR_TYPE_LABELS: Record<string, string> = {
  battery: "Battery", dc_system: "DC System", both: "Both",
};
const VENDOR_TYPE_OPTIONS = Object.keys(VENDOR_TYPE_LABELS);

interface ProfileData {
  manufacturerName: string;
  country: string | null;
  profileStatus: string;
  vendorType: string;
  regionsServed: string[];
  chemistriesOffered: string[];
  minOrderValueUsd: number | null;
  typicalLeadTimeDays: number | null;
  acceptsRfq: boolean;
  maxCapacityAh: number | null;
  minCapacityAh: number | null;
  voltageRanges: number[];
  certifications: string[];
  notes: string | null;
}

const STATUS_COLORS: Record<string, string> = {
  active: "bg-green-500/20 text-green-300",
  pending: "bg-yellow-500/20 text-yellow-300",
  suspended: "bg-red-500/20 text-red-300",
};

export default function ManufacturerProfileClient(): React.ReactElement {
  const { state: authState } = useMfrAuthCheck();
  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [role, setRole] = useState<string>("viewer");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [certInput, setCertInput] = useState("");
  const [voltageInput, setVoltageInput] = useState("");

  const canEdit = role === "admin";

  const fetchProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/manufacturer/profile", { credentials: "include", cache: "no-store" });
      if (res.status === 404) {
        setError("No profile found. Contact the platform admin to set up your company profile.");
        return;
      }
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Request failed (${res.status})`);
      }
      const data = await res.json();
      setProfile(data.result?.profile ?? null);
      setRole(data.result?.role ?? "viewer");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load profile");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authState === "authenticated") fetchProfile();
  }, [authState, fetchProfile]);

  async function handleSave(): Promise<void> {
    if (!profile || !canEdit) return;
    setSaving(true); setSaveMsg(null);
    try {
      const { manufacturerName, country, profileStatus, ...editable } = profile;
      const res = await fetch("/api/v1/manufacturer/profile", {
        method: "PATCH", credentials: "include",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(editable),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        throw new Error(errData?.error?.message ?? `Save failed (${res.status})`);
      }
      setSaveMsg("Profile updated successfully.");
    } catch (err) {
      setSaveMsg(err instanceof Error ? err.message : "Failed to save profile");
    } finally { setSaving(false); }
  }

  function toggleArray<T>(arr: T[], item: T): T[] {
    return arr.includes(item) ? arr.filter((v) => v !== item) : [...arr, item];
  }

  function update(patch: Partial<ProfileData>): void {
    if (profile) setProfile({ ...profile, ...patch });
  }

  if (authState === "loading" || (authState === "authenticated" && loading)) {
    return <div className="min-h-screen bg-slate-950 flex items-center justify-center"><div className="text-slate-400">Loading...</div></div>;
  }
  if (authState === "unauthenticated") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="max-w-md text-center space-y-4">
          <div className="text-amber-400 text-lg font-medium">Manufacturer login required</div>
          <Link href="/manufacturer/login" className="inline-block px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors">Log in</Link>
        </div>
      </div>
    );
  }
  if (error || !profile) {
    return (
      <div className="min-h-screen bg-slate-950">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
          <Link href="/manufacturer/portal" className="text-sm text-blue-400 hover:text-blue-300 mb-4 inline-block">&larr; Back to Dashboard</Link>
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-red-300">{error ?? "Profile not found"}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <Link href="/manufacturer/portal" className="text-sm text-blue-400 hover:text-blue-300 mb-4 inline-block">&larr; Back to Dashboard</Link>

        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="text-2xl font-bold text-white">{profile.manufacturerName}</h1>
            {profile.country && <p className="text-sm text-slate-400 mt-1">{profile.country}</p>}
          </div>
          <span className={`px-2.5 py-1 rounded text-xs font-medium ${STATUS_COLORS[profile.profileStatus] ?? "bg-slate-700 text-slate-400"}`}>
            {profile.profileStatus}
          </span>
        </div>

        {!canEdit && (
          <div className="mb-4 rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-blue-300 text-sm">
            Profile is read-only. Contact your company admin to make changes.
          </div>
        )}

        <div className="space-y-6">
          {/* Regions Served */}
          <FieldSection title="Regions Served">
            <div className="flex flex-wrap gap-2">
              {REGIONS.map((r) => (
                <label key={r} className="flex items-center gap-1.5 text-sm text-slate-300">
                  <input type="checkbox" checked={profile.regionsServed.includes(r)} disabled={!canEdit}
                    onChange={() => update({ regionsServed: toggleArray(profile.regionsServed, r) })}
                    className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500" />
                  {REGION_LABELS[r] ?? r}
                </label>
              ))}
            </div>
          </FieldSection>

          {/* Chemistries Offered */}
          <FieldSection title="Chemistries Offered">
            <div className="flex flex-wrap gap-2">
              {CHEMISTRY_OPTIONS.map((c) => (
                <label key={c} className="flex items-center gap-1.5 text-sm text-slate-300">
                  <input type="checkbox" checked={profile.chemistriesOffered.includes(c)} disabled={!canEdit}
                    onChange={() => update({ chemistriesOffered: toggleArray(profile.chemistriesOffered, c) })}
                    className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500" />
                  {c}
                </label>
              ))}
            </div>
          </FieldSection>

          {/* Capacity Range */}
          <FieldSection title="Capacity Range (Ah)">
            <div className="flex gap-3 items-center">
              <NumericInput label="Min" value={profile.minCapacityAh} disabled={!canEdit}
                onChange={(v) => update({ minCapacityAh: v })} />
              <span className="text-slate-500">—</span>
              <NumericInput label="Max" value={profile.maxCapacityAh} disabled={!canEdit}
                onChange={(v) => update({ maxCapacityAh: v })} />
            </div>
          </FieldSection>

          {/* Min Order Value */}
          <FieldSection title="Minimum Order Value (USD)">
            <NumericInput label="" value={profile.minOrderValueUsd} disabled={!canEdit}
              onChange={(v) => update({ minOrderValueUsd: v })} integer />
          </FieldSection>

          {/* Typical Lead Time */}
          <FieldSection title="Typical Lead Time (days)">
            <NumericInput label="" value={profile.typicalLeadTimeDays} disabled={!canEdit}
              onChange={(v) => update({ typicalLeadTimeDays: v })} integer />
          </FieldSection>

          {/* Voltage Ranges */}
          <FieldSection title="Voltage Ranges">
            <div className="flex flex-wrap gap-1.5 mb-2">
              {profile.voltageRanges.map((v) => (
                <span key={v} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-sm text-slate-300 border border-slate-700">
                  {v}V
                  {canEdit && <button onClick={() => update({ voltageRanges: profile.voltageRanges.filter((x) => x !== v) })} className="text-slate-500 hover:text-red-400">&times;</button>}
                </span>
              ))}
            </div>
            {canEdit && (
              <div className="flex gap-2">
                <input type="number" value={voltageInput} onChange={(e) => setVoltageInput(e.target.value)} placeholder="e.g. 48"
                  className="w-24 rounded bg-slate-900 border border-slate-700 text-white text-sm px-2 py-1 focus:outline-none focus:border-blue-500" />
                <button onClick={() => { const v = parseInt(voltageInput); if (v > 0 && !profile.voltageRanges.includes(v)) { update({ voltageRanges: [...profile.voltageRanges, v] }); setVoltageInput(""); } }}
                  className="px-2 py-1 rounded bg-slate-700 text-slate-300 text-sm hover:bg-slate-600">Add</button>
              </div>
            )}
          </FieldSection>

          {/* Certifications */}
          <FieldSection title="Certifications">
            <div className="flex flex-wrap gap-1.5 mb-2">
              {profile.certifications.map((c) => (
                <span key={c} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 text-sm text-slate-300 border border-slate-700">
                  {c}
                  {canEdit && <button onClick={() => update({ certifications: profile.certifications.filter((x) => x !== c) })} className="text-slate-500 hover:text-red-400">&times;</button>}
                </span>
              ))}
            </div>
            {canEdit && (
              <div className="flex gap-2">
                <input type="text" value={certInput} onChange={(e) => setCertInput(e.target.value)} placeholder="e.g. ISO 9001"
                  className="flex-1 rounded bg-slate-900 border border-slate-700 text-white text-sm px-2 py-1 focus:outline-none focus:border-blue-500" />
                <button onClick={() => { const t = certInput.trim(); if (t && !profile.certifications.includes(t)) { update({ certifications: [...profile.certifications, t] }); setCertInput(""); } }}
                  className="px-2 py-1 rounded bg-slate-700 text-slate-300 text-sm hover:bg-slate-600">Add</button>
              </div>
            )}
          </FieldSection>

          {/* Accepts RFQ */}
          <FieldSection title="Accepting RFQs">
            <label className="flex items-center gap-2 text-sm text-slate-300">
              <input type="checkbox" checked={profile.acceptsRfq} disabled={!canEdit}
                onChange={() => update({ acceptsRfq: !profile.acceptsRfq })}
                className="rounded border-slate-600 bg-slate-800 text-blue-500 focus:ring-blue-500" />
              Currently accepting new RFQ requests
            </label>
          </FieldSection>

          {/* Vendor Type */}
          <FieldSection title="Vendor Type">
            <select
              value={profile.vendorType}
              disabled={!canEdit}
              onChange={(e) => update({ vendorType: e.target.value })}
              className="w-full sm:w-64 rounded bg-slate-900 border border-slate-700 text-white text-sm px-2 py-1 focus:outline-none focus:border-blue-500 disabled:opacity-60"
            >
              {VENDOR_TYPE_OPTIONS.map((v) => (
                <option key={v} value={v}>{VENDOR_TYPE_LABELS[v]}</option>
              ))}
            </select>
          </FieldSection>

          {/* Notes */}
          <FieldSection title="Notes">
            <textarea value={profile.notes ?? ""} disabled={!canEdit}
              onChange={(e) => update({ notes: e.target.value || null })} rows={3} maxLength={2000}
              className="w-full rounded-lg bg-slate-900 border border-slate-700 text-white text-sm px-3 py-2 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 disabled:opacity-60" />
          </FieldSection>

          {/* Save */}
          {canEdit && (
            <div className="flex items-center gap-3">
              <button onClick={handleSave} disabled={saving}
                className="px-6 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium transition-colors disabled:opacity-50">
                {saving ? "Saving..." : "Save Profile"}
              </button>
              {saveMsg && <p className={`text-sm ${saveMsg.includes("success") ? "text-green-400" : "text-red-400"}`}>{saveMsg}</p>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function FieldSection({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-4">
      <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider mb-3">{title}</h2>
      {children}
    </div>
  );
}

function NumericInput({ label, value, disabled, onChange, integer }: {
  label: string; value: number | null; disabled: boolean; onChange: (v: number | null) => void; integer?: boolean;
}): React.ReactElement {
  return (
    <div className="flex items-center gap-2">
      {label && <span className="text-sm text-slate-400 w-10">{label}</span>}
      <input type="number" value={value ?? ""} disabled={disabled} onChange={(e) => {
        const raw = e.target.value; if (raw === "") { onChange(null); return; }
        const v = integer ? parseInt(raw) : parseFloat(raw); if (!isNaN(v) && v > 0) onChange(v);
      }} className="w-32 rounded bg-slate-900 border border-slate-700 text-white text-sm px-2 py-1 focus:outline-none focus:border-blue-500 disabled:opacity-60" />
    </div>
  );
}
