import type { Metadata } from "next";
import { Suspense } from "react";
import ManufacturerPortalClient from "@/components/manufacturer/ManufacturerPortalClient";
import NeedsSurveyCard from "@/components/interview/NeedsSurveyCard";
import { isVendorStatementsEnabled } from "@/lib/statements/switch";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Manufacturer Portal — RFQ Dashboard | eBatt.ai",
  description:
    "View and manage battery RFQ requests sent to your company.",
  robots: { index: false, follow: false },
};

export default function ManufacturerPortalPage(): React.ReactElement {
  const statementsEnabled = isVendorStatementsEnabled();
  return (
    <>
      <Suspense fallback={null}>
        <NeedsSurveyCard audience="vendor" />
      </Suspense>
      <ManufacturerPortalClient statementsEnabled={statementsEnabled} />
    </>
  );
}
