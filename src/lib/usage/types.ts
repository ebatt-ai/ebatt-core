/** The events recorded after a successful action. A value is a D1 `kind`, stored verbatim. */
export const USAGE_EVENT_KINDS = [
  "calc.ieee485",
  "calc.h2venting",
  "calc.spatial",
  "calc.equipmentrack",
  "calc.raps",
  "calc.ups",
  "report.draft",
  "report.submission",
  "quote.issued",
] as const;
export type UsageEventKind = (typeof USAGE_EVENT_KINDS)[number];

/** The label stored on an event. Segments are labels, never addresses (PRD R10). */
export const USAGE_SEGMENTS = ["internal", "test", "tenant_partner", "external"] as const;
export type UsageSegment = (typeof USAGE_SEGMENTS)[number];

/** The D1 row, snake_case exactly as migration 0120 stores it. `synthetic` is 0 or 1. */
export interface UsageEventRow {
  id: string;
  occurred_at: string;
  kind: UsageEventKind;
  tenant_id: string;
  org_id: string | null;
  user_id: string | null;
  anon_id: string | null;
  segment: UsageSegment;
  synthetic: number;
}

/** One grouped month row; `count` is already synthetic-excluded. */
export interface UsageCountRow {
  month: string;
  tenantId: string;
  segment: UsageSegment;
  kind: UsageEventKind;
  count: number;
}

export interface UsageExternalAccountRow {
  month: string;
  externalAccounts: number;
}

export interface UsageQuoteTenantRow {
  month: string;
  tenantId: string | null;
  tenantLabel: string;
  quotesIssued: number;
}

export interface UsageReport {
  month: string;
  rows: UsageCountRow[];
  totals: Partial<Record<UsageEventKind, number>>;
  externalAccounts: UsageExternalAccountRow[];
  quotesByTenant: UsageQuoteTenantRow[];
}
