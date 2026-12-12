/**
 * EBATT-566 (#1291): a development-only component gallery. Every `next build`
 * (production, the opennext preview) answers 404; `npm run dev` renders it.
 * force-dynamic makes the 404 a per-request answer, not a prerendered artefact.
 */
import { notFound } from "next/navigation";
import DevUiClient from "./DevUiClient";

export const dynamic = "force-dynamic";

export default function DevUiPage(): React.ReactElement {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <DevUiClient />;
}
