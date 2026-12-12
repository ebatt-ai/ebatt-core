"use client";
/**
 * VendorListingForm — config-driven category form (EBATT-228b Sprint 2, spec §2.4 / §4.2).
 * Common fields render first, then per-category spec fields driven by CATEGORY_FIELD_CONFIG.
 * Field names mirror src/lib/vendor-listings/listings-schemas.ts specificationsSchema verbatim.
 */
import React, { useState } from "react";
import {
  vendorListingCreateSchema,
  vendorListingUpdateSchema,
} from "@/lib/vendor-listings/listings-schemas";
import type { VendorListingCategory, VendorListingRow } from "@/lib/vendor-listings/types";

export interface VendorListingFormProps {
  mode: "create" | "edit";
  initialData?: VendorListingRow;
  onSuccess?: (listing: VendorListingRow) => void;
  onCancel?: () => void;
}

interface FieldDef {
  name: string;
  label: string;
  type: "number" | "text" | "select";
  options?: { value: string; label: string }[];
  required?: boolean;
  step?: number;
  min?: number;
  max?: number;
}

const CATEGORY_FIELD_CONFIG: Record<VendorListingCategory, FieldDef[]> = {
  solar_pv: [
    { name: "wattage", label: "Wattage (W)", type: "number", required: true, min: 0, step: 1 },
    { name: "efficiency", label: "Efficiency (%)", type: "number", required: true, min: 0, max: 100, step: 0.1 },
    { name: "dimensions", label: "Dimensions (mm)", type: "text", required: true },
  ],
  battery: [
    {
      name: "chemistry", label: "Chemistry", type: "select", required: true,
      options: [
        { value: "LiFePO4", label: "LiFePO4" },
        { value: "NMC", label: "NMC" },
        { value: "VRLA", label: "VRLA" },
        { value: "NiCd", label: "NiCd" },
      ],
    },
    { name: "capacity_kwh", label: "Capacity (kWh)", type: "number", required: true, min: 0, step: 0.1 },
    { name: "voltage", label: "Voltage (V)", type: "number", required: true, min: 0, step: 1 },
    { name: "cycle_life", label: "Cycle life", type: "number", required: true, min: 0, step: 1 },
  ],
  inverter: [
    { name: "power_kw", label: "Power (kW)", type: "number", required: true, min: 0, step: 0.1 },
    {
      name: "type", label: "Type", type: "select", required: true,
      options: [
        { value: "hybrid", label: "Hybrid" },
        { value: "off-grid", label: "Off-grid" },
        { value: "grid-tie", label: "Grid-tie" },
      ],
    },
    { name: "voltage_range", label: "Voltage range", type: "text", required: true },
  ],
  generator: [
    {
      name: "fuel_type", label: "Fuel type", type: "select", required: true,
      options: [
        { value: "diesel", label: "Diesel" },
        { value: "petrol", label: "Petrol" },
        { value: "lpg", label: "LPG" },
        { value: "natural_gas", label: "Natural gas" },
      ],
    },
    { name: "power_kw", label: "Power (kW)", type: "number", required: true, min: 0, step: 0.1 },
    { name: "fuel_consumption_lph", label: "Fuel use (L/h)", type: "number", required: true, min: 0, step: 0.01 },
  ],
};

const PRICE_CURRENCIES = ["USD", "EUR", "GBP", "CNY", "AUD", "NZD"] as const;
const PRICE_TYPES = ["unit", "per_kwh", "per_kw"] as const;

function parseSpecs(row?: VendorListingRow): Record<string, unknown> {
  if (!row?.specifications_json) return {};
  try {
    const obj = JSON.parse(row.specifications_json) as Record<string, unknown>;
    delete obj.category;
    return obj;
  } catch { return {}; }
}

function parseCerts(row?: VendorListingRow): string {
  if (!row?.certifications_json) return "";
  try {
    const arr = JSON.parse(row.certifications_json);
    return Array.isArray(arr) ? arr.join(", ") : "";
  } catch { return ""; }
}

