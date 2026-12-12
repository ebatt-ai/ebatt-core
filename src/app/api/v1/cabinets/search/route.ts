/**
 * GET /api/v1/cabinets/search — search cabinet catalog with text + filters.
 * Public endpoint (no auth). Cacheable 5min.
 * EBATT-058 Sprint 2.
 */
import { NextRequest, NextResponse } from "next/server";
import { searchCabinets } from "@/lib/cabinets/queries";
import { searchCabinetsQuerySchema } from "@/lib/cabinets/schemas";
import type { D1Database } from "@/lib/cloudflare-types";

interface Env {
  DB: D1Database;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as Record<string, unknown>)[
      Symbol.for("__cloudflare-context__") as unknown as string
    ] as { env?: Env } | undefined;
    if (!env?.env?.DB) {
      return NextResponse.json(
        {
          success: false,
          error: { type: "internal_error", message: "Service temporarily unavailable" },
        },
        { status: 503 },
      );
    }

    const sp = request.nextUrl.searchParams;
    const raw: Record<string, string> = {};
    for (const key of ["query", "category", "mounting_type", "min_width_mm", "max_width_mm", "min_height_mm", "max_height_mm", "is_open_frame", "review_status"]) {
      const val = sp.get(key);
      if (val !== null) raw[key] = val;
    }

    const parsed = searchCabinetsQuerySchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            type: "validation_error",
            message: parsed.error.issues.map((i) => i.message).join("; "),
          },
        },
        { status: 400 },
      );
    }

    const { is_open_frame, ...rest } = parsed.data;
    const cabinets = await searchCabinets(env.env.DB, {
      ...rest,
      ...(is_open_frame !== undefined
        ? { is_open_frame: is_open_frame === "all" ? ("all" as const) : is_open_frame === "true" }
        : {}),
    });

    return NextResponse.json(
      {
        success: true,
        result: { cabinets },
        metadata: { requestId, total: cabinets.length },
      },
      {
        headers: {
          "Cache-Control": "public, max-age=300, s-maxage=300",
        },
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "cabinets_search_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return NextResponse.json(
      {
        success: false,
        error: { type: "internal_error", message: "An unexpected error occurred" },
      },
      { status: 500 },
    );
  }
}
