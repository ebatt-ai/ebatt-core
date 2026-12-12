"use client";
/**
 * VendorServiceForm — flat field grid for vendor_services rows (EBATT-231 Sprint 6, spec §6).
 * Mirrors VendorListingForm modal shell + submit pattern, but service_area_json is a
 * structured sub-state (country_code + region_codes[] + radius_km) populated via the
 * shared ChipListInput component.
 */
import React, { useState } from "react";
import {
  vendorServiceCreateSchema,
  vendorServiceUpdateSchema,
} from "@/lib/vendor-listings/services-schemas";
import type {
  VendorPricingModel,
  VendorServiceRow,
  VendorServiceType,
} from "@/lib/vendor-listings/types";
import ChipListInput from "@/components/shared/ChipListInput";

export interface VendorServiceFormProps {
  mode: "create" | "edit";
  initialData?: VendorServiceRow;
  onSuccess?: (service: VendorServiceRow) => void;
  onCancel?: () => void;
}

const SERVICE_TYPES: VendorServiceType[] = [
  "design",
  "installation",
  "commissioning",
  "maintenance",
  "warranty",
];

const PRICING_MODELS: VendorPricingModel[] = [
  "hourly",
  "fixed",
  "per_kw",
  "quote_required",
];

const PRICE_CURRENCIES = ["USD", "EUR", "GBP", "CNY", "AUD", "NZD"] as const;

// Operator-curated supported countries — mirrors COUNTRY_OPTIONS in
// ProjectCreateModal.tsx (the regional-compliance.ts coverage set).
const COUNTRY_OPTIONS: ReadonlyArray<{ code: string; label: string }> = [
  { code: "AU", label: "Australia" },
  { code: "NZ", label: "New Zealand" },
  { code: "US", label: "United States" },
  { code: "GB", label: "United Kingdom" },
  { code: "DE", label: "Germany" },
];

function parseCerts(row?: VendorServiceRow): string {
  if (!row?.certifications_json) return "";
  try {
    const arr = JSON.parse(row.certifications_json);
    return Array.isArray(arr) ? arr.join(", ") : "";
  } catch {
    return "";
  }
}

interface ParsedArea {
  country_code: string;
  region_codes: string[];
  radius_km: number | undefined;
}

function parseServiceArea(row?: VendorServiceRow): ParsedArea {
  if (!row?.service_area_json) {
    return { country_code: "", region_codes: [], radius_km: undefined };
  }
  try {
    const obj = JSON.parse(row.service_area_json) as {
      country_code?: string;
      region_codes?: unknown;
      radius_km?: unknown;
    };
    return {
      country_code: typeof obj.country_code === "string" ? obj.country_code : "",
      region_codes: Array.isArray(obj.region_codes)
        ? obj.region_codes.filter((r): r is string => typeof r === "string")
        : [],
      radius_km: typeof obj.radius_km === "number" ? obj.radius_km : undefined,
    };
  } catch {
    return { country_code: "", region_codes: [], radius_km: undefined };
  }
}

