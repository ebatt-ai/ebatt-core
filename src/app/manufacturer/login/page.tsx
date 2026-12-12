import type { Metadata } from "next";
import ManufacturerLoginClient from "@/components/manufacturer/ManufacturerLoginClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Manufacturer Login | eBatt.ai",
  description:
    "Log in to your eBatt.ai manufacturer portal to view and respond to battery RFQ requests.",
  robots: { index: false, follow: false },
};

export default function ManufacturerLoginPage(): React.ReactElement {
  return <ManufacturerLoginClient />;
}
