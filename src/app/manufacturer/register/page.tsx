import type { Metadata } from "next";
import ManufacturerRegisterClient from "@/components/manufacturer/ManufacturerRegisterClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Register as Manufacturer | eBatt.ai",
  description:
    "Apply to join the eBatt.ai manufacturer network to receive battery RFQ requests from engineering buyers.",
  robots: { index: false, follow: false },
};

export default function ManufacturerRegisterPage(): React.ReactElement {
  return <ManufacturerRegisterClient />;
}
