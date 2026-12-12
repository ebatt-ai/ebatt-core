/**
 * POST /api/v1/taxonomy/normalize — normalize a battery term.
 * Public endpoint (no auth). No cache (dynamic input).
 * EBATT-006D Sprint 1.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { normalizeTerm, suggestTerms } from "@/lib/batteries/normalizer";

const normalizeSchema = z.object({
  term: z.string().min(1, "Term is required").max(200, "Term too long"),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      {
        success: false,
        error: { type: "validation_error", message: "Invalid JSON body" },
      },
      { status: 400 },
    );
  }

  const parsed = normalizeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: {
          type: "validation_error",
          message: parsed.error.issues.map((i) => i.message).join(", "),
        },
      },
      { status: 400 },
    );
  }

  const result = normalizeTerm(parsed.data.term);
  const suggestions = !result.matched ? suggestTerms(parsed.data.term, 5) : [];

  return NextResponse.json(
    {
      success: true,
      result: {
        ...result,
        suggestions: suggestions.map((s) => ({
          canonical: s.canonical,
          category: s.category,
          description: s.description,
          mapTo: s.mapTo,
        })),
      },
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    },
  );
}
