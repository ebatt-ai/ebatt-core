/**
 * EBATT-597 (ADR-035 decision 2): development-only golden-scene render page for the advisory
 * capture leg (tests/snapshots). Every `next build` (production, the opennext preview) answers
 * 404 (RA-597b); `npm run dev` renders it. The EBATT-566 /dev/ui precedent, verbatim.
 */
import { notFound } from "next/navigation";
import GoldenSceneClient from "./GoldenSceneClient";

export const dynamic = "force-dynamic";

export default function GoldenScenePage(): React.ReactElement {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }
  return <GoldenSceneClient />;
}
