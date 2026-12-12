import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { useCreditForPDF } from "@/lib/credits/manager";
import { creditsWaivedForRequest } from "@/lib/credits/tenant-waiver";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { BUILD_VERSION } from "@/lib/build-version";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

interface UseCreditRequest {
  pdfTier: "draft" | "submission";
  calculatorType: "ieee485" | "hydrogen-venting";
  calculationHash: string;
}

const CALCULATOR_TYPE_MAP: Record<string, "ieee485" | "hydrogen-venting"> = {
  "ieee-485": "ieee485",
  "ieee485": "ieee485",
  "h2-venting": "hydrogen-venting",
  "hydrogen-venting": "hydrogen-venting",
};

function noCacheHeaders(): Headers {
  const headers = new Headers();
  headers.set(
    "Cache-Control",
    "no-store, no-cache, must-revalidate, proxy-revalidate",
  );
  headers.set("Pragma", "no-cache");
  headers.set("Expires", "0");
  headers.set("X-Build-Version", BUILD_VERSION);
  return headers;
}

function validateUseCreditRequest(data: unknown): {
  isValid: boolean;
  errors: string[];
  parsed?: UseCreditRequest;
} {
  const errors: string[] = [];
  const d = data as Record<string, unknown>;

  if (!d.pdfTier || !["draft", "submission"].includes(d.pdfTier as string)) {
    errors.push("Invalid PDF tier. Must be 'draft' or 'submission'");
  }

  if (
    !d.calculatorType ||
    !CALCULATOR_TYPE_MAP[d.calculatorType as string]
  ) {
    errors.push(
      "Invalid calculator type. Must be 'ieee485' or 'hydrogen-venting'",
    );
  }

  if (
    !d.calculationHash ||
    typeof d.calculationHash !== "string" ||
    d.calculationHash.length < 8
  ) {
    errors.push("Calculation hash is required (minimum 8 characters)");
  }

  if (errors.length === 0) {
    return {
      isValid: true,
      errors: [],
      parsed: {
        pdfTier: d.pdfTier as "draft" | "submission",
        calculatorType: CALCULATOR_TYPE_MAP[d.calculatorType as string],
        calculationHash: d.calculationHash as string,
      },
    };
  }

  return { isValid: false, errors };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return NextResponse.json(
        { success: false, error: "Service temporarily unavailable" },
        { status: 500, headers: noCacheHeaders() },
      );
    }

    const userSession = await getCurrentUser(request, env);
    if (!userSession) {
      return NextResponse.json(
        { success: false, error: "Authentication required" },
        { status: 401, headers: noCacheHeaders() },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch (_parseError) {
      return NextResponse.json(
        { success: false, error: "Invalid JSON in request body" },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    console.log(JSON.stringify({
      event: "credit_use_request",
      userId: userSession.user.id,
      body,
      buildVersion: BUILD_VERSION,
    }));

    const validation = validateUseCreditRequest(body);
    if (!validation.isValid) {
      return NextResponse.json(
        { success: false, error: "Validation failed", details: validation.errors },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    const { pdfTier, calculatorType, calculationHash } = validation.parsed!;

    // EBATT-897: only a submission PDF has a price, so only it reads the site's waiver.
    const waived = pdfTier === "submission" && (await creditsWaivedForRequest(request, env));

    const result = await useCreditForPDF(
      userSession.user.id,
      pdfTier,
      calculatorType,
      calculationHash,
      request,
      env,
      { waived },
    );

    if (!result.success) {
      return NextResponse.json(
        {
          success: false,
          error: result.error || "Failed to process credit transaction",
          credits_available: result.remaining_balance,
        },
        { status: 400, headers: noCacheHeaders() },
      );
    }

    return NextResponse.json(
      {
        success: true,
        credits_deducted: result.credits_deducted,
        remaining_balance: result.remaining_balance,
        transaction_id: result.transaction_id,
        message:
          pdfTier === "draft"
            ? "Draft PDF download recorded (no credits deducted)"
            : waived
              ? "Submission PDF download recorded (no credits deducted on this site)"
              : `${result.credits_deducted} credit(s) deducted. ${result.remaining_balance} remaining.`,
      },
      { headers: noCacheHeaders() },
    );
  } catch (_error) {
    return NextResponse.json(
      { success: false, error: "Internal server error" },
      { status: 500, headers: noCacheHeaders() },
    );
  }
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed. Use POST to deduct credits." },
    { status: 405, headers: noCacheHeaders() },
  );
}
