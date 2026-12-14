import type { ReactElement } from "react";
import type { Metadata } from "next";
import { readUiFlag } from "@/lib/flags/ui-flag";
import { pageMetadata } from "@/lib/seo/metadata";
import { getRequestTenantBrand } from "@/lib/tenant/brand";
import { siteSettingsOf } from "@/lib/tenant/site-settings";
import BrandedHomePage from "@/components/landing/BrandedHomePage";
import LegacyHomePage from "./LegacyHomePage";
import CosmicHomePage from "./CosmicHomePage";

// The home page's own `alternates` replaces the root's per field; no robots field is returned, so
// the layout's index/follow rule is inherited unchanged.
export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ path: "/" });
}

// BS_S2 (EBATT-895): a site with `brandedHome` gets its own home page for either ui value; every
// other site keeps the Cosmic/Legacy switch unchanged. The brand is request-cached (the layout reads it too).
export default async function Home(): Promise<ReactElement> {
  const brand = await getRequestTenantBrand();
  const settings = siteSettingsOf(brand);
  if (settings.brandedHome) return <BrandedHomePage brand={brand} settings={settings} />;
  const ui = await readUiFlag();
  return ui === "cosmic" ? <CosmicHomePage /> : <LegacyHomePage />;
}
