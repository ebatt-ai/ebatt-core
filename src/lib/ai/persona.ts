/**
 * Site persona for the AI assistant (MT-P1B-S5, EBATT-683; ADR-051 rule 3). The base prompt has
 * one eBatt identity sentence (system-prompts.ts:19); a branded tenant replaces only that sentence,
 * so the static system block stays one constant per tenant and keeps its EBATT-477 cache breakpoint.
 */
import "server-only";
import type { TenantBrandFields, TenantConfig } from "@/lib/api/tenant";
import { tenantBrandFields, tenantSiteSettings } from "@/lib/api/tenant";
import { CREDIT_COSTS } from "@/lib/credits/types";
import { BATTERY_ASSISTANT_PROMPT } from "./system-prompts";

/** The first sentence of BATTERY_ASSISTANT_PROMPT; persona.test.ts pins that the prompt starts with it. */
export const EBATT_PERSONA_SENTENCE = "You are eBatt.ai's battery engineering assistant.";

/** The /ai-assistant heading for tenants without a product name (today's text). */
export const DEFAULT_ASSISTANT_HEADING = "AI Battery Assistant";

/**
 * A tenant name that may enter the cached system block (683-amend A3): no control characters or
 * newlines, no backtick or `$`, 1–80 chars.
 */
const SAFE_PERSONA_NAME = /^[^\u0000-\u001f\u007f`$]{1,80}$/;

/** Page heading: "<productName> Assistant" for a branded tenant, else the eBatt heading. */
export function assistantHeading(brand: Pick<TenantBrandFields, "productName">): string {
  return brand.productName ? `${brand.productName} Assistant` : DEFAULT_ASSISTANT_HEADING;
}

/** The persona sentence for a branded tenant; the brandedDescription containment rule decides the suffix. */
export function personaSentence(productName: string, displayName: string): string {
  const from = productName.toLowerCase().includes(displayName.toLowerCase()) ? "" : ` from ${displayName}`;
  return `You are the ${productName} assistant${from}.`;
}

/** The S-15/S-16 site rules appended to the static block; empty on the default and setting-off sites. */
function siteRuleSentences(tenant: TenantConfig): string[] {
  const settings = tenantSiteSettings(tenant);
  const sentences: string[] = [];
  if (settings.creditsWaived) {
    sentences.push(
      `On this site, submission reports, the draft upgrade, the document set and the project package cost no credits. An expert request costs ${CREDIT_COSTS.expert_request} credits.`,
    );
  }
  if (settings.siteVendorOnly) {
    sentences.push(
      `On this site, a quote request goes only to ${tenant.displayName}. Do not name or recommend other manufacturers or suppliers.`,
    );
  }
  return sentences;
}

/**
 * The static system block for this tenant: BATTERY_ASSISTANT_PROMPT itself for an unbranded tenant
 * or a rejected name. Pure, no D1. Built by slicing, never String.replace: a replacement string
 * interprets `$&`, `$'` and `` $` `` (A3).
 */
export function assistantBasePrompt(tenant: TenantConfig): string {
  const { productName } = tenantBrandFields(tenant);
  if (!productName) return BATTERY_ASSISTANT_PROMPT;
  if (!SAFE_PERSONA_NAME.test(productName) || !SAFE_PERSONA_NAME.test(tenant.displayName)) {
    console.error(JSON.stringify({ event: "persona_name_rejected", tenantId: tenant.id }));
    return BATTERY_ASSISTANT_PROMPT;
  }
  const base =
    personaSentence(productName, tenant.displayName) +
    BATTERY_ASSISTANT_PROMPT.slice(EBATT_PERSONA_SENTENCE.length);
  const rules = siteRuleSentences(tenant);
  return rules.length === 0 ? base : `${base}\n\n${rules.join(" ")}`;
}
