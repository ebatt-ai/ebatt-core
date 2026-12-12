/** EBATT-915: the absent-layer accepted-quote document stub copied over `accepted-quote-pdf.ts`. */
import type { QuoteView } from "@/lib/quotes/quote-types";

export interface AcceptedQuotePDFProps {
  quote: QuoteView;
  acceptedAt: string | null;
}

export const ACCEPTED_QUOTE_COPY_NOTE =
  "The accepted-quote document is available in the commercial layer.";

/** Renders no document; the absent-layer accept never reaches a filing path. */
export default function AcceptedQuotePDF(_props: AcceptedQuotePDFProps): null {
  return null;
}
