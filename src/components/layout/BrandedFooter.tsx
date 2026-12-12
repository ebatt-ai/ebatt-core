/**
 * BS_S2 (EBATT-895): the footer of a site whose `brandedHome` setting is on, and SiteFooter, the one
 * place that picks it over eBatt's Footer. Brand block and links come from the tenant row and its
 * settings (R5); the legal row keeps eBatt Limited, the Privacy Policy and the Terms of Service
 * reachable from every page (R6). Omitted: eBatt's contact addresses, "The project" column and the
 * AGPL sentence (PRD §6.2, §12 Q6). The name span must not use `text-xl font-bold text-gradient`,
 * which RA-PW reads as the legacy header wordmark.
 */
import type { ReactElement } from "react";
import Link from "next/link";
import Footer from "@/components/layout/Footer";
import { BRANDED_HOME_TOOLS } from "@/components/landing/branded-home-tools";
import type { SiteSettings } from "@/lib/tenant/site-settings";
import type { TenantBrand } from "@/lib/api/tenant";
import { siteSettingsOf } from "@/lib/tenant/site-settings";

const LINK_CLASS = "text-slate-400 hover:text-blue-400 text-sm transition-colors duration-200";
/** S-10's link target. */
const POWERED_BY_HREF = "https://ebatt.ai";

/** The root layout's footer: BrandedFooter on a brandedHome site, eBatt's Footer everywhere else. */
export function SiteFooter({ brand }: { brand: TenantBrand }): ReactElement {
  const settings = siteSettingsOf(brand);
  return settings.brandedHome ? <BrandedFooter brand={brand} settings={settings} /> : <Footer />;
}

export default function BrandedFooter(
  { brand, settings }: { brand: TenantBrand; settings: SiteSettings },
): ReactElement {
  const currentYear = new Date().getFullYear();
  const name = brand.productName ?? brand.displayName;
  return (
    <footer data-branded-footer="" className="bg-slate-900 border-t border-slate-700 mt-auto">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              {brand.logoUrl && <img src={brand.logoUrl} alt="" className="h-7 w-auto" />}
              <span className="text-lg font-semibold text-slate-100">{name}</span>
            </div>
            {brand.displayName !== name && <p className="text-slate-400 text-sm">{brand.displayName}</p>}
          </div>
          <nav aria-label="Site" className="flex flex-col space-y-2">
            <Link href="/" className={LINK_CLASS}>Home</Link>
            {settings.homeTools.map((slug) => (
              <Link key={slug} href={BRANDED_HOME_TOOLS[slug].href} data-footer-tool={slug} className={LINK_CLASS}>
                {BRANDED_HOME_TOOLS[slug].title}
              </Link>
            ))}
          </nav>
        </div>
        <div className="mt-8 pt-8 border-t border-slate-700 flex flex-col md:flex-row justify-between items-center gap-4 text-sm">
          <div className="text-slate-400 flex gap-4">
            <a href={POWERED_BY_HREF} className="hover:text-blue-400">Powered by eBatt</a>
            <span>© {currentYear} eBatt Limited</span>
          </div>
          <div className="flex space-x-6">
            <Link href="/privacy" className={LINK_CLASS}>Privacy Policy</Link>
            <Link href="/terms" className={LINK_CLASS}>Terms of Service</Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
