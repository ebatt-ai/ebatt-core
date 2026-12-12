export type VendorListingCategory = 'solar_pv' | 'battery' | 'inverter' | 'generator';
export type VendorPriceType = 'unit' | 'per_kwh' | 'per_kw';
export type VendorListingStatus = 'pending' | 'active' | 'rejected';
export type VendorServiceType = 'design' | 'installation' | 'commissioning' | 'maintenance' | 'warranty';
export type VendorPricingModel = 'hourly' | 'fixed' | 'per_kw' | 'quote_required';
export type VendorLeadTrigger = 'calculator_match' | 'quote_request' | 'ai_inquiry';
export type VendorLeadStatus = 'new' | 'viewed' | 'contacted' | 'converted' | 'declined';
export type VendorContactPreference = 'email' | 'phone' | 'either';

export interface VendorListingRow {
  id: string;
  manufacturer_id: number;
  category: VendorListingCategory;
  product_name: string;
  brand: string | null;
  model: string | null;
  specifications_json: string;
  /** Whole units of `price_currency` (e.g. 4200 == AUD 4,200). NOT cents. BUG-FIX-123. */
  price_amount: number | null;
  price_currency: string;
  price_type: VendorPriceType;
  moq: number;
  lead_time_days: number | null;
  warranty_years: number | null;
  country_code: string | null;
  region_code: string | null;
  service_area_json: string | null;
  certifications_json: string | null;
  status: VendorListingStatus;
  available: 0 | 1;
  rejection_reason: string | null;
  listed_at: number;
  updated_at: number;
  expires_at: number | null;
  deleted_at: number | null;
}

export interface VendorServiceRow {
  id: string;
  manufacturer_id: number;
  service_type: VendorServiceType;
  description: string | null;
  pricing_model: VendorPricingModel;
  /** Whole units of `price_currency` (e.g. 4200 == AUD 4,200). NOT cents. BUG-FIX-123. */
  price_amount: number | null;
  price_currency: string;
  country_code: string | null;
  region_code: string | null;
  service_area_json: string;
  certifications_json: string | null;
  min_system_size_kw: number | null;
  max_system_size_kw: number | null;
  response_time_hours: number | null;
  status: VendorListingStatus;
  available: 0 | 1;
  rejection_reason: string | null;
  listed_at: number;
  updated_at: number;
  deleted_at: number | null;
}

/**
 * Vendor-visible lead summary. NEVER includes contact_details_json.
 * The full lead row (with contact_details_json) is only returned by EBATT-229's
 * unlock route after a credit-spend transaction.
 */
export interface VendorLeadSummary {
  id: string;
  vendor_id: number;
  trigger_type: VendorLeadTrigger;
  system_spec_json: string;
  location_summary_json: string;
  status: VendorLeadStatus;
  created_at: number;
  viewed_at: number | null;
  contacted_at: number | null;
  unlocked_at: number | null;
}

/**
 * Full vendor_leads row including contact_details_json. Returned only after
 * EBATT-229a's unlock flow succeeds (credit-debit + UPDATE unlocked_at).
 * Direct D1 reads (admin/debug) may also surface this shape; vendor-facing
 * read paths must use VendorLeadSummary.
 */
export interface VendorLeadRow {
  id: string;
  vendor_id: number;
  user_id: string | null;
  trigger_type: VendorLeadTrigger;
  system_spec_json: string;
  location_summary_json: string;
  contact_details_json: string | null;
  contact_preference: VendorContactPreference | null;
  status: VendorLeadStatus;
  unlocked_at: number | null;
  created_at: number;
  viewed_at: number | null;
  contacted_at: number | null;
}

export interface VendorListingFilter {
  countryCode?: string | null;
  regionCode?: string | null;
  category?: VendorListingCategory;
  status?: VendorListingStatus;
  availableOnly?: boolean;
  limit?: number;
  offset?: number;
}

export interface VendorServiceFilter {
  countryCode?: string | null;
  regionCode?: string | null;
  serviceType?: VendorServiceType;
  status?: VendorListingStatus;
  availableOnly?: boolean;
  limit?: number;
  offset?: number;
}

/**
 * Public-read vendor match shape exposed to AI tools and project-context (EBATT-230).
 * Strict subset of VendorListingRow + manufacturer name JOIN. NEVER includes anything
 * from vendor_leads (anonymisation gate, EBATT-230 §2.4).
 */
export interface VendorMatchSummary {
  id: string;
  manufacturerId: number;
  manufacturerName: string;
  category: VendorListingCategory;
  productName: string;
  brand: string | null;
  /** Whole units of `priceCurrency` (e.g. 4200 == AUD 4,200). NOT cents. BUG-FIX-123. */
  priceAmount: number | null;
  priceCurrency: string | null;
  certifications: string[];
  leadTimeDays: number | null;
  warrantyYears: number | null;
  countryCode: string | null;
  regionCode: string | null;
}

/**
 * Public-read service match shape exposed to AI tools (EBATT-230). Symmetric to
 * VendorMatchSummary, projects a subset of VendorServiceRow + manufacturer name JOIN.
 */
export interface VendorServiceMatchSummary {
  id: string;
  manufacturerId: number;
  manufacturerName: string;
  serviceType: VendorServiceType;
  responseTimeHours: number | null;
  serviceArea: string | null;
  certifications: string[];
  countryCode: string | null;
  regionCode: string | null;
}
