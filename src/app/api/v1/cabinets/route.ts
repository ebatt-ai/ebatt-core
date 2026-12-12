/**
 * GET /api/v1/cabinets — list cabinet catalog.
 * Public endpoint (no auth). Cacheable 1h.
 * EBATT-010 Sprint 5.
 */
import { NextRequest, NextResponse } from "next/server";
import { listCabinets } from "@/lib/cabinets/queries";
import { listCabinetsQuerySchema } from "@/lib/cabinets/schemas";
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
          error: {
            type: "internal_error",
            message: "Service temporarily unavailable",
          },
        },
        { status: 503 },
      );
    }

    const categoryParam = request.nextUrl.searchParams.get("category");
    const parsed = listCabinetsQuerySchema.safeParse({
      category: categoryParam ?? undefined,
      is_open_frame: request.nextUrl.searchParams.get("is_open_frame") ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: {
            type: "validation_error",
            message: parsed.error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; "),
          },
        },
        { status: 400 },
      );
    }

    const openFrame =
      parsed.data.is_open_frame === undefined
        ? false
        : parsed.data.is_open_frame === "all"
          ? ("all" as const)
          : parsed.data.is_open_frame === "true";
    const cabinets = await listCabinets(env.env.DB, parsed.data.category, openFrame);

    return NextResponse.json(
      {
        success: true,
        result: { cabinets },
        metadata: { requestId, total: cabinets.length },
      },
      {
        headers: {
          "Cache-Control": "public, max-age=3600, s-maxage=3600",
        },
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "cabinets_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return NextResponse.json(
      {
        success: false,
        error: {
          type: "internal_error",
          message: "An unexpected error occurred",
        },
      },
      { status: 500 },
    );
  }
}
