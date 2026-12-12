'use client';

/**
 * LocalSuppliersPanel — anonymised vendor listings sibling to <CostBreakdownPanel>.
 * Renders supplier cards from the cost-analysis `localSuppliers` projection.
 * Per EBATT-229a §2.3, NO contact info is rendered here — contact_details_json
 * surfaces only via the per-vendor unlock route, never the calculator surface.
 *
 * EBATT-229a Sprint 3 (spec §4.4 + §8.1.C).
 */
import { useState } from 'react';
import type { VendorListingSummary } from '@/app/api/v1/hybrid/cost-analysis/route';
import { GetQuoteModal } from './GetQuoteModal';

export interface LocalSuppliersPanelProps {
  suppliers: VendorListingSummary[];
  resolvedCountry: string | null;
  resolvedRegion: string | null;
  systemSpec: object;
  initialContactDetails?: { name?: string; email?: string };
}

const CATEGORY_LABEL: Record<VendorListingSummary['category'], string> = {
  solar_pv: 'Solar PV',
  battery: 'Battery',
  inverter: 'Inverter',
  generator: 'Generator',
};

const PRICE_TYPE_UNIT: Record<VendorListingSummary['priceType'], string> = {
  unit: '',
  per_kwh: '/kWh',
  per_kw: '/kW',
};

function formatPrice(s: VendorListingSummary): string {
  if (s.priceAmount === null) return 'Price on request';
  const amount = s.priceAmount.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return `${s.priceCurrency} ${amount}${PRICE_TYPE_UNIT[s.priceType]}`;
}

export function LocalSuppliersPanel({
  suppliers,
  resolvedCountry,
  resolvedRegion,
  systemSpec,
  initialContactDetails,
}: LocalSuppliersPanelProps): React.ReactElement {
  const [openVendor, setOpenVendor] = useState<VendorListingSummary | null>(null);

  const locationSummary = {
    country: resolvedCountry,
    region: resolvedRegion,
  };

  if (suppliers.length === 0) {
    const where = [resolvedCountry, resolvedRegion].filter(Boolean).join(' ');
    return (
      <div className="hybrid-local-suppliers hybrid-local-suppliers--empty p-4 rounded-lg border border-slate-700 bg-slate-900/50">
        <h3 className="hybrid-local-suppliers__title text-lg font-semibold text-white mb-2">Local Suppliers</h3>
        <p className="hybrid-local-suppliers__empty-message text-sm text-slate-400">
          No local suppliers in {where || 'your region'}. Showing benchmark prices instead.
        </p>
      </div>
    );
  }

  return (
    <div className="hybrid-local-suppliers p-4 rounded-lg border border-slate-700 bg-slate-900/50">
      <h3 className="hybrid-local-suppliers__title text-lg font-semibold text-white mb-3">Local Suppliers</h3>
      <div className="hybrid-local-suppliers__grid grid gap-3 md:grid-cols-2">
        {suppliers.map((s) => (
          <div
            key={s.id}
            data-category={s.category}
            className="hybrid-local-suppliers__card p-3 rounded-lg border border-slate-700 bg-slate-800/60 flex flex-col gap-2"
          >
            <div className="hybrid-local-suppliers__card-header flex items-start justify-between gap-2">
              <div className="hybrid-local-suppliers__brand">
                <div className="text-base font-semibold text-white">
                  {s.brand ?? s.manufacturerName}
                </div>
                <div className="hybrid-local-suppliers__product text-xs text-slate-400">{s.productName}</div>
              </div>
              <span className="hybrid-local-suppliers__category text-[10px] uppercase tracking-wide px-2 py-0.5 rounded bg-slate-700 text-slate-200">
                {CATEGORY_LABEL[s.category]}
              </span>
            </div>
            <div className="hybrid-local-suppliers__price text-sm font-medium text-white">{formatPrice(s)}</div>
            {s.certifications.length > 0 && (
              <div className="hybrid-local-suppliers__certifications flex flex-wrap gap-1">
                {s.certifications.map((c) => (
                  <span
                    key={c}
                    className="hybrid-local-suppliers__cert-chip text-[10px] px-1.5 py-0.5 rounded bg-slate-700 text-slate-300"
                  >
                    {c}
                  </span>
                ))}
              </div>
            )}
            <div className="hybrid-local-suppliers__lead-row text-xs text-slate-400 flex flex-wrap gap-x-3">
              {s.leadTimeDays !== null && <span>Lead time: {s.leadTimeDays} days</span>}
              {s.warrantyYears !== null && <span>Warranty: {s.warrantyYears} years</span>}
            </div>
            <button
              type="button"
              onClick={() => setOpenVendor(s)}
              className="hybrid-local-suppliers__cta mt-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-500 transition-colors"
            >
              Get Quote
            </button>
          </div>
        ))}
      </div>
      {openVendor && (
        <GetQuoteModal
          open={true}
          vendorId={openVendor.manufacturerId}
          vendorName={openVendor.brand ?? openVendor.manufacturerName}
          systemSpec={systemSpec}
          locationSummary={locationSummary}
          initialContactDetails={initialContactDetails}
          onClose={() => setOpenVendor(null)}
        />
      )}
    </div>
  );
}
