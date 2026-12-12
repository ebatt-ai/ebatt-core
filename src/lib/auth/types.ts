// Authentication types for eBatt.ai Credit-Start system
import { z } from "zod";
import { TERMS_VERSION } from "@/lib/legal/versions";

export type UserRole = "user" | "admin" | "super_admin" | "recipient" | "expert";

export interface User {
  id: string;
  email: string;
  email_verified: boolean;
  email_domain: string;
  domain_type: "business" | "personal" | "disposable";
  signup_date: string;
  last_login?: string;
  company_name?: string;
  first_name?: string;
  last_name?: string;
  account_status: "active" | "suspended" | "deleted";
  role: UserRole;
  // EBATT-871: recorded at sign-up; optional because rows written before the
  // spec read NULL (OD-L3, no forced re-acceptance).
  terms_version?: string;
  terms_accepted_at?: string;
}

export interface UserSession {
  id: string;
  user_id: string;
  expires_at: string;
  last_accessed: string;
  user_agent?: string;
  ip_address?: string;
  is_active: boolean;
}

/** What getSession / getCurrentUser return on a hit. */
export interface SessionLookup {
  user: User;
  session: UserSession;
  /** The site tenant the session was minted on (user_sessions.tenant_id). */
  tenantId: string;
  /**
   * users.tenant_id, verbatim: no "ebatt" fallback (R13). Optional only so typed
   * mocks without it (src/__tests__/credits-purchase.test.ts) still compile.
   */
  homeTenantId?: string;
}

export interface AuthResult {
  success: boolean;
  user?: User;
  session?: UserSession;
  error?: string;
  requires_verification?: boolean;
}

// Zod schemas for validation
export const SignupSchema = z.object({
  email: z.string().email("Invalid email format"),
  first_name: z.string().min(1, "First name required").max(50),
  last_name: z.string().min(1, "Last name required").max(50),
  company_name: z.string().optional(),
  consent: z.boolean().refine((val) => val === true, "Consent required"),
  // EBATT-BUGFIX-2687: optional, unticked-by-default marketing opt-in. Absent means
  // no marketing consent; only this field sets lead-capture `consent`.
  marketing_consent: z.boolean().optional(),
  // EBATT-871 / OD-L4: required, unticked by default. `boolean().refine` (not
  // `z.literal(true)`) keeps the inferred SignupData field a `boolean`, so the
  // component's controlled checkbox can hold `false` before the user ticks it.
  terms_accepted: z.boolean().refine(
    (val) => val === true,
    "You must accept the Terms of Service and Privacy Policy",
  ),
  // OD-L2 / decision D1: the form sends the version it displayed; the schema
  // pins it to the single constant, so a stale tab is refused.
  terms_version: z.literal(TERMS_VERSION),
});

export const LoginSchema = z.object({
  email: z.string().email("Invalid email format"),
});

export const VerifyEmailSchema = z.object({
  token: z.string().min(1, "Verification token required"),
});

export type SignupData = z.infer<typeof SignupSchema>;
export type LoginData = z.infer<typeof LoginSchema>;
export type VerifyEmailData = z.infer<typeof VerifyEmailSchema>;

// Email domain classification
export type DomainType = "business" | "personal" | "disposable";

export interface DomainClassification {
  domain: string;
  type: DomainType;
  confidence: number; // 0-1 confidence score
  is_blocked: boolean; // true for disposable emails
}

// Session configuration
export const SESSION_CONFIG = {
  DURATION_DAYS: 30,
  COOKIE_NAME: "ebatt_session",
  SECURE: true,
  HTTP_ONLY: true,
  SAME_SITE: "strict" as const,
} as const;
