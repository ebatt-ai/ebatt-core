"use client";

import React from "react";

export const CHEMISTRIES = [
  { value: "", label: "Select chemistry..." },
  { value: "VRLA", label: "VRLA (Valve-Regulated Lead-Acid)" },
  { value: "VLA", label: "VLA (Vented Lead-Acid)" },
  { value: "LiFePO4", label: "LiFePO4 (Lithium Iron Phosphate)" },
  { value: "NiCd", label: "NiCd (Nickel-Cadmium)" },
  { value: "any", label: "Any / No Preference" },
] as const;

export const REGIONS = [
  { value: "", label: "Select region..." },
  { value: "north_america", label: "North America" },
  { value: "europe", label: "Europe" },
  { value: "asia_pacific", label: "Asia Pacific" },
  { value: "middle_east", label: "Middle East" },
  { value: "latin_america", label: "Latin America" },
  { value: "africa", label: "Africa" },
] as const;

export const URGENCIES = [
  { value: "urgent", label: "Urgent", desc: "Need response within 1 week" },
  { value: "standard", label: "Standard", desc: "Response within 2-4 weeks" },
  { value: "flexible", label: "Flexible", desc: "No rush, best price" },
] as const;

export const inputClass = "w-full rounded-lg bg-slate-800 border border-slate-700 px-3 py-2 text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:ring-1 focus:ring-blue-500 outline-none";

export function FormField({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div>
      <label className="block text-sm font-medium text-slate-300 mb-1.5">{label}</label>
      {children}
    </div>
  );
}

interface UrgencySelectorProps {
  value: string;
  onChange: (value: string) => void;
}

export function UrgencySelector({ value, onChange }: UrgencySelectorProps): React.ReactElement {
  return (
    <div className="grid grid-cols-3 gap-3">
      {URGENCIES.map((u) => (
        <button
          key={u.value}
          type="button"
          onClick={() => onChange(u.value)}
          className={`rounded-lg border p-3 text-left transition-colors ${
            value === u.value
              ? "border-blue-500 bg-blue-500/10 text-blue-300"
              : "border-slate-700 bg-slate-800 text-slate-400 hover:border-slate-600"
          }`}
        >
          <div className="text-sm font-medium">{u.label}</div>
          <div className="text-xs mt-0.5 opacity-70">{u.desc}</div>
        </button>
      ))}
    </div>
  );
}
