"use client";

import { useState, useEffect, useCallback } from "react";
import { X, Search, Loader2 } from "lucide-react";
import type { CabinetRow, CabinetCategory } from "@/lib/cabinets/types";
import { CABINET_CATEGORY_LABELS, CABINET_CATEGORIES } from "@/lib/cabinets/types";

interface CabinetPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelect: (cabinet: CabinetRow) => void;
  /** Seeds the category filter when the modal opens (EBATT-253 Sprint 2). */
  initialCategory?: CabinetCategory | "";
}

export default function CabinetPickerModal({
  isOpen,
  onClose,
  onSelect,
  initialCategory = "",
}: CabinetPickerModalProps): React.ReactElement | null {
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<CabinetCategory | "">(initialCategory);
  const [cabinets, setCabinets] = useState<CabinetRow[]>([]);
  const [loading, setLoading] = useState(false);

  const fetchCabinets = useCallback(async (q: string, cat: string) => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (q.trim()) params.set("query", q.trim());
      if (cat) params.set("category", cat);
      const res = await fetch(`/api/v1/cabinets/search?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        setCabinets(data.result?.cabinets ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  // The modal stays mounted between opens (parent renders it unconditionally and
  // it returns null when closed), so the useState seed only runs once. Re-seed
  // the category filter each time it opens so initialCategory takes effect.
  useEffect(() => {
    if (isOpen) setCategoryFilter(initialCategory);
  }, [isOpen, initialCategory]);

  useEffect(() => {
    if (!isOpen) return;
    const timer = setTimeout(() => fetchCabinets(query, categoryFilter), 250);
    return () => clearTimeout(timer);
  }, [isOpen, query, categoryFilter, fetchCabinets]);

  useEffect(() => {
    const handleEscape = (e: KeyboardEvent): void => {
      if (e.key === "Escape" && isOpen) onClose();
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="relative w-full max-w-3xl max-h-[85vh] bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-700">
          <div>
            <h2 className="text-lg font-semibold text-white">Select Cabinet</h2>
            <p className="text-xs text-slate-400">Choose a cabinet to populate dimensions</p>
          </div>
          <button onClick={onClose} className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors">
            <X size={20} />
          </button>
        </div>

        {/* Search + filters */}
        <div className="px-6 py-3 space-y-2 border-b border-slate-800">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, NEMA rating, IP rating..."
              className="w-full pl-10 pr-3 py-2 rounded-lg bg-slate-800 border border-slate-600 text-sm text-slate-200 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              autoFocus
            />
          </div>
          <div className="flex gap-1.5 flex-wrap">
            <CategoryChip label="All" active={categoryFilter === ""} onClick={() => setCategoryFilter("")} />
            {CABINET_CATEGORIES.map((cat) => (
              <CategoryChip
                key={cat}
                label={CABINET_CATEGORY_LABELS[cat]}
                active={categoryFilter === cat}
                onClick={() => setCategoryFilter(cat)}
              />
            ))}
          </div>
        </div>

        {/* Results */}
        <div className="flex-1 overflow-y-auto px-6 py-3 space-y-2">
          {loading && (
            <div className="flex justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
            </div>
          )}
          {!loading && cabinets.length === 0 && (
            <p className="text-center text-sm text-slate-500 py-8">No cabinets found</p>
          )}
          {!loading && cabinets.map((cab) => (
            <button
              key={cab.id}
              onClick={() => onSelect(cab)}
              className="w-full text-left rounded-lg border border-slate-700 bg-slate-800/50 p-3 hover:border-emerald-500/50 hover:bg-slate-800 transition-colors"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-white">{cab.name}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    {CABINET_CATEGORY_LABELS[cab.category]} · {cab.mounting_type.replace(/_/g, " ")}
                    {cab.nema_rating ? ` · NEMA ${cab.nema_rating}` : ""}
                    {cab.ip_rating ? ` · ${cab.ip_rating}` : ""}
                  </div>
                </div>
                <span className="text-xs text-emerald-400 font-medium shrink-0">Select</span>
              </div>
              <div className="grid grid-cols-3 gap-2 mt-2 text-xs">
                <Stat label="Outer" value={`${cab.width_mm}×${cab.depth_mm}×${cab.height_mm}`} />
                <Stat label="Compartments" value={String(cab.compartments)} />
                <Stat label="Wall" value={`${cab.wall_thickness_mm}mm`} />
              </div>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function CategoryChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }): React.ReactElement {
  return (
    <button
      onClick={onClick}
      className={`px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${
        active ? "bg-emerald-600 text-white" : "bg-slate-800 text-slate-400 hover:text-slate-200"
      }`}
    >
      {label}
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div>
      <span className="text-slate-500">{label}: </span>
      <span className="text-slate-300">{value}</span>
    </div>
  );
}
