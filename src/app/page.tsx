import type { ReactElement } from "react";
import { readUiFlag } from "@/lib/flags/ui-flag";
import { getRequestTenantBrand } from "@/lib/tenant/brand";
import { siteSettingsOf } from "@/lib/tenant/site-settings";
import BrandedHomePage from "@/components/landing/BrandedHomePage";
import LegacyHomePage from "./LegacyHomePage";
import CosmicHomePage from "./CosmicHomePage";

// BS_S2 (EBATT-895): a site with `brandedHome` gets its own home page for either ui value; every
// other site keeps the Cosmic/Legacy switch unchanged. The brand is request-cached (the layout reads it too).
export default async function Home(): Promise<ReactElement> {
  const brand = await getRequestTenantBrand();
  const settings = siteSettingsOf(brand);
  if (settings.brandedHome) return <BrandedHomePage brand={brand} settings={settings} />;
  const ui = await readUiFlag();
  return ui === "cosmic" ? <CosmicHomePage /> : <LegacyHomePage />;
}
