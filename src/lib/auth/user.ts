// User authentication functions for eBatt.ai Credit-Start system
import {
  User,
  AuthResult,
  SignupData,
  LoginData,
  VerifyEmailData,
} from "./types";
import {
  classifyEmailDomain,
  getInitialCredits,
  isDomainAllowed,
} from "../email/domain-classifier";
import { createSession } from "./session";
import { admitOnSite, type SiteAccount } from "./site-admission";
import { runSignInOrgHooks } from "@/lib/orgs/queries";
import { D1Database } from "../cloudflare-types";
import {
  generateVerificationHTML,
  generateLoginHTML,
  generateVerificationText,
  generateLoginText,
} from "./email-templates";
import { resolveTenantById, type TenantConfig } from "../api/tenant";
import { tenantSiteHost } from "../api/tenant-hosts";

interface CloudflareEnv {
  DB: D1Database;
  RESEND_API_KEY: string;
}

/**
 * Creates a new user account and sends verification email.
 * Tenant context determines email sender and redirect URL domain.
 */
export async function signupUser(
  data: SignupData,
  request: Request,
  env: CloudflareEnv,
  tenant: TenantConfig,
): Promise<AuthResult> {
  const tenantId = tenant.id;
  try {
    // Classify email domain
    const domainClassification = classifyEmailDomain(data.email);

    // Block disposable emails
    if (!isDomainAllowed(domainClassification.type)) {
      return {
        success: false,
        error:
          "Temporary or disposable email addresses are not allowed. Please use your business or personal email.",
      };
    }

    // Check if user already exists (tenant-scoped: UNIQUE(email) still global for Sprint 1)
    const existingUser = await env.DB.prepare(
      `
      SELECT email FROM users WHERE email = ?
    `,
    )
      .bind(data.email.toLowerCase())
      .first();

    if (existingUser) {
      return {
        success: false,
        error:
          "An account with this email already exists. Try logging in instead.",
      };
    }

    // Generate verification token and user ID
    const userId = generateUserId();
    const verificationToken = generateVerificationToken();
    const verificationExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    const ipAddress =
      request.headers.get("cf-connecting-ip") ||
      request.headers.get("x-forwarded-for") ||
      "unknown";

    // Create user record with tenant_id
    await env.DB.prepare(
      `
      INSERT INTO users (
        id, email, email_domain, domain_type, first_name, last_name,
        company_name, verification_token, verification_expires, signup_ip, tenant_id,
        terms_version, terms_accepted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    )
      .bind(
        userId,
        data.email.toLowerCase(),
        domainClassification.domain,
        domainClassification.type,
        data.first_name,
        data.last_name,
        data.company_name || null,
        verificationToken,
        verificationExpires.toISOString(),
        ipAddress,
        tenantId,
        data.terms_version,
        new Date().toISOString(),
      )
      .run();

    // Create initial credit allocation with tenant_id
    const initialCredits = getInitialCredits(domainClassification.type);
    if (initialCredits > 0) {
      await env.DB.prepare(
        `
        INSERT INTO credits (
          user_id, credit_type, credits_granted, credits_remaining, expiry_date, tenant_id
        ) VALUES (?, ?, ?, ?, ?, ?)
      `,
      )
        .bind(
          userId,
          "signup_bonus",
          initialCredits,
          initialCredits,
          new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(), // 30 days
          tenantId,
        )
        .run();
    }

    // Send verification email (tenant-aware: uses TenantConfig)
    const emailSent = await sendVerificationEmail(
      data.email,
      verificationToken,
      data.first_name,
      initialCredits,
      env,
      tenant,
    );

    if (!emailSent) {
      // If email fails, still return success but note the issue
    }

    return {
      success: true,
      requires_verification: true,
      error: emailSent
        ? undefined
        : "Account created but verification email failed to send. Please contact support.",
    };
  } catch (_error) {
    return {
      success: false,
      error: "Failed to create account. Please try again.",
    };
  }
}

/**
 * Verifies email address and activates account.
 * Reads tenant_id from user record for session creation.
 */
export async function verifyEmail(
  data: VerifyEmailData,
  request: Request,
  env: CloudflareEnv,
): Promise<AuthResult & { tenantId?: string }> {
  try {
    // Find user by verification token (includes tenant_id)
    const userRecord = await env.DB.prepare(
      `
      SELECT id, email, email_verified, verification_expires, first_name, last_name, tenant_id
      FROM users
      WHERE verification_token = ? AND verification_expires > datetime('now')
    `,
    )
      .bind(data.token)
      .first<any>();

    if (!userRecord) {
      return {
        success: false,
        error:
          "Invalid or expired verification link. Please request a new verification email.",
      };
    }

    if (userRecord.email_verified) {
      return {
        success: false,
        error: "Email is already verified. You can log in to your account.",
      };
    }

    // Mark email as verified and clear verification token
    await env.DB.prepare(
      `
      UPDATE users
      SET email_verified = TRUE,
          verification_token = NULL,
          verification_expires = NULL,
          last_login = datetime('now')
      WHERE id = ?
    `,
    )
      .bind(userRecord.id)
      .run();

    // Get updated user data
    const user = await getUserById(userRecord.id, env);
    if (!user) {
      return {
        success: false,
        error: "Failed to retrieve user data after verification.",
      };
    }

    const tenantId = userRecord.tenant_id || "ebatt";

    await runSignInOrgHooks(env.DB, user.id, user.email);

    // Create session with tenant_id
    const session = await createSession(user.id, request, env, tenantId);

    return {
      success: true,
      user,
      session,
      tenantId,
    };
  } catch (_error) {
    return {
      success: false,
      error: "Failed to verify email. Please try again.",
    };
  }
}

/**
 * Initiates login by sending magic link.
 * User lookup is global (UNIQUE(email) in Sprint 1). Tenant context
 * is used for email sender and redirect URL domain. An account whose home
 * tenant differs from the site is refused unless admitOnSite (ADR-044 rule 6) admits it.
 */
export async function initiateLogin(
  data: LoginData,
  request: Request,
  env: CloudflareEnv,
  tenant: TenantConfig,
): Promise<AuthResult> {
  try {
    // Find user by email (global lookup — UNIQUE(email) in Sprint 1)
    const userRecord = await env.DB.prepare(
      `
      SELECT id, email, email_verified, first_name, tenant_id, role, account_status
      FROM users
      WHERE email = ? AND account_status = 'active'
    `,
    )
      .bind(data.email.toLowerCase())
      .first<any>();

    if (!userRecord) {
      return {
        success: false,
        error:
          "No account found with this email address. Please sign up first.",
      };
    }

    if (!userRecord.email_verified) {
      return {
        success: false,
        error:
          "Please verify your email address first. Check your inbox for the verification link.",
      };
    }

    // MT-P1A-S1 (was EBATT-618): refuse before minting a token or sending email.
    const homeTenantId: string = userRecord.tenant_id || "ebatt";
    if (!(await admitOnSite(env.DB, userRecord.id, toSiteAccount(userRecord, homeTenantId), tenant.id))) {
      const home = await resolveTenantById(homeTenantId, env);
      return {
        success: false,
        error: `This email is registered on ${home.displayName}. Sign in there, or register on ${tenant.displayName} with a different email address.`,
      };
    }

    // Generate new verification token for login
    const loginToken = generateVerificationToken();
    const tokenExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await env.DB.prepare(
      `
      UPDATE users
      SET verification_token = ?, verification_expires = ?
      WHERE id = ?
    `,
    )
      .bind(loginToken, tokenExpires.toISOString(), userRecord.id)
      .run();

    // Send magic link email (tenant-aware: uses TenantConfig)
    const emailSent = await sendLoginEmail(
      data.email,
      loginToken,
      userRecord.first_name,
      env,
      tenant,
    );

    if (!emailSent) {
      return {
        success: false,
        error: "Failed to send login email. Please try again.",
      };
    }

    return {
      success: true,
    };
  } catch (_error) {
    return {
      success: false,
      error: "Failed to send login email. Please try again.",
    };
  }
}

/**
 * Completes login using magic link token.
 * The session tenant is `siteTenantId` when admitOnSite (ADR-044 rule 6) admits the
 * account there, otherwise the account's home tenant.
 */
export async function completeLogin(
  token: string,
  request: Request,
  env: CloudflareEnv,
  siteTenantId?: string,
): Promise<AuthResult & { tenantId?: string }> {
  try {
    // Find user by login token (includes tenant_id)
    const userRecord = await env.DB.prepare(
      `
      SELECT id, tenant_id, role, email, email_verified, account_status FROM users
      WHERE verification_token = ? AND verification_expires > datetime('now') AND email_verified = TRUE
        AND account_status = 'active'
    `,
    )
      .bind(token)
      .first<any>();

    if (!userRecord) {
      return {
        success: false,
        error:
          "Invalid or expired login link. Please request a new login email.",
      };
    }

    // Clear token and update last login
    await env.DB.prepare(
      `
      UPDATE users
      SET verification_token = NULL,
          verification_expires = NULL,
          last_login = datetime('now')
      WHERE id = ?
    `,
    )
      .bind(userRecord.id)
      .run();

    // Get user data
    const user = await getUserById(userRecord.id, env);
    if (!user) {
      return {
        success: false,
        error: "Failed to retrieve user data.",
      };
    }

    // Rule re-checked at completion, so a token replayed on another host gains nothing.
    const homeTenantId: string = userRecord.tenant_id || "ebatt";
    const tenantId =
      siteTenantId && (await admitOnSite(env.DB, userRecord.id, toSiteAccount(userRecord, homeTenantId), siteTenantId))
        ? siteTenantId
        : homeTenantId;

    await runSignInOrgHooks(env.DB, user.id, user.email);

    // Create session with tenant_id
    const session = await createSession(user.id, request, env, tenantId);

    return {
      success: true,
      user,
      session,
      tenantId,
    };
  } catch (_error) {
    return {
      success: false,
      error: "Failed to complete login. Please try again.",
    };
  }
}

/**
 * Retrieves user by ID
 */
export async function getUserById(
  userId: string,
  env: CloudflareEnv,
): Promise<User | null> {
  try {
    const result = await env.DB.prepare(
      `
      SELECT
        id, email, email_verified, email_domain, domain_type,
        signup_date, last_login, company_name, first_name, last_name, account_status, role
      FROM users
      WHERE id = ? AND account_status = 'active'
    `,
    )
      .bind(userId)
      .first<any>();

    if (!result) return null;

    return {
      id: result.id,
      email: result.email,
      email_verified: result.email_verified === 1,
      email_domain: result.email_domain,
      domain_type: result.domain_type,
      signup_date: result.signup_date,
      last_login: result.last_login,
      company_name: result.company_name,
      first_name: result.first_name,
      last_name: result.last_name,
      account_status: result.account_status,
      role: result.role || "user",
    };
  } catch (_error) {
    return null;
  }
}

// Helper functions

/** Maps a users row (D1 returns email_verified as 0/1) to the site-admission input. */
function toSiteAccount(
  row: { email_verified: unknown; account_status?: string | null },
  homeTenantId: string,
): SiteAccount {
  return { homeTenantId, emailVerified: Boolean(row.email_verified), accountStatus: row.account_status ?? "" };
}

function generateUserId(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function generateVerificationToken(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

/**
 * Derive the site base URL from validated TenantConfig. EBATT-682 S5: a link that completes sign-in
 * must land on the host the user started from, because the session cookie is host-only per host
 * (ADR-060). `servedHost` is set only on a validated tenants.domain / tenant_domains match, never
 * from the raw Host, and is absent on the localhost and unknown-host paths (which stay ebatt.ai).
 * Exported only for its unit test; the two callers are sendVerificationEmail and sendLoginEmail.
 */
export function getSiteUrl(tenant: TenantConfig): string {
  return `https://${tenantSiteHost(tenant)}`;
}

/**
 * Derive email sender from validated TenantConfig.
 * No longer reads raw Host header — uses D1-validated tenant email config.
 */
function getEmailSender(tenant: TenantConfig): { from: string; replyTo: string; displayName: string } {
  return {
    from: tenant.fromEmail,
    replyTo: tenant.replyToEmail,
    displayName: tenant.displayName,
  };
}

async function sendVerificationEmail(
  email: string,
  token: string,
  firstName: string,
  creditsAvailable: number,
  env: CloudflareEnv,
  tenant: TenantConfig,
): Promise<boolean> {
  try {
    const siteUrl = getSiteUrl(tenant);
    const sender = getEmailSender(tenant);
    const verifyUrl = `${siteUrl}/auth/verify?token=${token}`;
    const contactUrl = `${siteUrl}/contact`;

    const templateData = {
      firstName,
      verifyUrl,
      creditsAvailable,
    };

    const emailData = {
      from: sender.from,
      reply_to: sender.replyTo,
      to: email,
      subject: `Activate Your ${sender.displayName} Account`,
      html: generateVerificationHTML(templateData, contactUrl),
      text: generateVerificationText(templateData, contactUrl),
    };

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(emailData),
    });

    return response.ok;
  } catch (_error) {
    return false;
  }
}

async function sendLoginEmail(
  email: string,
  token: string,
  firstName: string,
  env: CloudflareEnv,
  tenant: TenantConfig,
): Promise<boolean> {
  try {
    const siteUrl = getSiteUrl(tenant);
    const sender = getEmailSender(tenant);
    const loginUrl = `${siteUrl}/auth/login?token=${token}`;
    const contactUrl = `${siteUrl}/contact`;

    const templateData = {
      firstName,
      loginUrl,
    };

    const emailData = {
      from: sender.from,
      reply_to: sender.replyTo,
      to: email,
      subject: `Log In to Your ${sender.displayName} Account`,
      html: generateLoginHTML(templateData, contactUrl),
      text: generateLoginText(templateData, contactUrl),
    };

    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(emailData),
    });

    return response.ok;
  } catch (_error) {
    return false;
  }
}
