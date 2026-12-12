import type { Metadata } from "next";
import VerifyClient from "./VerifyClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Verify Email | eBatt.ai",
  description: "Verify your email address to complete eBatt.ai account setup.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function VerifyEmailPage() {
  return <VerifyClient />;
}
