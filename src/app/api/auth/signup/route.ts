// API route for user signup
import { NextRequest, NextResponse } from "next/server";
import { SignupSchema } from "@/lib/auth/types";
import { signupUser } from "@/lib/auth/user";
import { resolveTenant } from "@/lib/api/tenant";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { captureLeadAsync } from "@/lib/lead-pipeline/capture";
import {
  checkRollingWindow,
  recordHit,
} from "@/lib/rate-limit/rolling-window";
import { scheduleBackground } from "@/lib/schedule-background";
import { verifyTurnstileToken } from "@/lib/turnstile/verify";

// CloudFlare Workers D1 binding type
interface Env {
  DB: D1Database;
  RESEND_API_KEY: string;
  AI_CACHE?: KVNamespace;
  TURNSTILE_SECRET_KEY?: string;
}

// One-shot warning per cold-start when Turnstile secret missing (Fallback F2).
let turnstileMisconfigLogged = false;

const SIGNUP_IP_MAX = 5;
const SIGNUP_IP_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export async function POST(request: NextRequest) {
  try {
    // Parse and validate request body
    const body = await request.json();
    const turnstileToken =
      typeof body?.turnstileToken === "string" ? body.turnstileToken : undefined;
    const validatedData = SignupSchema.parse(body);

    // Get CloudFlare Workers environment
    // any: CloudFlare Workers context symbol access requires any cast for globalThis
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 500 },
      );
    }

    // Resolve client IP: CF-Connecting-IP preferred, else XFF first hop.
    const cfIp = request.headers.get("cf-connecting-ip");
    const xff = request.headers.get("x-forwarded-for");
    const ip = cfIp ?? (xff ? xff.split(",")[0].trim() : null) ?? "unknown";

    // Signup velocity cap: 5 / hour / IP.
    const rl = checkRollingWindow(
      "signup_ip",
      ip,
      SIGNUP_IP_MAX,
      SIGNUP_IP_WINDOW_MS,
    );
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: "Too many signup attempts. Please try again later." },
        { status: 429, headers: new Headers({ "Retry-After": String(rl.retryAfterSec) }) },
      );
    }

    // Turnstile verify (skipped if secret not provisioned — Fallback F2).
    const secret = env.TURNSTILE_SECRET_KEY;
    if (secret) {
      if (!turnstileToken) {
        return NextResponse.json(
          { success: false, error: "CAPTCHA token required" },
          { status: 400 },
        );
      }
      const verifyResult = await verifyTurnstileToken(turnstileToken, secret, ip);
      if (!verifyResult.ok) {
        return NextResponse.json(
          { success: false, error: "CAPTCHA verification failed" },
          { status: 403 },
        );
      }
    } else if (!turnstileMisconfigLogged) {
      console.warn(
        "[auth/signup] turnstile_misconfigured: TURNSTILE_SECRET_KEY not set; proceeding without verification",
      );
      turnstileMisconfigLogged = true;
    }

    recordHit("signup_ip", ip);

    // Resolve tenant from Host header
    const tenant = await resolveTenant(request, env);

    // Create user account with tenant context
    const result = await signupUser(validatedData, request, env, tenant);

    if (result.success) {
      // Lead capture outlives the response via waitUntil (#1388). Never
      // awaited here, so it never delays the signup response.
      scheduleBackground(
        captureLeadAsync({
          email: validatedData.email,
          fullName: `${validatedData.first_name} ${validatedData.last_name}`.trim(),
          company: validatedData.company_name,
          calculatorType: "ieee-485",
          // EBATT-BUGFIX-2687: only the optional marketing box is marketing
          // consent; the required service-notification box is not.
          consent: validatedData.marketing_consent === true,
        }),
        "signup_lead_capture_waituntil_failed",
      );

      return NextResponse.json({
        success: true,
        requires_verification: result.requires_verification,
        message:
          "Account created successfully. Please check your email for verification instructions.",
      });
    } else {
      return NextResponse.json(
        { success: false, error: result.error },
        { status: 400 },
      );
    }
  } catch (error: any) {
    // Handle validation errors
    if (error.issues) {
      return NextResponse.json(
        {
          success: false,
          error: "Validation failed",
          details: error.issues,
        },
        { status: 400 },
      );
    }

    // Handle other errors
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500 },
    );
  }
}

// Only POST method is allowed
export async function GET() {
  return NextResponse.json({ error: "Method not allowed" }, { status: 405 });
}
