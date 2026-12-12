// API route for login (magic link initiation)
import { NextRequest, NextResponse } from "next/server";
import { LoginSchema } from "@/lib/auth/types";
import { initiateLogin } from "@/lib/auth/user";
import { resolveTenant } from "@/lib/api/tenant";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

// CloudFlare Workers D1 binding type
interface Env {
  DB: D1Database;
  RESEND_API_KEY: string;
  AI_CACHE?: KVNamespace;
}

export async function POST(request: NextRequest) {
  try {
    // Parse and validate request body
    const body = await request.json();
    const validatedData = LoginSchema.parse(body);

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

    // Resolve tenant from Host header
    const tenant = await resolveTenant(request, env);

    // Initiate login process
    const result = await initiateLogin(validatedData, request, env, tenant);

    if (result.success) {
      return NextResponse.json({
        success: true,
        message: "Login link sent to your email. Please check your inbox.",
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
          error: "Invalid email address",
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
