import type { Metadata } from "next";
import ManufacturerRfqDetailClient from "@/components/manufacturer/ManufacturerRfqDetailClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RFQ Detail — Manufacturer Portal | eBatt.ai",
  description: "View battery RFQ technical requirements and specifications.",
  robots: { index: false, follow: false },
};

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function ManufacturerRfqDetailPage({
  params,
}: PageProps): Promise<React.ReactElement> {
  const { id } = await params;
  return <ManufacturerRfqDetailClient rfqId={id} />;
}
