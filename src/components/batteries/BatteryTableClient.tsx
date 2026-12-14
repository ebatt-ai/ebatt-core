"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { ChevronUp, ChevronDown, Loader2 } from "lucide-react";
import type { BatteryRow as BatteryRowType, Pagination } from "@/lib/batteries/schemas";
import { SORT_FIELDS, SORT_ORDERS } from "@/lib/batteries/schemas";
import { useAdminAuth } from "@/hooks/useAdminAuth";
import BatteryFilters, { PUBLIC_BATTERY_CHEMISTRIES, type BatteryFilterValues } from "./BatteryFilters";
import BatteryRow from "./BatteryRow";
import { CsvImportExportButtons } from "./CsvImportExportButtons";

type SortField = (typeof SORT_FIELDS)[number];
type SortOrder = (typeof SORT_ORDERS)[number];

function readFiltersFromParams(params: URLSearchParams): BatteryFilterValues {
  return {
    chemistry: params.get("chemistry") ?? "",
    voltage: params.get("voltage") ?? "",
    minCapacity: params.get("min_capacity") ?? "",
    maxCapacity: params.get("max_capacity") ?? "",
  };
}

export default function BatteryTableClient() {
  const router = useRouter();
  const searchParams = useSearchParams();

  // State
  const [filters, setFilters] = useState<BatteryFilterValues>(() =>
    readFiltersFromParams(searchParams),
  );
  const [sort, setSort] = useState<SortField>(
    (searchParams.get("sort") as SortField) || "model_name",
  );
  const [order, setOrder] = useState<SortOrder>(
    (searchParams.get("order") as SortOrder) || "asc",
  );
  const [page, setPage] = useState(
    parseInt(searchParams.get("page") ?? "1", 10) || 1,
  );
  const [batteries, setBatteries] = useState<BatteryRowType[]>([]);
  const [pagination, setPagination] = useState<Pagination | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const { state: authState } = useAdminAuth();
  const isAuthenticated = authState === "ready";

  // Build URL params and sync to URL
  const buildQueryString = useCallback((): string => {
    const params = new URLSearchParams();
    if (filters.chemistry) params.set("chemistry", filters.chemistry);
    if (filters.voltage) params.set("voltage", filters.voltage);
    if (filters.minCapacity) params.set("min_capacity", filters.minCapacity);
    if (filters.maxCapacity) params.set("max_capacity", filters.maxCapacity);
    params.set("sort", sort);
    params.set("order", order);
    params.set("page", String(page));
    params.set("limit", "50");
    return params.toString();
  }, [filters, sort, order, page]);

  // Fetch batteries
  useEffect(() => {
    if (authState === "loading") return; // Wait for auth check
    if (!isAuthenticated) {
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    const qs = buildQueryString();

    setLoading(true);
    setError(null);

    // Update URL without navigation
    router.replace(`/batteries?${qs}`, { scroll: false });

    fetch(`/api/v1/batteries?${qs}`, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          setBatteries(data.result.batteries);
          setPagination(data.result.pagination);
        } else {
          setError(data.error?.message ?? "Failed to load batteries");
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Failed to load batteries. Please try again.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [authState, isAuthenticated, buildQueryString, router, refreshKey]);

  const handleFilterChange = (newFilters: BatteryFilterValues) => {
    setFilters(newFilters);
    setPage(1);
  };

  const handleSort = (field: SortField) => {
    if (sort === field) {
      setOrder(order === "asc" ? "desc" : "asc");
    } else {
      setSort(field);
      setOrder("asc");
    }
    setPage(1);
  };

  const SortIcon = ({ field }: { field: SortField }) => {
    if (sort !== field) return null;
    return order === "asc" ? (
      <ChevronUp size={14} className="inline ml-1" />
    ) : (
      <ChevronDown size={14} className="inline ml-1" />
    );
  };

  if (authState === "loading") {
    return (
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex items-center justify-center py-20">
          <Loader2 size={32} className="animate-spin text-blue-400" />
        </div>
      </div>
    );
  }

  if (authState === "unauthenticated") {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <h1 className="text-3xl font-bold text-white mb-6">Battery Data</h1>
        <div className="card p-8 text-center">
          <div className="bg-amber-900/30 border border-amber-600/50 rounded-xl p-6 mb-6">
            <p className="text-amber-200 text-lg mb-4">
              Sign in to access the battery database.
            </p>
            <div className="flex flex-col sm:flex-row gap-3 justify-center">
              <Link href="/auth/signup" className="btn-primary">
                Create Free Account
              </Link>
              <Link
                href="/auth/login"
                className="btn-secondary px-6 py-3 text-slate-200"
              >
                Log in
              </Link>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (authState === "forbidden") {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center px-4">
        <div className="bg-red-900/30 border border-red-600/40 rounded-lg p-6 max-w-md text-center">
          <h2 className="text-lg font-semibold text-red-200 mb-2">
            Access Denied
          </h2>
          <p className="text-slate-300">
            You do not have admin privileges to access this page.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <div className="mb-6">
        <h1 className="text-3xl font-bold text-white mb-2">Battery Data</h1>
        <p className="text-slate-400">
          Browse {pagination?.total ?? "..."} battery models with discharge rate
          data.
        </p>
      </div>

      {/*
        #947: the discharge-rates import endpoint shipped with no caller, so a
        discharge CSV could only be uploaded as `?type=batteries` — where it
        failed on missing headers and was reported as a success. This selector
        is the only way to reach it from the app.
      */}
      <CsvImportExportButtons
        onImportSuccess={() => setRefreshKey((k) => k + 1)}
        importTypes={[
          {
            label: "Batteries",
            importUrl: "/api/v1/batteries/import?type=batteries",
            exportUrl: "/api/v1/batteries/export?type=batteries",
            exportFallbackFilename: "batteries-export.csv",
            errorNoun: "battery",
          },
          {
            label: "Discharge rates",
            importUrl: "/api/v1/batteries/import?type=discharge_rates",
            exportUrl: "/api/v1/batteries/export?type=discharge_rates",
            exportFallbackFilename: "discharge-rates-export.csv",
            errorNoun: "discharge rate",
          },
        ]}
      />

      {/* Filters */}
      <div className="card p-4 mb-6">
        <BatteryFilters
          filters={filters}
          onFilterChange={handleFilterChange}
          disabled={loading}
          chemistries={PUBLIC_BATTERY_CHEMISTRIES}
        />
      </div>

      {/* Error */}
      {error && (
        <div className="bg-red-900/30 border border-red-600/50 rounded-xl p-4 mb-6">
          <p className="text-red-200">{error}</p>
        </div>
      )}

      {/* Table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-slate-800 border-b border-slate-600">
                <th
                  onClick={() => handleSort("model_name")}
                  className="px-4 py-3 text-left font-semibold text-slate-200 cursor-pointer hover:text-blue-400 transition-colors"
                >
                  Model <SortIcon field="model_name" />
                </th>
                <th
                  onClick={() => handleSort("chemistry")}
                  className="px-4 py-3 text-left font-semibold text-slate-200 cursor-pointer hover:text-blue-400 transition-colors"
                >
                  Chemistry <SortIcon field="chemistry" />
                </th>
                <th
                  onClick={() => handleSort("nominal_voltage")}
                  className="px-4 py-3 text-right font-semibold text-slate-200 cursor-pointer hover:text-blue-400 transition-colors"
                >
                  Voltage <SortIcon field="nominal_voltage" />
                </th>
                <th
                  onClick={() => handleSort("nominal_capacity_ah")}
                  className="px-4 py-3 text-right font-semibold text-slate-200 cursor-pointer hover:text-blue-400 transition-colors"
                >
                  Capacity <SortIcon field="nominal_capacity_ah" />
                </th>
                <th
                  onClick={() => handleSort("weight_kg")}
                  className="px-4 py-3 text-right font-semibold text-slate-200 cursor-pointer hover:text-blue-400 transition-colors hidden md:table-cell"
                >
                  Weight <SortIcon field="weight_kg" />
                </th>
                <th className="px-4 py-3 text-left font-semibold text-slate-200 hidden lg:table-cell">
                  Dimensions
                </th>
              </tr>
            </thead>
            <tbody>
              {loading && batteries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-16 text-center">
                    <Loader2
                      size={24}
                      className="animate-spin text-blue-400 mx-auto"
                    />
                  </td>
                </tr>
              ) : batteries.length === 0 ? (
                <tr>
                  <td
                    colSpan={6}
                    className="px-4 py-16 text-center text-slate-400"
                  >
                    No batteries match your filters.
                  </td>
                </tr>
              ) : (
                batteries.map((battery, idx) => (
                  <BatteryRow
                    key={battery.id}
                    battery={battery}
                    isEven={idx % 2 === 0}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {pagination && pagination.total_pages > 1 && (
        <div className="flex items-center justify-between mt-4">
          <p className="text-sm text-slate-400">
            Page {pagination.page} of {pagination.total_pages} ({pagination.total}{" "}
            batteries)
          </p>
          <div className="flex gap-2">
            <button
              onClick={() => setPage(Math.max(1, page - 1))}
              disabled={page <= 1 || loading}
              className="btn-secondary px-4 py-2 text-sm text-slate-200 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              onClick={() =>
                setPage(Math.min(pagination.total_pages, page + 1))
              }
              disabled={page >= pagination.total_pages || loading}
              className="btn-secondary px-4 py-2 text-sm text-slate-200 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
