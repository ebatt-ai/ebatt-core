"use client";

import React, { useState, useMemo } from "react";
import type { ManufacturerRfqRow } from "../../../generated/types";
import { INCOTERMS } from "@/lib/quotes/incoterms";
import { VendorDocumentAttachments, uploadVendorAttachments, type VendorAttachment } from "./VendorDocumentAttachments";
import { Field, SelectField, TextArea } from "./form-fields";

const CHEMISTRIES = ["VRLA", "LiFePO4", "NiCd", "VLA"] as const;
const CURRENCIES = ["USD", "EUR", "GBP", "CNY", "AUD", "NZD"] as const;

type FormState = "idle" | "submitting" | "success" | "error";

interface Props {
  rfqId: string;
  rfq: ManufacturerRfqRow;
  onSubmitted: () => void;
}

interface FormData {
  offeredModelName: string;
  offeredChemistry: string;
  offeredCapacityAh: string;
  offeredVoltage: string;
  unitPriceAmount: string;
  unitPriceCurrency: string;
  quantityOffered: string;
  leadTimeDays: string;
  incoterm: string;
  originCountry: string;
  shippingCostAmount: string;
  shippingMethod: string;
  warrantyYears: string;
  warrantyTerms: string;
  paymentTerms: string;
  validUntil: string;
  conditionsText: string;
  meetsSpec: boolean;
  complianceNotes: string;
}

function initialFormData(rfq: ManufacturerRfqRow): FormData {
  return {
    offeredModelName: "",
    offeredChemistry: rfq.chemistry ?? "",
    offeredCapacityAh: rfq.minCapacityAh ? String(rfq.minCapacityAh) : "",
    offeredVoltage: rfq.systemVoltage ? String(rfq.systemVoltage) : "",
    unitPriceAmount: "",
    unitPriceCurrency: "USD",
    quantityOffered: rfq.quantity ? String(rfq.quantity) : "1",
    leadTimeDays: "",
    incoterm: "",
    originCountry: "",
    shippingCostAmount: "",
    shippingMethod: "",
    warrantyYears: "",
    warrantyTerms: "",
    paymentTerms: "",
    validUntil: "",
    conditionsText: "",
    meetsSpec: true,
    complianceNotes: "",
  };
}

