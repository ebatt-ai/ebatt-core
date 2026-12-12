/**
 * eBatt.ai Platform Configuration for Lead Pipeline
 *
 * All platform-specific IDs, list mappings, and feature flags.
 * Listmonk list/template IDs populated in Sprint 3 (2026-02-17).
 */

export const PLATFORM_CONFIG = {
  sourceSite: "ebatt.ai" as const,

  /** Email sender for Listmonk transactional/campaign emails */
  fromEmail: "eBatt.ai <noreply@ebatt.ai>" as const,

  /** Calculator types — uses frontend convention (kebab-case) */
  calculatorTypes: ["ieee-485", "h2-venting", "hybrid-calc"] as const,

  /** Map frontend calculator type → ERPNext tool_used field value */
  erpnextToolMap: {
    "ieee-485": "IEEE485",
    "h2-venting": "H2Vent",
    "hybrid-calc": "HybridCalc",
  } as const,

  /** Frappe CRM (crm.ethospower.ai) lead writes — EBATT-FRAPPE-CRM */
  frappeCrm: {
    businessUnit: "ebatt" as const,
    commentAuthor: { email: "contact@ebatt.ai", name: "ebatt.ai website" },
    /**
     * IANA zone the CRM reads naive datetimes in. MUST match crm.ethospower.ai
     * System Settings → Time Zone (EBATT-BUGFIX-1493); crmDatetime() writes in it.
     */
    siteTimeZone: "Pacific/Auckland",
  },

  /** Listmonk list IDs — mail.ethospower.ai shared instance */
  listmonk: {
    lists: {
      transactional: 19,
      leadsNew: 20,
      leadsMQL: 21,
      opportunities: 22,
      customers: 23,
      interestCalculators: 24,
      interestGeneral: 25,
      interestWhitelabel: 26,
    },
    templates: {
      contactConfirmation: 12,
      welcomeSeries1: 13,
      welcomeSeries2: 14,
      welcomeSeries3: 15,
      contactFollowup: 16,
    },
  },

  /** n8n webhook URLs — set via env vars at runtime */
  webhook: {
    envKey: "N8N_WEBHOOK_URL",
    secretEnvKey: "N8N_WEBHOOK_SECRET",
  },

  /** Contact form interest areas */
  contactForm: {
    interestAreas: [
      "Battery Sizing Calculations",
      "Hydrogen Venting Analysis",
      "Custom Engineering Report",
      "White-Label Partnership",
      "Enterprise / Multi-Tenancy",
      "API Access",
      "General Inquiry",
    ] as const,
    /** Interests that trigger MQL tagging + whitelabel list */
    highIntentInterests: [
      "White-Label Partnership",
      "Enterprise / Multi-Tenancy",
    ] as const,
  },

  /** Feature flags */
  features: {
    /** Skip Turnstile if TURNSTILE_SECRET_KEY not configured */
    requireTurnstile: false,
    /** Enable Listmonk integration (false until secrets configured) */
    enableListmonk: true,
    /** Enable n8n webhook firing */
    enableWebhook: true,
    /** Enable ERPNext CRM integration */
    enableERPNext: true,
  },

  /** Default list IDs for new subscribers from calculator leads */
  getCalculatorLeadLists(): number[] {
    const l = this.listmonk.lists;
    return [l.transactional, l.leadsNew, l.interestCalculators].filter(
      (id) => id > 0,
    );
  },

  /** Default list IDs for contact form submissions */
  getContactFormLists(): number[] {
    const l = this.listmonk.lists;
    return [l.transactional, l.interestGeneral].filter((id) => id > 0);
  },

  /** List IDs for a report-download lead (EBATT-BUGFIX-240): transactional only — never the welcome-drip or interest lists. */
  getReportOnlyLists(): number[] {
    const l = this.listmonk.lists;
    return [l.transactional].filter((id) => id > 0);
  },

  /** List IDs for high-intent (white-label) contacts */
  getWhitelabelLists(): number[] {
    const l = this.listmonk.lists;
    return [l.transactional, l.interestWhitelabel, l.leadsMQL].filter(
      (id) => id > 0,
    );
  },
} as const;

export type CalculatorType = (typeof PLATFORM_CONFIG.calculatorTypes)[number];
export type InterestArea =
  (typeof PLATFORM_CONFIG.contactForm.interestAreas)[number];

/**
 * Tenant-specific platform config overrides.
 * Merges tenant values with shared defaults (Listmonk, ERPNext, n8n are shared in Sprint 1).
 */
export function getTenantPlatformConfig(tenantId: string): Omit<typeof PLATFORM_CONFIG, "sourceSite" | "fromEmail"> & { sourceSite: string; fromEmail: string } {
  if (tenantId === "ethospower") {
    return {
      ...PLATFORM_CONFIG,
      sourceSite: "ethospower.ai" as const,
      fromEmail: "ethosPower.ai <noreply@ethospower.ai>" as const,
    };
  }
  // Default: ebatt
  return PLATFORM_CONFIG;
}
