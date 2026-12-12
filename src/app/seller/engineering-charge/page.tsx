/**
 * The vendor's site-default page — server wrapper (EBATT-901; plan §C.3, §4.9).
 * force-dynamic avoids CDN caching of an auth-gated page. The cookie presence check is a UX
 * shortcut only — the defaults route enforces the vendor writer role (A3).
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import VendorChargeDefaultsForm from "@/components/engineering-charge/VendorChargeDefaultsForm";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Engineering charge default | eBatt.ai",
  robots: { index: false, follow: false },
};

export default async function EngineeringChargeDefaultsPage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  if (!cookieStore.get("ebatt_session")) {
    redirect("/auth/login?returnTo=%2Fseller%2Fengineering-charge");
  }
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <VendorChargeDefaultsForm />
    </main>
  );
}