export default function VendorServiceForm(
  props: VendorServiceFormProps,
): React.ReactElement {
  const init = props.initialData;
  const [common, setCommon] = useState({
    service_type: (init?.service_type ?? "installation") as VendorServiceType,
    description: init?.description ?? "",
    pricing_model: (init?.pricing_model ?? "fixed") as VendorPricingModel,
    price_amount: init?.price_amount?.toString() ?? "",
    price_currency: init?.price_currency ?? "AUD",
    country_code: init?.country_code ?? "",
    region_code: init?.region_code ?? "",
    certifications: parseCerts(init),
    min_system_size_kw: init?.min_system_size_kw?.toString() ?? "",
    max_system_size_kw: init?.max_system_size_kw?.toString() ?? "",
    response_time_hours: init?.response_time_hours?.toString() ?? "",
  });

  const initialArea = parseServiceArea(init);
  const [serviceAreaCountry, setServiceAreaCountry] = useState(
    initialArea.country_code,
  );
  const [serviceAreaRegions, setServiceAreaRegions] = useState<string[]>(
    initialArea.region_codes,
  );
  const [serviceAreaRadius, setServiceAreaRadius] = useState<string>(
    initialArea.radius_km?.toString() ?? "",
  );

  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [globalError, setGlobalError] = useState<string | null>(null);

  const quoteRequired = common.pricing_model === "quote_required";

  function buildBody(): Record<string, unknown> {
    const body: Record<string, unknown> = {
      service_type: common.service_type,
      description: common.description || null,
      pricing_model: common.pricing_model,
      price_amount: quoteRequired
        ? null
        : common.price_amount === ""
        ? null
        : Number(common.price_amount),
      price_currency: common.price_currency,
      country_code: common.country_code || null,
      region_code: common.region_code || null,
      service_area_json: {
        country_code: serviceAreaCountry,
        region_codes:
          serviceAreaRegions.length > 0 ? serviceAreaRegions : undefined,
        radius_km:
          serviceAreaRadius === "" ? undefined : Number(serviceAreaRadius),
      },
      certifications_json: common.certifications
        ? common.certifications
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean)
        : null,
      min_system_size_kw:
        common.min_system_size_kw === ""
          ? null
          : Number(common.min_system_size_kw),
      max_system_size_kw:
        common.max_system_size_kw === ""
          ? null
          : Number(common.max_system_size_kw),
      response_time_hours:
        common.response_time_hours === ""
          ? null
          : Number(common.response_time_hours),
    };
    if (props.mode === "edit" && init?.status === "active") {
      body.status = "pending";
    }
    return body;
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setErrors({});
    setGlobalError(null);
    const body = buildBody();
    const schema =
      props.mode === "create"
        ? vendorServiceCreateSchema
        : vendorServiceUpdateSchema;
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
      const url =
        props.mode === "create"
          ? "/api/v1/vendor/services"
          : `/api/v1/vendor/services/${init!.id}`;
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
      props.onSuccess?.(data.result.service as VendorServiceRow);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Submit failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <h2 className="text-xl font-semibold text-white">
        {props.mode === "create" ? "New service" : "Edit service"}
      </h2>

      <Field label="Service type" error={errors["service_type"]} required>
        <select
          value={common.service_type}
          onChange={(e) =>
            setCommon({
              ...common,
              service_type: e.target.value as VendorServiceType,
            })
          }
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
        >
          {SERVICE_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </Field>

      <Field label="Description" error={errors["description"]}>
        <textarea
          value={common.description}
          onChange={(e) =>
            setCommon({ ...common, description: e.target.value })
          }
          rows={3}
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Pricing model" error={errors["pricing_model"]} required>
          <select
            value={common.pricing_model}
            onChange={(e) =>
              setCommon({
                ...common,
                pricing_model: e.target.value as VendorPricingModel,
              })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
          >
            {PRICING_MODELS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Price" error={errors["price_amount"]}>
          <input
            type="number"
            step="0.01"
            min={0}
            value={quoteRequired ? "" : common.price_amount}
            disabled={quoteRequired}
            onChange={(e) =>
              setCommon({ ...common, price_amount: e.target.value })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5 disabled:opacity-50"
          />
        </Field>
      </div>

      <Field label="Currency" error={errors["price_currency"]}>
        <select
          value={common.price_currency}
          onChange={(e) =>
            setCommon({ ...common, price_currency: e.target.value })
          }
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
        >
          {PRICE_CURRENCIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Country (ISO-2)" error={errors["country_code"]}>
          <input
            type="text"
            maxLength={2}
            value={common.country_code}
            onChange={(e) =>
              setCommon({
                ...common,
                country_code: e.target.value.toUpperCase(),
              })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
          />
        </Field>
        <Field label="Region" error={errors["region_code"]}>
          <input
            type="text"
            value={common.region_code}
            onChange={(e) =>
              setCommon({ ...common, region_code: e.target.value })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
          />
        </Field>
      </div>

      <div className="pt-4 border-t border-slate-700">
        <h3 className="text-sm font-semibold text-slate-300 uppercase tracking-wider mb-2">
          Service area
        </h3>
        <div className="space-y-3">
          <Field
            label="Country"
            error={errors["service_area_json.country_code"]}
            required
          >
            <select
              value={serviceAreaCountry}
              onChange={(e) => setServiceAreaCountry(e.target.value)}
              className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
            >
              <option value="">Select…</option>
              {COUNTRY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label} ({c.code})
                </option>
              ))}
            </select>
          </Field>
          <Field
            label="Regions"
            error={errors["service_area_json.region_codes"]}
          >
            <ChipListInput
              value={serviceAreaRegions}
              onChange={setServiceAreaRegions}
              placeholder="e.g. NSW"
              transform="upper"
              ariaLabel="Service area regions"
            />
          </Field>
          <Field
            label="Radius (km)"
            error={errors["service_area_json.radius_km"]}
          >
            <input
              type="number"
              min={0}
              step="1"
              value={serviceAreaRadius}
              onChange={(e) => setServiceAreaRadius(e.target.value)}
              className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
            />
          </Field>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Field
          label="Min system (kW)"
          error={errors["min_system_size_kw"]}
        >
          <input
            type="number"
            min={0}
            step="0.1"
            value={common.min_system_size_kw}
            onChange={(e) =>
              setCommon({ ...common, min_system_size_kw: e.target.value })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
          />
        </Field>
        <Field
          label="Max system (kW)"
          error={errors["max_system_size_kw"]}
        >
          <input
            type="number"
            min={0}
            step="0.1"
            value={common.max_system_size_kw}
            onChange={(e) =>
              setCommon({ ...common, max_system_size_kw: e.target.value })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
          />
        </Field>
        <Field
          label="Response (hrs)"
          error={errors["response_time_hours"]}
        >
          <input
            type="number"
            min={0}
            step="1"
            value={common.response_time_hours}
            onChange={(e) =>
              setCommon({ ...common, response_time_hours: e.target.value })
            }
            className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
          />
        </Field>
      </div>

      <Field
        label="Certifications (comma-separated)"
        error={errors["certifications_json"]}
      >
        <input
          type="text"
          value={common.certifications}
          onChange={(e) =>
            setCommon({ ...common, certifications: e.target.value })
          }
          placeholder="e.g. AS4777, CEC"
          className="w-full rounded bg-slate-800 border border-slate-700 text-white text-sm px-2 py-1.5"
        />
      </Field>

      {globalError && <p className="text-sm text-red-400">{globalError}</p>}

      <div className="flex gap-3 pt-2">
        <button
          type="submit"
          disabled={submitting}
          className="px-6 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
        >
          {submitting
            ? "Saving..."
            : props.mode === "create"
            ? "Create service"
            : "Save changes"}
        </button>
        <button
          type="button"
          onClick={props.onCancel}
          className="px-6 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white font-medium"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <label className="block">
      <span className="block text-xs text-slate-400 mb-1">
        {label}
        {required ? <span className="text-red-400">*</span> : null}
      </span>
      {children}
      {error && <p className="text-xs text-red-400 mt-1">{error}</p>}
    </label>
  );
}
