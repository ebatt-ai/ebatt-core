"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Loader2 } from "lucide-react";
import type {
  BatteryRow as BatteryRowType,
  DischargeRateMap,
} from "@/lib/batteries/schemas";
import DischargeRateTable from "./DischargeRateTable";

interface BatteryDetail {
  battery: BatteryRowType;
  discharge_rates: DischargeRateMap;
}

export default function BatteryDetailClient() {
  const params = useParams<{ id: string }>();
  const [data, setData] = useState<BatteryDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);

  // Auth check
  useEffect(() => {
    fetch("/api/auth/check", { credentials: "include", cache: "no-store" })
      .then((res) => setIsAuthenticated(res.ok))
      .catch(() => setIsAuthenticated(false));
  }, []);

  // Fetch battery detail
  useEffect(() => {
    if (isAuthenticated === null || !isAuthenticated) return;
    if (!params.id) return;

    const controller = new AbortController();
    setLoading(true);
    setError(null);

    fetch(`/api/v1/batteries/${params.id}`, {
      credentials: "include",
      cache: "no-store",
      signal: controller.signal,
    })
      .then((res) => res.json())
      .then((json) => {
        if (json.success) {
          setData(json.result);
        } else if (json.error?.message === "Battery not found") {
          setError("not_found");
        } else {
          setError(json.error?.message ?? "Failed to load battery");
        }
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Failed to load battery. Please try again.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [isAuthenticated, params.id]);

  // Auth prompt
  if (isAuthenticated === false) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <h1 className="text-3xl font-bold text-white mb-6">Battery Detail</h1>
        <div className="card p-8 text-center">
          <div className="bg-amber-900/30 border border-amber-600/50 rounded-xl p-6 mb-6">
            <p className="text-amber-200 text-lg mb-4">
              Sign in to view battery specifications and discharge rate data.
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

  // Loading
  if (isAuthenticated === null || loading) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <div className="flex items-center justify-center py-20">
          <Loader2 size={32} className="animate-spin text-blue-400" />
        </div>
      </div>
    );
  }

  // 404
  if (error === "not_found") {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <Link
          href="/batteries"
          className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 mb-6"
        >
          <ArrowLeft size={16} /> Back to Battery Data
        </Link>
        <div className="card p-8 text-center">
          <p className="text-slate-300 text-lg">Battery not found.</p>
          <p className="text-slate-400 mt-2">
            The requested battery may have been removed or the ID is invalid.
          </p>
        </div>
      </div>
    );
  }

  // Error
  if (error) {
    return (
      <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <Link
          href="/batteries"
          className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 mb-6"
        >
          <ArrowLeft size={16} /> Back to Battery Data
        </Link>
        <div className="bg-red-900/30 border border-red-600/50 rounded-xl p-4">
          <p className="text-red-200">{error}</p>
        </div>
      </div>
    );
  }

  if (!data) return null;
  const { battery, discharge_rates } = data;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      <Link
        href="/batteries"
        className="text-blue-400 hover:text-blue-300 inline-flex items-center gap-1 mb-6"
      >
        <ArrowLeft size={16} /> Back to Battery Data
      </Link>

      {/* Battery specs card */}
      <div className="card p-6 mb-6">
        <h1 className="text-2xl font-bold text-white mb-1">
          {battery.model_name}
        </h1>
        <p className="text-slate-400 mb-6">
          {battery.manufacturer}
          {battery.product_range ? ` — ${battery.product_range}` : ""}
        </p>

        <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
          <SpecItem label="Chemistry" value={battery.chemistry} />
          <SpecItem
            label="Nominal Voltage"
            value={`${battery.nominal_voltage}V`}
          />
          <SpecItem
            label="Capacity"
            value={`${battery.nominal_capacity_ah} Ah`}
          />
          <SpecItem label="Cell Count" value={String(battery.cell_count)} />
          <SpecItem
            label="Weight"
            value={
              battery.weight_kg !== null ? `${battery.weight_kg} kg` : "—"
            }
          />
          <SpecItem
            label="Dimensions"
            value={`${battery.dimensions.length_mm} x ${battery.dimensions.width_mm} x ${battery.dimensions.height_mm} mm`}
          />
          <SpecItem
            label="Design Life"
            value={
              battery.design_life_years !== null
                ? `${battery.design_life_years} years`
                : "—"
            }
          />
          <SpecItem
            label="Rating basis"
            value={battery.rating_basis
              ? `${battery.rating_basis.capacity_rate_hours} h to ${battery.rating_basis.end_cell_voltage} V/cell at ${battery.rating_basis.capacity_ref_temp_c} °C`
              : "—"}
          />
        </div>
      </div>

      {/* Discharge rate table */}
      <div className="card p-6">
        <h2 className="text-xl font-bold text-white mb-4">
          Discharge Rates (Amps)
        </h2>
        <DischargeRateTable dischargeRates={discharge_rates} />
      </div>
    </div>
  );
}

function SpecItem({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-400 font-medium">{label}</dt>
      <dd className="text-slate-200 mt-0.5">{value}</dd>
    </div>
  );
}
