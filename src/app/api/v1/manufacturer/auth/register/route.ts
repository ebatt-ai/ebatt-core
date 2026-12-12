/**
 * POST /api/v1/manufacturer/auth/register
 * Public endpoint for manufacturer self-serve registration.
 * Rate-limited: 3 registrations per hour per IP (prevents spam).
 * Sends verification email + admin notification (awaited — Workers terminate unawaited promises).
 */
import { NextRequest } from "next/server";
import { manufacturerRegistrationSchema } from "@/lib/quotes/schemas";
import {
  checkExistingRegistration,
  registerManufacturer,
} from "@/lib/manufacturer-auth/registration-queries";
import {
  sendRegistrationVerificationEmail,
  sendAdminRegistrationNotification,
} from "@/lib/manufacturer-auth/registration-emails";
import { apiSuccess, apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

// In-memory rate limiter: 3 requests / 1 hour per IP
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 3;
const RATE_WINDOW_MS = 3_600_000; // 1 hour

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count += 1;
  return entry.count <= RATE_LIMIT;
}

function getClientIp(request: NextRequest): string {
  return (
    request.headers.get("cf-connecting-ip") ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown"
  );
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const ip = getClientIp(request);
    if (!checkRateLimit(ip)) {
      return apiError("rate_limit_exceeded", "Too many registration attempts. Please try again later.", {
        status: 429,
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { status: 400, requestId });
    }

    const parsed = manufacturerRegistrationSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid registration data", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const db = cfCtx?.env?.DB as D1Database;
    const resendApiKey = (cfCtx?.env?.RESEND_API_KEY ?? process.env.RESEND_API_KEY ?? "") as string;
    if (!db) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    // Idempotency guard: check for existing email or company name
    const existing = await checkExistingRegistration(
      db,
      parsed.data.email,
      parsed.data.companyName,
    );

    if (existing.emailExists) {
      return apiError("validation_error", "An account with this email already exists", {
        status: 409,
        requestId,
      });
    }

    if (existing.companyExists) {
      return apiError("validation_error", "A company with this name is already registered", {
        status: 409,
        requestId,
      });
    }

    // Register across 3 tables
    const result = await registerManufacturer(db, parsed.data);

    // Must await — Cloudflare Workers terminate unawaited promises after response
    const [verifyResult, notifyResult] = await Promise.allSettled([
      sendRegistrationVerificationEmail(
        parsed.data.email,
        result.verificationToken,
        parsed.data.companyName,
        resendApiKey,
      ),
      sendAdminRegistrationNotification(
        parsed.data.companyName,
        parsed.data.email,
        parsed.data.chemistriesOffered,
        resendApiKey,
      ),
    ]);
    if (verifyResult.status === "rejected") {
      console.error("Failed to send registration verification email:", verifyResult.reason);
    }
    if (notifyResult.status === "rejected") {
      console.error("Failed to send admin registration notification:", notifyResult.reason);
    }

    return apiSuccess(
      { message: "Registration submitted. Check your email to verify your account." },
      { standard: "EBATT-041", requestId, status: 201 },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    // Always log the raw D1 error so wrangler tail can see what fired.
    console.error(JSON.stringify({
      event: "manufacturer_registration_d1_error",
      requestId,
      message,
    }));

    // D1 CHECK constraint violation -> 422 with field-level error.
    // Best-effort column extraction: SQLite surfaces "CHECK constraint failed: <table>.<col>"
    // when the CHECK names a column. Default to account_status (the only known offender on
    // this code path; see BUG-FIX-120) if the column isn't in the message.
    if (message.includes("CHECK constraint failed")) {
      const colMatch = message.match(/CHECK constraint failed:\s*manufacturer_users\.(\w+)/);
      const field = colMatch ? colMatch[1] : "account_status";
      return apiError("validation_error", "Registration data failed a database constraint", {
        status: 422,
        requestId,
        details: { errors: { [field]: [message] } },
      });
    }

    // D1 UNIQUE constraint violations -> 409 with field-specific error.
    if (message.includes("UNIQUE constraint failed: manufacturer_users.email")) {
      return apiError("validation_error", "An account with this email already exists", {
        status: 409,
        requestId,
        details: { errors: { email: ["An account with this email already exists"] } },
      });
    }
    if (message.includes("UNIQUE constraint failed: manufacturers.name")) {
      return apiError("validation_error", "A company with this name is already registered", {
        status: 409,
        requestId,
        details: { errors: { companyName: ["A company with this name is already registered"] } },
      });
    }
    // Fallback for any other UNIQUE failure (unknown column).
    if (message.includes("UNIQUE constraint failed")) {
      return apiError("validation_error", "This company or email is already registered", {
        status: 409,
        requestId,
      });
    }

    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
