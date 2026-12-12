import type { Metadata } from "next";
import { notFound } from "next/navigation";
import LetterOfIntentClient from "@/components/quotes/LetterOfIntentClient";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Letter of Intent | eBatt.ai",
  robots: { index: false, follow: false },
};

interface Props {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * EBATT-870 Sprint 5 — the buyer's read-and-authorise screen.
 *
 * The page is a GET and performs no auth or data read; both API endpoints it calls enforce
 * ownership. With the owner switch off it answers 404, before reading the route params.
 * `responseId` travels in this page's query (legacy RFQs only); the API calls are POST with a
 * JSON body (SPEC amendment 2).
 */
export default async function LetterPage({
  params,
  searchParams,
}: Props): Promise<React.ReactElement> {
  if (!isLetterOfIntentEnabled()) notFound();
  const { id } = await params;
  const raw = (await searchParams).responseId;
  const responseId = Array.isArray(raw) ? raw[0] ?? null : raw ?? null;
  return <LetterOfIntentClient quoteId={id} responseId={responseId} />;
}
