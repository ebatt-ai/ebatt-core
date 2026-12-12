import type { Metadata } from "next";
import ManufacturerProfileClient from "@/components/manufacturer/ManufacturerProfileClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Company Profile — Manufacturer Portal | eBatt.ai",
  description: "View and manage your manufacturer procurement profile.",
  robots: { index: false, follow: false },
};

export default function ManufacturerProfilePage(): React.ReactElement {
  return <ManufacturerProfileClient />;
}
