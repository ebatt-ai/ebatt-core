import type { Metadata } from "next";
import { notFound } from "next/navigation";
import VendorLetterClient from "@/components/quotes/VendorLetterClient";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Letter of Intent | eBatt.ai",
  robots: { index: false, follow: false },
};

interface Props {
  params: Promise<{ id: string }>;
}

/**
 * EBATT-874 Sprint 5 — the supplier's clause-7 screen.
 *
 * A GET that performs no auth or data read: the client calls the vendor endpoints, which enforce
 * the winner check. With the owner switch off it answers 404 before reading the route params, so a
 * disabled feature never serves the page (or a hint that a letter exists).
 */
export default async function VendorLetterPage({ params }: Props): Promise<React.ReactElement> {
  if (!isLetterOfIntentEnabled()) notFound();
  const { id } = await params;
  return <VendorLetterClient quoteId={id} />;
}
