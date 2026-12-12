/**
 * GET /api/v1/taxonomy — list taxonomy terms by category.
 * Public endpoint (no auth). Cacheable 1h.
 * EBATT-006D Sprint 1.
 */
import { NextRequest, NextResponse } from "next/server";
import { BATTERY_TAXONOMY, TAXONOMY_CATEGORIES } from "@/lib/batteries/taxonomy";
import type { TaxonomyCategory } from "@/lib/batteries/taxonomy";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const category = request.nextUrl.searchParams.get("category");

  let terms = BATTERY_TAXONOMY;

  if (category) {
    if (!TAXONOMY_CATEGORIES.includes(category as TaxonomyCategory)) {
      return NextResponse.json(
        {
          success: false,
          error: {
            type: "validation_error",
            message: `Invalid category. Must be one of: ${TAXONOMY_CATEGORIES.join(", ")}`,
          },
        },
        { status: 400 },
      );
    }
    terms = BATTERY_TAXONOMY.filter((t) => t.category === category);
  }

  return NextResponse.json(
    {
      success: true,
      result: {
        terms: terms.map((t) => ({
          canonical: t.canonical,
          category: t.category,
          description: t.description,
          ieeeRef: t.ieeeRef,
          mapTo: t.mapTo,
          aliasCount: t.aliases.length,
        })),
        total: terms.length,
        categories: TAXONOMY_CATEGORIES,
      },
    },
    {
      headers: {
        "Cache-Control": "public, max-age=3600, s-maxage=3600",
      },
    },
  );
}
