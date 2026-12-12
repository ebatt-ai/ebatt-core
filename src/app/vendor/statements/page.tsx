import type { Metadata } from "next";
import { notFound } from "next/navigation";
import VendorStatementsClient from "@/components/statements/VendorStatementsClient";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your statements — eBatt.ai",
  robots: { index: false, follow: false },
};

/** The standalone statement page. Dark (404) while VENDOR_STATEMENTS_ENABLED is not "true". */
export default function VendorStatementsPage(): React.ReactElement {
  if (!isVendorStatementsEnabled()) notFound();
  return <VendorStatementsClient />;
}
