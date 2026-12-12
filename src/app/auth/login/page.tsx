import type { Metadata } from "next";
import LoginClient from "./LoginClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Log In | eBatt.ai",
  description: "Log in to your eBatt.ai account to access battery engineering tools.",
  robots: {
    index: false,
    follow: false,
  },
};

export default function LoginPage() {
  return <LoginClient />;
}
