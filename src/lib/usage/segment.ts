import type { UsageSegment } from "./types";

/**
 * The operator's own email domains: `ebatt.ai` (and its subdomains) plus the operator's
 * Ethospower trading domains. These are not a prospect, customer or tenant partner — Ethospower
 * is the owner's trading name. Source: the CM_S3 item in
 * docs/commercial/programmes/commercial-rulings-programme-2026-12-04.json.
 */
export const OPERATOR_EMAIL_DOMAINS = ["ebatt.ai", "ethospower.ai", "ethospower.org"] as const;

/** Domains used by test accounts; no customer is named. */
export const TEST_EMAIL_DOMAINS = [
  "example.com",
  "example.org",
  "example.net",
  "test.com",
  "mailinator.com",
] as const;

export const TEST_EMAIL_TLDS = [".invalid", ".test", ".example"] as const;

export interface SegmentFacts {
  email: string | null;
  isOperatorOrgMember: boolean;
  ownsNonDefaultTenant: boolean;
  /** Injected so a test can prove the rule without a company name. */
  operatorEmailDomains?: readonly string[];
}

function domainOf(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 0 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase();
}

function atDomain(domain: string | null, base: string): boolean {
  return domain === base || (domain !== null && domain.endsWith(`.${base}`));
}

/**
 * The label stored on an event. Order matters: operator identity wins over a test address,
 * and a test address wins over a tenant-partner organisation.
 */
export function classifySegment(facts: SegmentFacts): UsageSegment {
  const domains = facts.operatorEmailDomains ?? OPERATOR_EMAIL_DOMAINS;
  const domain = facts.email ? domainOf(facts.email) : null;
  if (facts.isOperatorOrgMember || (domain !== null && domains.some((d) => atDomain(domain, d)))) {
    return "internal";
  }
  if (
    domain !== null &&
    (TEST_EMAIL_TLDS.some((tld) => domain.endsWith(tld)) ||
      TEST_EMAIL_DOMAINS.some((base) => atDomain(domain, base)))
  ) {
    return "test";
  }
  return facts.ownsNonDefaultTenant ? "tenant_partner" : "external";
}
