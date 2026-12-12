/**
 * POST /api/v1/manufacturer/auth/login
 * Request magic link for manufacturer portal login.
 * Always returns 200 regardless of email existence (no enumeration).
 * Rate limited: 5/min/IP.
 */
import { NextRequest, NextResponse } from "next/server";
import { manufacturerLoginSchema } from "@/lib/quotes/schemas";
import { initiateManufacturerLogin } from "@/lib/manufacturer-auth/magic-link";
import { sendManufacturerMagicLink } from "@/lib/manufacturer-auth/email-templates";
import { apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

// In-memory rate limiter: 5 requests / 60 seconds per IP
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;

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

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = getClientIp(request);
  if (!checkRateLimit(ip)) {
    return apiError("rate_limit_exceeded", "Too many login attempts. Please wait before trying again.", {
      status: 429,
    });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("validation_error", "Invalid JSON body", { status: 400 });
  }

  const parsed = manufacturerLoginSchema.safeParse(body);
  if (!parsed.success) {
    return apiError("validation_error", "Invalid email format", { status: 400 });
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
  const env = {
    DB: cfCtx?.env?.DB as D1Database,
    RESEND_API_KEY: (cfCtx?.env?.RESEND_API_KEY ?? process.env.RESEND_API_KEY ?? "") as string,
  };

  // Always return 200 to prevent email enumeration
  const result = await initiateManufacturerLogin(parsed.data.email, env);
  if (result) {
    // Must await — Cloudflare Workers terminate unawaited promises after response
    const emailResult = await sendManufacturerMagicLink(
      parsed.data.email,
      result.token,
      result.firstName,
      env.RESEND_API_KEY,
    );
    if (!emailResult.success) {
      console.error("Manufacturer magic link send failed:", emailResult.error);
    }
  }

  return NextResponse.json(
    { success: true, message: "If an account exists, a login link has been sent." },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