export default function VendorListingForm(props: VendorListingFormProps): React.ReactElement {
  const init = props.initialData;
  const [category, setCategory] = useState<VendorListingCategory>(init?.category ?? "battery");
  const [common, setCommon] = useState<{
    product_name: string; brand: string; model: string;
    price_amount: string; price_currency: string; price_type: string;
    moq: string; lead_time_days: string; warranty_years: string;
    country_code: string; region_code: string; certifications: string;
  }>({
    product_name: init?.product_name ?? "",
    brand: init?.brand ?? "",
    model: init?.model ?? "",
    price_amount: init?.price_amount?.toString() ?? "",
    price_currency: init?.price_currency ?? "AUD",
    price_type: init?.price_type ?? "unit",
    moq: init?.moq?.toString() ?? "1",
    lead_time_days: init?.lead_time_days?.toString() ?? "",
    warranty_years: init?.warranty_years?.toString() ?? "",
    country_code: init?.country_code ?? "",
    region_code: init?.region_code ?? "",
    certifications: parseCerts(init),
  });
  const [specs, setSpecs] = useState<Record<string, string>>(() => {
    const parsed = parseSpecs(init);
    const out: Record<string, string> = {};
    for (const k of Object.keys(parsed)) out[k] = String(parsed[k]);
    return out;
  });
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [globalError, setGlobalError] = useState<string | null>(null);

  function buildBody(): Record<string, unknown> {
    const categoryFields: Record<string, unknown> = { category };
    for (const f of CATEGORY_FIELD_CONFIG[category]) {
      const raw = specs[f.name];
      if (raw === undefined || raw === "") continue;
      categoryFields[f.name] = f.type === "number" ? Number(raw) : raw;
    }
    const body: Record<string, unknown> = {
      category,
      product_name: common.product_name,
      brand: common.brand || null,
      model: common.model || null,
      price_amount: common.price_amount === "" ? null : Number(common.price_amount),
      price_currency: common.price_currency,
      price_type: common.price_type,
      moq: common.moq === "" ? 1 : Number(common.moq),
      lead_time_days: common.lead_time_days === "" ? null : Number(common.lead_time_days),
      warranty_years: common.warranty_years === "" ? null : Number(common.warranty_years),
      country_code: common.country_code || null,
      region_code: common.region_code || null,
      certifications_json: common.certifications
        ? common.certifications.split(",").map((s) => s.trim()).filter(Boolean)
        : null,
      specifications_json: categoryFields,
    };
    if (props.mode === "edit" && init?.status === "active") body.status = "pending";
    return body;
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setErrors({});
    setGlobalError(null);
    const body = buildBody();
    const schema = props.mode === "create" ? vendorListingCreateSchema : vendorListingUpdateSchema;
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      const fieldErrs: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const path = issue.path.join(".");
        fieldErrs[path] = issue.message;
      }
      setErrors(fieldErrs);
      return;
    }
    setSubmitting(true);
    try {
      const url = props.mode === "create"
        ? "/api/v1/vendor/listings"
        : `/api/v1/vendor/listings/${init!.id}`;
      const res = await fetch(url, {
        method: props.mode === "create" ? "POST" : "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.success) {
        setGlobalError(data?.error?.message ?? `Request failed (${res.status})`);
        return;
      }
      props.onSuccess?.(data.result.listing as VendorListingRow);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold text-white">
        {props.mode === "create" ? "New listing" : "Edit listing"}
      </h2>

      <Field label="Category" error={errors["category"]}>
        <select
          value={category}
          onChange={(e) => { setCategory(e.target.value as VendorListingCategory); setSpecs({}); }}
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
        >
          <option value="solar_pv">Solar PV</option>
          <option value="battery">Battery</option>
          <option value="inverter">Inverter</option>
          <option value="generator">Generator</option>
        </select>
      </Field>

      <Field label="Product name" error={errors["product_name"]} required>
        <input type="text" value={common.product_name}
          onChange={(e) => setCommon({ ...common, product_name: e.target.value })}
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Brand" error={errors["brand"]}>
          <input type="text" value={common.brand}
            onChange={(e) => setCommon({ ...common, brand: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
        <Field label="Model" error={errors["model"]}>
          <input type="text" value={common.model}
            onChange={(e) => setCommon({ ...common, model: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Field label="Price" error={errors["price_amount"]}>
          <input type="number" step="0.01" value={common.price_amount}
            onChange={(e) => setCommon({ ...common, price_amount: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
        <Field label="Currency" error={errors["price_currency"]}>
          <select value={common.price_currency}
            onChange={(e) => setCommon({ ...common, price_currency: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5">
            {PRICE_CURRENCIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Price type" error={errors["price_type"]}>
          <select value={common.price_type}
            onChange={(e) => setCommon({ ...common, price_type: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5">
            {PRICE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Field label="MOQ" error={errors["moq"]}>
          <input type="number" min={1} value={common.moq}
            onChange={(e) => setCommon({ ...common, moq: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
        <Field label="Lead time (days)" error={errors["lead_time_days"]}>
          <input type="number" min={0} value={common.lead_time_days}
            onChange={(e) => setCommon({ ...common, lead_time_days: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
        <Field label="Warranty (years)" error={errors["warranty_years"]}>
          <input type="number" min={0} value={common.warranty_years}
            onChange={(e) => setCommon({ ...common, warranty_years: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Country (ISO-2)" error={errors["country_code"]}>
          <input type="text" maxLength={2} value={common.country_code}
            onChange={(e) => setCommon({ ...common, country_code: e.target.value.toUpperCase() })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
        <Field label="Region" error={errors["region_code"]}>
          <input type="text" value={common.region_code}
            onChange={(e) => setCommon({ ...common, region_code: e.target.value })}
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
        </Field>
      </div>

      <Field label="Certifications (comma-separated)" error={errors["certifications_json"]}>
        <input type="text" value={common.certifications}
          onChange={(e) => setCommon({ ...common, certifications: e.target.value })}
          placeholder="e.g. AS4777, CEC"
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
      </Field>

      <div className="pt-4 border-t border-slate-700">
        <h3 className="text-sm font-semibold text-slate-300 uppercase tracking-wider mb-2">Specifications</h3>
        <div className="grid grid-cols-2 gap-3">
          {CATEGORY_FIELD_CONFIG[category].map((f) => (
            <Field key={f.name} label={f.label} required={f.required} error={errors[`specifications_json.${f.name}`]}>
              {f.type === "select" ? (
                <select value={specs[f.name] ?? ""}
                  onChange={(e) => setSpecs({ ...specs, [f.name]: e.target.value })}
                  className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5">
                  <option value="">Select…</option>
                  {f.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input type={f.type} step={f.step} min={f.min} max={f.max} value={specs[f.name] ?? ""}
                  onChange={(e) => setSpecs({ ...specs, [f.name]: e.target.value })}
                  className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5" />
              )}
            </Field>
          ))}
        </div>
      </div>

      {globalError && <p className="text-sm text-red-400">{globalError}</p>}

      <div className="flex gap-3 pt-2">
        <button type="submit" disabled={submitting}
          className="px-6 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50">
          {submitting ? "Saving..." : props.mode === "create" ? "Create listing" : "Save changes"}
        </button>
        <button type="button" onClick={props.onCancel}
          className="px-6 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-medium">
          Cancel
        </button>
      </div>
    </form>
  );
}

function Field({ label, error, required, children }: {
  label: string; error?: string; required?: boolean; children: React.ReactNode;
}): React.ReactElement {
  return (
    <label className="block">
      <span className="block text-xs text-slate-400 mb-1">
        {label}{required ? <span className="text-red-400">*</span> : null}
      </span>
      {children}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </label>
  );
}
