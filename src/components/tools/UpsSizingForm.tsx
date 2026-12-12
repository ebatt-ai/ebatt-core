"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { UpsEligibleProduct } from "@/lib/batteries/ups-eligible";
import type { UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";
import { UpsResultPanel } from "@/components/tools/UpsResultPanel";
import { UpsReportDownload } from "@/components/tools/UpsReportDownload";

/** Never print a bare unit for a value the catalogue does not state (Claim ↔ Effect). */
export function productLabel(product: UpsEligibleProduct): string {
  const cells =
    product.cells_in_series === null ? "cells not stated" : `${product.cells_in_series} cells`;
  return (
    `${product.manufacturer_name} — ${product.model_name} ` +
    `(${product.nominal_voltage} V, ${product.nominal_capacity_ah} Ah, ${cells})`
  );
}

interface ProductsEnvelope {
  success: boolean;
  result?: { products?: UpsEligibleProduct[] };
}

interface SizingEnvelope {
  success: boolean;
  result?: UpsSizingResult;
  error?: { message?: string };
}

const LOAD_ERROR = "Could not load the product list.";
const SIZING_ERROR = "The UPS sizing request failed.";

const inputClass =
  "w-full rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100 " +
  "focus:border-slate-500 focus:outline-none";
const labelClass = "block text-sm font-medium text-slate-300 mb-1";

export function UpsSizingForm() {
  const [products, setProducts] = useState<UpsEligibleProduct[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [batteryId, setBatteryId] = useState("");
  const [loadKw, setLoadKw] = useState("6");
  const [durationMinutes, setDurationMinutes] = useState("120");
  const [endVoltageV, setEndVoltageV] = useState("46");
  const [temperature, setTemperature] = useState("25");
  const [designMargin, setDesignMargin] = useState("");
  const [endOfLifeFraction, setEndOfLifeFraction] = useState("");
  const [result, setResult] = useState<UpsSizingResult | null>(null);
  const [resultProduct, setResultProduct] = useState<UpsEligibleProduct | null>(null);
  const [sizingError, setSizingError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadProducts(): Promise<void> {
      try {
        const response = await fetch("/api/v1/batteries/ups-eligible");
        const payload = (await response.json()) as ProductsEnvelope;
        if (!active) return;
        if (response.ok && payload.success && Array.isArray(payload.result?.products)) {
          setProducts(payload.result.products);
        } else {
          setLoadError(LOAD_ERROR);
          setProducts([]);
        }
      } catch {
        if (!active) return;
        setLoadError(LOAD_ERROR);
        setProducts([]);
      }
    }
    void loadProducts();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setPending(true);
    setSizingError(null);
    setResult(null);
    setResultProduct(null);
    const chosen = products?.find((product) => String(product.id) === batteryId) ?? null;
    const body: Record<string, number> = {
      batteryId: Number(batteryId),
      loadKw: Number(loadKw),
      durationMinutes: Number(durationMinutes),
      endVoltageV: Number(endVoltageV),
      temperature: Number(temperature),
    };
    if (designMargin.trim() !== "") body.designMargin = Number(designMargin);
    if (endOfLifeFraction.trim() !== "") body.endOfLifeFraction = Number(endOfLifeFraction);
    try {
      const response = await fetch("/api/v1/calculate/ups", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const payload = (await response.json()) as SizingEnvelope;
      if (!response.ok || !payload.success || !payload.result) {
        setSizingError(payload.error?.message ?? SIZING_ERROR);
        return;
      }
      setResult(payload.result);
      setResultProduct(chosen);
    } catch {
      setSizingError(SIZING_ERROR);
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      data-testid="ups-sizing-form"
      onSubmit={handleSubmit}
      className="max-w-xl space-y-4 rounded-lg border border-slate-800 bg-slate-900/40 p-6"
    >
      <div>
        <label htmlFor="ups-product" className={labelClass}>
          Product
        </label>
        {loadError !== null ? (
          <p role="alert" className="text-sm text-red-400">
            {loadError}
          </p>
        ) : products === null ? (
          <p className="text-sm text-slate-400">Loading products…</p>
        ) : products.length === 0 ? (
          <p role="alert" className="text-sm text-amber-300">
            No product with a stored constant-power table is available.
          </p>
        ) : (
          <select
            id="ups-product"
            value={batteryId}
            onChange={(event) => setBatteryId(event.target.value)}
            className={inputClass}
          >
            <option value="" disabled>
              Choose a product
            </option>
            {products.map((product) => (
              <option key={product.id} value={String(product.id)}>
                {productLabel(product)}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="ups-load-kw" className={labelClass}>
            Load (kW)
          </label>
          <input
            id="ups-load-kw"
            type="number"
            min="0.1"
            step="any"
            required
            value={loadKw}
            onChange={(event) => setLoadKw(event.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="ups-duration-minutes" className={labelClass}>
            Duration (minutes)
          </label>
          <input
            id="ups-duration-minutes"
            type="number"
            min="1"
            step="1"
            required
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(event.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="ups-end-voltage-v" className={labelClass}>
            End voltage (V)
          </label>
          <input
            id="ups-end-voltage-v"
            type="number"
            min="1"
            step="any"
            required
            value={endVoltageV}
            onChange={(event) => setEndVoltageV(event.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="ups-temperature-c" className={labelClass}>
            Design temperature (°C)
          </label>
          <input
            id="ups-temperature-c"
            type="number"
            min="-40"
            max="60"
            step="any"
            required
            value={temperature}
            onChange={(event) => setTemperature(event.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="ups-design-margin" className={labelClass}>
            Design margin (optional)
          </label>
          <input
            id="ups-design-margin"
            type="number"
            min="1"
            max="2"
            step="any"
            value={designMargin}
            onChange={(event) => setDesignMargin(event.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="ups-end-of-life-fraction" className={labelClass}>
            End-of-life fraction (optional)
          </label>
          <input
            id="ups-end-of-life-fraction"
            type="number"
            min="0.001"
            max="1"
            step="any"
            value={endOfLifeFraction}
            onChange={(event) => setEndOfLifeFraction(event.target.value)}
            className={inputClass}
          />
        </div>
      </div>

      <button
        type="submit"
        id="ups-size-submit"
        disabled={pending || batteryId === ""}
        className="rounded-md bg-sky-600 px-4 py-2 font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? "Sizing…" : "Size UPS"}
      </button>

      {sizingError !== null ? (
        <p role="alert" className="text-sm text-red-400">
          {sizingError}
        </p>
      ) : null}
      {result !== null ? (
        <div data-testid="ups-result">
          <UpsResultPanel result={result} />
          {resultProduct !== null ? (
            <UpsReportDownload result={result} product={resultProduct} />
          ) : null}
        </div>
      ) : null}
    </form>
  );
}
