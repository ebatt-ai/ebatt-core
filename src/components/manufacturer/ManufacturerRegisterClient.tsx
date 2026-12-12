"use client";

import React, { useState, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { readApiError } from "@/lib/api/read-error";

const CHEMISTRIES = [
  { value: "VRLA", label: "VRLA (Valve-Regulated Lead-Acid)" },
  { value: "LiFePO4", label: "LiFePO4 (Lithium Iron Phosphate)" },
  { value: "NiCd", label: "NiCd (Nickel-Cadmium)" },
  { value: "VLA", label: "VLA (Vented Lead-Acid)" },
] as const;

const REGIONS = [
  { value: "north_america", label: "North America" },
  { value: "europe", label: "Europe" },
  { value: "asia_pacific", label: "Asia Pacific" },
  { value: "middle_east", label: "Middle East" },
  { value: "latin_america", label: "Latin America" },
  { value: "africa", label: "Africa" },
] as const;

const FIELD_LABELS: Record<string, string> = {
  companyName: "Company Name",
  country: "Country",
  websiteUrl: "Website URL",
  email: "Email",
  firstName: "First Name",
  lastName: "Last Name",
  chemistriesOffered: "Battery Chemistries",
  regionsServed: "Regions Served",
  account_status: "Account Status",
};

const COUNTRIES = [
  "United States", "Canada", "United Kingdom", "Germany", "France", "Netherlands",
  "China", "India", "South Korea", "Japan", "Australia", "UAE", "Saudi Arabia",
  "Brazil", "Mexico", "South Africa", "Italy", "Spain", "Sweden", "Other",
];

const STATUS_BANNERS: Record<string, { cls: string; text: string }> = {
  verified: {
    cls: "border-amber-500/30 bg-amber-500/10 text-amber-300",
    text: "Email verified successfully. Your registration is pending admin review. We'll notify you when your account is approved.",
  },
  invalid: {
    cls: "border-red-500/30 bg-red-500/10 text-red-300",
    text: "Verification link has expired or is invalid. Please register again to receive a new verification link.",
  },
  error: {
    cls: "border-red-500/30 bg-red-500/10 text-red-300",
    text: "An error occurred during verification. Please try again later.",
  },
};

const INPUT_CLS =
  "w-full px-3 py-2.5 rounded-lg bg-slate-800 border border-slate-700 text-white placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 focus:border-blue-500 disabled:opacity-50";

function ManufacturerRegisterContent(): React.ReactElement {
  const searchParams = useSearchParams();
  const statusParam = searchParams.get("status");

  const [form, setForm] = useState({
    companyName: "",
    country: "",
    websiteUrl: "",
    email: "",
    firstName: "",
    lastName: "",
    chemistries: [] as string[],
    regions: [] as string[],
  });
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const setField = (field: string, value: string): void =>
    setForm((prev) => ({ ...prev, [field]: value }));

  const toggleArray = (field: "chemistries" | "regions", value: string): void =>
    setForm((prev) => ({
      ...prev,
      [field]: prev[field].includes(value)
        ? prev[field].filter((v) => v !== value)
        : [...prev[field], value],
    }));

  async function handleSubmit(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const trimmedEmail = form.email.trim().toLowerCase();
    if (!trimmedEmail.includes("@")) {
      setError("Please enter a valid email address.");
      setSubmitting(false);
      return;
    }

    if (form.websiteUrl && !form.websiteUrl.startsWith("https://")) {
      setError("Website URL must start with https://");
      setSubmitting(false);
      return;
    }

    try {
      const res = await fetch("/api/v1/manufacturer/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName: form.companyName.trim(),
          country: form.country,
          websiteUrl: form.websiteUrl.trim() || undefined,
          email: trimmedEmail,
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          chemistriesOffered: form.chemistries,
          regionsServed: form.regions,
        }),
      });

      if (!res.ok) {
        const clone = res.clone();
        const data = await res.json().catch(() => null);
        const msg = data?.error?.message ?? `Request failed (${res.status})`;
        if (res.status === 409) {
          setError(msg.includes("email") ? "An account with this email already exists." : "A company with this name is already registered.");
        } else if (res.status === 429) {
          setError("Too many registration attempts. Please try again later.");
        } else if (res.status === 422) {
          const fieldErrors = data?.error?.details?.errors as Record<string, string[]> | undefined;
          if (fieldErrors && Object.keys(fieldErrors).length > 0) {
            const lines = Object.entries(fieldErrors)
              .map(([field, msgs]) => {
                const first = Array.isArray(msgs) && msgs.length > 0 ? msgs[0] : "";
                return `${FIELD_LABELS[field] ?? field}: ${first}`;
              });
            setError(lines.join("\n"));
          } else {
            setError(msg);
          }
        } else {
          setError(await readApiError(clone));
        }
        setSubmitting(false);
        return;
      }

      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const banner = statusParam ? STATUS_BANNERS[statusParam] : null;

  return (
    <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
      <div className="max-w-lg w-full space-y-6">
        <div className="text-center">
          <h1 className="text-2xl font-bold text-white mb-2">Register as Manufacturer</h1>
          <p className="text-slate-400 text-sm">
            Apply to join the eBatt.ai manufacturer network
          </p>
        </div>

        {banner && (
          <div className={`rounded-lg border p-3 text-sm ${banner.cls}`}>
            {banner.text}
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-red-300 text-sm whitespace-pre-line">
            {error}
          </div>
        )}

        {success ? (
          <div className="rounded-lg border border-green-500/30 bg-green-500/10 p-4 space-y-2">
            <p className="text-green-300 font-medium">Registration submitted</p>
            <p className="text-green-300/80 text-sm">
              Check your email to verify your account. The verification link expires in 1 hour.
            </p>
            <p className="text-slate-400 text-xs mt-3">
              After verification, your registration will be reviewed by our team.
              We&apos;ll notify you when your account is approved.
            </p>
            <a
              href="/manufacturer/login"
              className="inline-block mt-3 text-sm text-blue-400 hover:text-blue-300"
            >
              Already approved? Log in
            </a>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label htmlFor="reg-company" className="block text-sm font-medium text-slate-300 mb-1">
                  Company Name *
                </label>
                <input id="reg-company" type="text" required disabled={submitting} value={form.companyName}
                  onChange={(e) => setField("companyName", e.target.value)}
                  placeholder="Acme Batteries Ltd." className={INPUT_CLS} />
              </div>

              <div>
                <label htmlFor="reg-first" className="block text-sm font-medium text-slate-300 mb-1">
                  First Name *
                </label>
                <input id="reg-first" type="text" required disabled={submitting} value={form.firstName}
                  onChange={(e) => setField("firstName", e.target.value)} className={INPUT_CLS} />
              </div>
              <div>
                <label htmlFor="reg-last" className="block text-sm font-medium text-slate-300 mb-1">
                  Last Name *
                </label>
                <input id="reg-last" type="text" required disabled={submitting} value={form.lastName}
                  onChange={(e) => setField("lastName", e.target.value)} className={INPUT_CLS} />
              </div>

              <div className="col-span-2">
                <label htmlFor="reg-email" className="block text-sm font-medium text-slate-300 mb-1">
                  Contact Email *
                </label>
                <input id="reg-email" type="email" required disabled={submitting} value={form.email}
                  onChange={(e) => setField("email", e.target.value)}
                  placeholder="sales@manufacturer.com" className={INPUT_CLS} />
              </div>

              <div>
                <label htmlFor="reg-country" className="block text-sm font-medium text-slate-300 mb-1">
                  Country *
                </label>
                <select id="reg-country" required disabled={submitting} value={form.country}
                  onChange={(e) => setField("country", e.target.value)}
                  className={INPUT_CLS}>
                  <option value="">Select country</option>
                  {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="reg-website" className="block text-sm font-medium text-slate-300 mb-1">
                  Website URL
                </label>
                <input id="reg-website" type="url" disabled={submitting} value={form.websiteUrl}
                  onChange={(e) => setField("websiteUrl", e.target.value)}
                  placeholder="https://manufacturer.com" className={INPUT_CLS} />
              </div>
            </div>

            <div>
              <p className="text-sm font-medium text-slate-300 mb-2">Battery Chemistries Offered</p>
              <div className="flex flex-wrap gap-2">
                {CHEMISTRIES.map((ch) => (
                  <label key={ch.value} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                    <input type="checkbox" disabled={submitting}
                      checked={form.chemistries.includes(ch.value)}
                      onChange={() => toggleArray("chemistries", ch.value)}
                      className="rounded border-slate-600 bg-slate-800 text-blue-600 focus:ring-blue-500/50" />
                    {ch.label}
                  </label>
                ))}
              </div>
            </div>

            <div>
              <p className="text-sm font-medium text-slate-300 mb-2">Regions Served</p>
              <div className="grid grid-cols-2 gap-1">
                {REGIONS.map((r) => (
                  <label key={r.value} className="flex items-center gap-2 text-sm text-slate-300 cursor-pointer">
                    <input type="checkbox" disabled={submitting}
                      checked={form.regions.includes(r.value)}
                      onChange={() => toggleArray("regions", r.value)}
                      className="rounded border-slate-600 bg-slate-800 text-blue-600 focus:ring-blue-500/50" />
                    {r.label}
                  </label>
                ))}
              </div>
            </div>

            <p className="text-xs text-slate-400">
              I use eBatt.ai for my business, and I agree to the{" "}
              <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline">
                Terms of Service
              </a>{" "}
              and have read the{" "}
              <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-blue-400 underline">
                Privacy Policy
              </a>
            </p>

            <button type="submit" disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-blue-600/50 text-white font-medium transition-colors">
              {submitting ? "Registering..." : "Register"}
            </button>
          </form>
        )}

        <p className="text-center text-xs text-slate-500">
          Already registered?{" "}
          <a href="/manufacturer/login" className="text-blue-400 hover:text-blue-300">
            Log in
          </a>
        </p>
      </div>
    </div>
  );
}

export default function ManufacturerRegisterClient(): React.ReactElement {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-slate-950 flex items-center justify-center">
          <div className="text-slate-400">Loading...</div>
        </div>
      }
    >
      <ManufacturerRegisterContent />
    </Suspense>
  );
}
