/**
 * BS_S2 (EBATT-895): the copy of each tool card on a branded home page and of each tool link in
 * the branded footer, keyed by the `homeTools` slug. Strings S-2 to S-9a of the programme PRD §9:
 * none names a tenant (R5) or claims speed (R4).
 */
import type { HomeToolSlug } from "@/lib/tenant/site-settings";

export interface BrandedHomeTool {
  /** Card title and footer link label (S-4, S-6, S-8; the labels Footer.tsx already ships). */
  title: string;
  /** One sentence on what the tool does (S-5, S-7, S-9). */
  text: string;
  href: `/tools/${HomeToolSlug}`;
}

export const BRANDED_HOME_TOOLS: Readonly<Record<HomeToolSlug, BrandedHomeTool>> = {
  "dc-system-configurator": {
    title: "DC System Configurator",
    text: "Pick a standard DC power system for your load and battery autonomy.",
    href: "/tools/dc-system-configurator",
  },
  "ieee-485-battery-sizing": {
    title: "IEEE 485 Battery Sizing",
    text: "Size a stationary battery to IEEE 485 from a duty cycle.",
    href: "/tools/ieee-485-battery-sizing",
  },
  "hydrogen-venting-calculator": {
    title: "Hydrogen Venting",
    text: "Calculate battery-room ventilation to EN 50272-2.",
    href: "/tools/hydrogen-venting-calculator",
  },
};

/** S-2: the lede when the site has no tagline of its own. */
export const BRANDED_HOME_DEFAULT_LEDE = "Engineering calculators for standby battery and DC power systems.";

/** S-9a: the card's link text. */
export const BRANDED_HOME_CARD_ACTION = "Open";

/** S-3: rendered only when `siteVendorOnly` is set, which BS_S3 enforces (R7). */
export function siteVendorSentence(displayName: string): string {
  return `A quote request made on this site goes to ${displayName}.`;
}
