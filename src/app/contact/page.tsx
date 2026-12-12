import type { Metadata } from "next";
import { ContactPageClient } from "@/components/contact/ContactPageClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Contact eBatt.ai — Battery Engineering Support",
  description:
    "Get in touch with the eBatt.ai team for battery engineering support, white-label inquiries, or enterprise solutions.",
  alternates: {
    canonical: "https://ebatt.ai/contact",
  },
  openGraph: {
    title: "Contact eBatt.ai — Battery Engineering Support",
    description:
      "Get in touch with the eBatt.ai team for battery engineering support, white-label inquiries, or enterprise solutions.",
    url: "https://ebatt.ai/contact",
    siteName: "eBatt.ai",
    type: "website",
  },
};

export default function ContactPage() {
  return <ContactPageClient />;
}