export default function ManufacturerResponseForm({
  rfqId,
  rfq,
  onSubmitted,
}: Props): React.ReactElement {
  const [form, setForm] = useState<FormData>(() => initialFormData(rfq));
  const [formState, setFormState] = useState<FormState>("idle");
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<VendorAttachment[]>([]);
  const [attachmentWarnings, setAttachmentWarnings] = useState<string[]>([]);

  const totalPrice = useMemo(() => {
    const unit = parseFloat(form.unitPriceAmount);
    const qty = parseInt(form.quantityOffered, 10);
    if (isNaN(unit) || isNaN(qty) || unit <= 0 || qty <= 0) return null;
    return unit * qty;
  }, [form.unitPriceAmount, form.quantityOffered]);

  function updateField<K extends keyof FormData>(key: K, value: FormData[K]): void {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setFormState("submitting");
    setErrorMsg(null);

    const payload: Record<string, unknown> = {
      offeredModelName: form.offeredModelName,
      offeredChemistry: form.offeredChemistry,
      offeredCapacityAh: parseFloat(form.offeredCapacityAh),
      offeredVoltage: parseFloat(form.offeredVoltage),
      unitPriceAmount: parseFloat(form.unitPriceAmount),
      unitPriceCurrency: form.unitPriceCurrency,
      quantityOffered: parseInt(form.quantityOffered, 10),
      leadTimeDays: parseInt(form.leadTimeDays, 10),
      incoterm: form.incoterm,
      originCountry: form.originCountry,
      meetsSpec: form.meetsSpec,
    };

    if (form.shippingCostAmount) payload.shippingCostAmount = parseFloat(form.shippingCostAmount);
    if (form.shippingMethod) payload.shippingMethod = form.shippingMethod;
    if (form.warrantyYears) payload.warrantyYears = parseInt(form.warrantyYears, 10);
    if (form.warrantyTerms) payload.warrantyTerms = form.warrantyTerms;
    if (form.paymentTerms) payload.paymentTerms = form.paymentTerms;
    if (form.validUntil) payload.validUntil = Math.floor(new Date(form.validUntil).getTime() / 1000);
    if (form.conditionsText) payload.conditionsText = form.conditionsText;
    if (form.complianceNotes) payload.complianceNotes = form.complianceNotes;

    try {
      const res = await fetch(`/api/v1/manufacturer/rfqs/${rfqId}/respond`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.status === 409) {
        setFormState("error");
        setErrorMsg("You have already submitted a response to this RFQ.");
        return;
      }

      if (res.status === 403) {
        setFormState("error");
        setErrorMsg("You do not have permission to submit responses. Contact your admin.");
        return;
      }

      if (!res.ok) {
        const errData = await res.json().catch(() => null);
        const msg = errData?.error?.message ?? `Request failed (${res.status})`;
        setFormState("error");
        setErrorMsg(msg);
        return;
      }

      // Response accepted. Uploading supporting documents is NON-FATAL: a failed
      // attachment must not undo the accepted response — it only surfaces a
      // per-file warning in the success view (claim↔effect parity).
      const warnings = await uploadVendorAttachments(rfqId, attachments);
      setAttachmentWarnings(warnings);

      setFormState("success");
      onSubmitted();
    } catch {
      setFormState("error");
      setErrorMsg("Network error. Please check your connection and try again.");
    }
  }

  if (formState === "success") {
    return (
      <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-6 text-center space-y-3">
        <h3 className="text-green-400 text-lg font-semibold">Response Submitted</h3>
        <div className="text-sm text-slate-300 space-y-1">
          <p>Model: {form.offeredModelName} ({form.offeredChemistry})</p>
          <p>Unit Price: {form.unitPriceCurrency} {form.unitPriceAmount} x {form.quantityOffered} units</p>
          {totalPrice !== null && <p>Total: {form.unitPriceCurrency} {totalPrice.toLocaleString()}</p>}
          <p>Lead Time: {form.leadTimeDays} days</p>
        </div>
        {attachmentWarnings.length > 0 && (
          <div className="rounded border border-amber-500/30 bg-amber-500/10 p-3 text-left">
            <p className="text-amber-300 text-xs font-medium">Some documents couldn&apos;t be attached:</p>
            <ul className="mt-1 list-disc list-inside text-amber-200/90 text-xs space-y-0.5">
              {attachmentWarnings.map((warning, i) => <li key={i}>{warning}</li>)}
            </ul>
          </div>
        )}
        <p className="text-slate-400 text-xs mt-2">The engineer will be notified of your response.</p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="rounded-lg border border-slate-700 bg-slate-800/50 p-4 space-y-4">
      <h2 className="text-sm font-semibold text-slate-300 uppercase tracking-wider">Submit Your Response</h2>

      {formState === "error" && errorMsg && (
        <div className="rounded border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm">
          {errorMsg}
        </div>
      )}

      {/* Battery Offering — Required */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Field label="Model Name *" value={form.offeredModelName} onChange={(v) => updateField("offeredModelName", v)} required placeholder="e.g. EG-200-12" />
        <SelectField label="Chemistry *" value={form.offeredChemistry} onChange={(v) => updateField("offeredChemistry", v)} options={CHEMISTRIES} required />
        <Field label="Capacity (Ah) *" value={form.offeredCapacityAh} onChange={(v) => updateField("offeredCapacityAh", v)} type="number" min="0.01" step="any" required />
        <Field label="Voltage (V) *" value={form.offeredVoltage} onChange={(v) => updateField("offeredVoltage", v)} type="number" min="0.01" step="any" required />
        <SelectField label="Incoterm *" value={form.incoterm} onChange={(v) => updateField("incoterm", v)} options={INCOTERMS} placeholder="Select an Incoterm" required />
        <Field label="Origin country (ISO 2-letter) *" value={form.originCountry} onChange={(v) => updateField("originCountry", v.toUpperCase())} placeholder="e.g. CN" minLength={2} maxLength={2} required />
      </div>

      {/* Pricing — Required */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <Field label="Unit Price *" value={form.unitPriceAmount} onChange={(v) => updateField("unitPriceAmount", v)} type="number" min="0.01" step="0.01" required />
        <SelectField label="Currency" value={form.unitPriceCurrency} onChange={(v) => updateField("unitPriceCurrency", v)} options={CURRENCIES} />
        <Field label="Quantity *" value={form.quantityOffered} onChange={(v) => updateField("quantityOffered", v)} type="number" min="1" step="1" required />
      </div>

      {totalPrice !== null && (
        <div className="rounded bg-slate-900/50 px-3 py-2 text-sm">
          <span className="text-slate-400">Total Price: </span>
          <span className="text-white font-semibold">{form.unitPriceCurrency} {totalPrice.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
        </div>
      )}

      {/* Lead Time — Required */}
      <Field label="Lead Time (days) *" value={form.leadTimeDays} onChange={(v) => updateField("leadTimeDays", v)} type="number" min="1" step="1" required />

      {/* Meets Spec Toggle */}
      <label className="flex items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={form.meetsSpec} onChange={(e) => updateField("meetsSpec", e.target.checked)} className="rounded border-slate-600 bg-slate-700 text-blue-500 focus:ring-blue-500" />
        <span className="text-sm text-slate-300">Offering meets RFQ specifications</span>
      </label>

      {/* Optional Fields */}
      <details className="group">
        <summary className="text-sm text-slate-400 cursor-pointer hover:text-slate-300 select-none">Additional Details (optional)</summary>
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Shipping Cost" value={form.shippingCostAmount} onChange={(v) => updateField("shippingCostAmount", v)} type="number" min="0" step="0.01" />
            <Field label="Shipping Method" value={form.shippingMethod} onChange={(v) => updateField("shippingMethod", v)} placeholder="e.g. Air freight, FOB" />
            <Field label="Warranty (years)" value={form.warrantyYears} onChange={(v) => updateField("warrantyYears", v)} type="number" min="0" step="1" />
            <Field label="Valid Until" value={form.validUntil} onChange={(v) => updateField("validUntil", v)} type="date" />
          </div>
          <TextArea label="Warranty Terms" value={form.warrantyTerms} onChange={(v) => updateField("warrantyTerms", v)} rows={2} />
          <TextArea label="Payment Terms" value={form.paymentTerms} onChange={(v) => updateField("paymentTerms", v)} rows={2} placeholder="e.g. Net 30, LC at sight" />
          <TextArea label="Conditions" value={form.conditionsText} onChange={(v) => updateField("conditionsText", v)} rows={3} placeholder="Any conditions, exclusions, or notes" />
          <TextArea label="Compliance Notes" value={form.complianceNotes} onChange={(v) => updateField("complianceNotes", v)} rows={2} placeholder="Certifications, standards met" />
        </div>
      </details>

      <VendorDocumentAttachments value={attachments} onChange={setAttachments} disabled={formState === "submitting"} />

      <button
        type="submit"
        disabled={formState === "submitting"}
        className="w-full py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-600 disabled:cursor-not-allowed text-white font-medium text-sm transition-colors"
      >
        {formState === "submitting" ? "Submitting..." : "Submit Response"}
      </button>
    </form>
  );
}

