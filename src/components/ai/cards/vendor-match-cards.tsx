"use client";

/**
 * EBATT-230 Sprint 2: Cards for the two new public-read vendor-match AI tools
 * (`searchLocalVendorProducts`, `getInstallerAvailability`). Mirrors the
 * dark-themed grid pattern from `calculation-cards.tsx`. Empty state surfaces
 * a CTA pointing vendors at /manufacturer/register so a "no matches" reply
 * doubles as a registration funnel.
 *
 * Anonymisation gate (§2.4): the components only read fields available on
 * VendorMatchSummary / VendorServiceMatchSummary — no contact_details_json,
 * no manufacturer login email.
 */
import React from "react";
import Link from "next/link";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import type {
  VendorMatchSummary,
  VendorServiceMatchSummary,
} from "@/lib/vendor-listings/types";

interface ToolErrorShape {
  error: string;
}

export interface LocalProductsCardData {
  matches?: VendorMatchSummary[];
  total?: number;
}

export interface InstallerAvailabilityCardData {
  matches?: VendorServiceMatchSummary[];
  total?: number;
}

/**
 * price_amount is whole units of currency_code (e.g. 4200 == AUD 4,200), NOT cents.
 * BUG-FIX-123: previously divided by 100, displaying 4200 AUD as '42.00 AUD'.
 */
export function formatPrice(amount: number | null, currency: string | null): string {
  if (amount == null) return "POA";
  const formatted = amount.toLocaleString("en-US", { maximumFractionDigits: 0 });
  return currency ? `${formatted} ${currency}` : formatted;
}

function formatLeadTime(days: number | null): string {
  if (days == null) return "—";
  if (days <= 0) return "in stock";
  if (days < 14) return `${days}d`;
  const weeks = Math.round(days / 7);
  return `${weeks}wk`;
}

function formatRegion(country: string | null, region: string | null): string {
  if (country && region) return `${region} (${country})`;
  if (country) return country;
  if (region) return region;
  return "Region not specified";
}

function ErrorBanner({ message }: { message: string }): React.ReactElement {
  return (
    <div className="my-2 rounded-lg border border-[--fault]/30 bg-[--fault]/10 p-3 text-xs text-[--fault]">
      Vendor lookup failed: {message}
    </div>
  );
}

function EmptyState({
  ctaLabel,
}: {
  ctaLabel: string;
}): React.ReactElement {
  return (
    <div className="text-xs text-[--ink-2] py-3 text-center">
      No active vendors match this region.{" "}
      <Link
        href="/manufacturer/register"
        className="text-[--ok] hover:text-[--ok]/80 underline underline-offset-2"
      >
        {ctaLabel}
      </Link>
    </div>
  );
}

export function LocalProductsCard({
  data,
}: {
  data: LocalProductsCardData | ToolErrorShape;
}): React.ReactElement {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") {
    return <ErrorBanner message={data.error} />;
  }
  const { matches = [], total = 0 } = data as LocalProductsCardData;

  return (
    <ToolCardShell toolName="searchLocalVendorProducts" status="ok">
    <div className="my-2 rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[--ok]/20 text-[--ok]">
          LOCAL VENDORS
        </span>
        <span className="text-xs text-[--ink-2]">{total} match{total === 1 ? "" : "es"}</span>
      </div>

      {matches.length === 0 ? (
        <EmptyState ctaLabel="Register your business" />
      ) : (
        <div className="space-y-2">
          {matches.map((m) => (
            <div
              key={m.id}
              className="rounded border border-[--rim]/30 bg-[--bg-near]/50 p-2"
            >
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className="text-sm font-medium text-[--ink-bright]">
                  {m.brand ? `${m.brand} · ` : ""}
                  {m.productName}
                </span>
                <span className="text-xs text-[--ok]">
                  {formatPrice(m.priceAmount, m.priceCurrency)}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                <div className="text-[--ink-2]">Vendor</div>
                <div className="text-[--ink]">{m.manufacturerName}</div>
                <div className="text-[--ink-2]">Lead time</div>
                <div className="text-[--ink]">{formatLeadTime(m.leadTimeDays)}</div>
                <div className="text-[--ink-2]">Region</div>
                <div className="text-[--ink]">
                  {formatRegion(m.countryCode, m.regionCode)}
                </div>
                {m.certifications.length > 0 && (
                  <>
                    <div className="text-[--ink-2]">Certifications</div>
                    <div className="text-[--ink]">{m.certifications.join(", ")}</div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
    </ToolCardShell>
  );
}

export function InstallerAvailabilityCard({
  data,
}: {
  data: InstallerAvailabilityCardData | ToolErrorShape;
}): React.ReactElement {
  if (data && typeof data === "object" && "error" in data && typeof data.error === "string") {
    return <ErrorBanner message={data.error} />;
  }
  const { matches = [], total = 0 } = data as InstallerAvailabilityCardData;

  return (
    <ToolCardShell toolName="getInstallerAvailability" status="ok">
    <div className="my-2 rounded-lg border border-[--rim]/30 bg-[--rim]/10 p-3">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[--rim]/20 text-[--rim]">
          LOCAL INSTALLERS
        </span>
        <span className="text-xs text-[--ink-2]">{total} match{total === 1 ? "" : "es"}</span>
      </div>

      {matches.length === 0 ? (
        <EmptyState ctaLabel="Register your business" />
      ) : (
        <div className="space-y-2">
          {matches.map((m) => (
            <div
              key={m.id}
              className="rounded border border-[--rim]/30 bg-[--bg-near]/50 p-2"
            >
              <div className="flex items-baseline justify-between gap-2 mb-1">
                <span className="text-sm font-medium text-[--ink-bright]">{m.manufacturerName}</span>
                <span className="text-xs text-[--rim] capitalize">
                  {m.serviceType.replace(/_/g, " ")}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
                <div className="text-[--ink-2]">Response time</div>
                <div className="text-[--ink]">
                  {m.responseTimeHours != null ? `${m.responseTimeHours}h` : "—"}
                </div>
                <div className="text-[--ink-2]">Service area</div>
                <div className="text-[--ink]">
                  {m.serviceArea ?? formatRegion(m.countryCode, m.regionCode)}
                </div>
                {m.certifications.length > 0 && (
                  <>
                    <div className="text-[--ink-2]">Certifications</div>
                    <div className="text-[--ink]">{m.certifications.join(", ")}</div>
                  </>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
    </ToolCardShell>
  );
}
