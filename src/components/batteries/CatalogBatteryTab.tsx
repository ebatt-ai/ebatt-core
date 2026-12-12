"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { Search, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import Link from "next/link";
import BatteryFilters, {
  type BatteryFilterValues,
} from "./BatteryFilters";
import type {
  BatteryRow,
  DischargeRateMap,
  Pagination,
  PickerBattery,
} from "@/lib/batteries/schemas";
import { toBatteryChemistry } from "@/lib/batteries/chemistry-map";
import { INCOMPLETE_DISCHARGE_BADGE } from "@/lib/batteries/badge-copy";

const DEFAULT_FILTERS: BatteryFilterValues = {
  chemistry: "",
  voltage: "",
  minCapacity: "",
  maxCapacity: "",
};

const PAGE_SIZE = 20;

interface CatalogBatteryTabProps {
  onSelect: (battery: PickerBattery, dischargeRates: DischargeRateMap) => void;
  preFilterCalculatorType?: string;
  isOpen: boolean;
}

export default function CatalogBatteryTab({
  onSelect,
  preFilterCalculatorType,
  isOpen,
}: CatalogBatteryTabProps) {
  const [filters, setFilters] = useState<BatteryFilterValues>(DEFAULT_FILTERS);
  const [batteries, setBatteries] = useState<BatteryRow[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectingId, setSelectingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);
  const [page, setPage] = useState(1);
  const initializedRef = useRef(false);

  useEffect(() => {
    if (isOpen && !initializedRef.current) {
      initializedRef.current = true;
      if (preFilterCalculatorType) {
        const chemistry = toBatteryChemistry(preFilterCalculatorType);
        if (chemistry) {
          setFilters((prev) => ({ ...prev, chemistry }));
        }
      }
    }
    if (!isOpen) {
      initializedRef.current = false;
    }
  }, [isOpen, preFilterCalculatorType]);

  const fetchBatteries = useCallback(async () => {
    setLoading(true);
    setError(null);

    const params = new URLSearchParams();
    params.set("page", String(page));
    params.set("limit", String(PAGE_SIZE));
    params.set("sort", "model_name");
    params.set("order", "asc");

    if (filters.chemistry) params.set("chemistry", filters.chemistry);
    if (filters.voltage) params.set("voltage", filters.voltage);
    if (filters.minCapacity) params.set("min_capacity", filters.minCapacity);
    if (filters.maxCapacity) params.set("max_capacity", filters.maxCapacity);

    try {
      const res = await fetch(`/api/v1/batteries?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.status === 401) {
        setNeedsAuth(true);
        setBatteries([]);
        setPagination(null);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        throw new Error(`Failed to load batteries (${res.status})`);
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error?.message ?? "Failed to load batteries");
      }
      setNeedsAuth(false);
      setBatteries(data.result.batteries);
      setPagination(data.result.pagination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load batteries");
      setBatteries([]);
      setPagination(null);
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    if (isOpen) {
      fetchBatteries();
    }
  }, [isOpen, fetchBatteries]);

  const handleFilterChange = (newFilters: BatteryFilterValues) => {
    setFilters(newFilters);
    setPage(1);
  };

  const handleRowClick = async (battery: BatteryRow) => {
    setSelectingId(battery.id);
    try {
      const res = await fetch(`/api/v1/batteries/${battery.id}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Failed to load battery details (${res.status})`);
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error(data.error?.message ?? "Failed to load battery details");
      }
      const catalogBattery: PickerBattery = {
        ...data.result.battery,
        source: "catalog" as const,
      };
      onSelect(catalogBattery, data.result.discharge_rates ?? {});
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load battery details");
    } finally {
      setSelectingId(null);
    }
  };

  const totalPages = pagination?.total_pages ?? 0;

  return (
    <>
      {/* Filters */}
      <div className="px-6 py-3 border-b border-slate-700/50">
        <BatteryFilters
          filters={filters}
          onFilterChange={handleFilterChange}
          disabled={loading}
        />
      </div>

      {/* Table */}
      <div className="flex-1 overflow-auto px-6 py-3">
        {error && (
          <div className="mb-3 px-4 py-3 bg-red-900/30 border border-red-700/50 rounded-lg text-sm text-red-300">
            {error}
          </div>
        )}

        {needsAuth ? (
          <div className="flex items-center justify-center py-12">
            <div className="bg-amber-900/30 border border-amber-600/50 rounded-xl p-6 text-center max-w-sm">
              <p className="text-amber-200 mb-4">
                Sign in to browse the battery database and
                detailed discharge rate data.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 justify-center">
                <Link
                  href="/auth/signup"
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors text-center"
                >
                  Create Free Account
                </Link>
                <Link
                  href="/auth/login"
                  className="px-6 py-2.5 bg-slate-700 hover:bg-slate-600 text-white font-medium rounded-lg transition-colors text-center"
                >
                  Log in
                </Link>
              </div>
            </div>
          </div>
        ) : loading && batteries.length === 0 ? (
          <div className="flex items-center justify-center py-16">
            <Loader2 size={24} className="animate-spin text-slate-400" />
            <span className="ml-3 text-slate-400">
              Loading batteries...
            </span>
          </div>
        ) : batteries.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-slate-400">
            <Search size={32} className="mb-3 opacity-50" />
            <p className="text-sm">No batteries match your filters</p>
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-700 text-xs text-slate-400 uppercase tracking-wider">
                <th className="text-left py-2 pr-3">Model</th>
                <th className="text-left py-2 pr-3 hidden sm:table-cell">
                  Chemistry
                </th>
                <th className="text-right py-2 pr-3">Voltage</th>
                <th className="text-right py-2 pr-3">Capacity</th>
                <th className="text-right py-2 pr-3 hidden md:table-cell">
                  Weight
                </th>
              </tr>
            </thead>
            <tbody>
              {batteries.map((b) => (
                <tr
                  key={b.id}
                  onClick={() =>
                    selectingId === null && handleRowClick(b)
                  }
                  className={`border-b border-slate-800 transition-colors cursor-pointer ${
                    selectingId === b.id
                      ? "bg-cyan-900/30"
                      : "hover:bg-slate-800/70"
                  }`}
                >
                  <td className="py-2.5 pr-3">
                    <div className="font-medium text-white">
                      {b.model_name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {b.manufacturer}
                    </div>
                    {b.has_discharge_data === false && (
                      <div className="text-xs text-amber-400 mt-0.5">
                        {INCOMPLETE_DISCHARGE_BADGE}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5 pr-3 text-slate-300 hidden sm:table-cell">
                    {b.chemistry}
                  </td>
                  <td className="py-2.5 pr-3 text-right text-slate-300 tabular-nums">
                    {b.nominal_voltage}V
                  </td>
                  <td className="py-2.5 pr-3 text-right text-slate-300 tabular-nums">
                    {b.nominal_capacity_ah} Ah
                  </td>
                  <td className="py-2.5 pr-3 text-right text-slate-300 tabular-nums hidden md:table-cell">
                    {b.weight_kg !== null ? `${b.weight_kg} kg` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination footer */}
      {pagination && totalPages > 1 && (
        <div className="flex items-center justify-between px-6 py-3 border-t border-slate-700 text-sm">
          <span className="text-slate-400">
            {pagination.total} batteries &middot; Page {page} of{" "}
            {totalPages}
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1 || loading}
              className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft size={16} />
            </button>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages || loading}
              className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-300 hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Loading overlay for row selection */}
      {selectingId !== null && (
        <div className="absolute inset-0 bg-slate-900/50 flex items-center justify-center rounded-2xl">
          <div className="flex items-center gap-3 bg-slate-800 px-6 py-3 rounded-xl border border-slate-700">
            <Loader2 size={20} className="animate-spin text-cyan-400" />
            <span className="text-slate-200">Loading battery data...</span>
          </div>
        </div>
      )}
    </>
  );
}
