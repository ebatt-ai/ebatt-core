import type { Metadata } from "next";
import { ContactPageClient } from "@/components/contact/ContactPageClient";
import { pageMetadata } from "@/lib/seo/metadata";

export const dynamic = "force-dynamic";

const PAGE_METADATA: Metadata = {
  title: "Contact eBatt.ai — Battery Engineering Support",
  description:
    "Get in touch with the eBatt.ai team for battery engineering support, white-label inquiries, or enterprise solutions.",
  openGraph: {
    title: "Contact eBatt.ai — Battery Engineering Support",
    description:
      "Get in touch with the eBatt.ai team for battery engineering support, white-label inquiries, or enterprise solutions.",
    url: "https://ebatt.ai/contact",
    siteName: "eBatt.ai",
    type: "website",
  },
};

export async function generateMetadata(): Promise<Metadata> {
  return { ...PAGE_METADATA, ...(await pageMetadata({ path: "/contact" })) };
}

export default function ContactPage() {
  return <ContactPageClient />;
}
