import type { Metadata } from "next";
import SignupClient from "./SignupClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Create Account | eBatt.ai",
  description: "Create a free eBatt.ai account to access battery engineering tools.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function SignupPage() {
  return <SignupClient />;
}
