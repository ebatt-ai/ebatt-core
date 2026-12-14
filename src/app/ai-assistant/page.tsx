/**
 * AI Assistant page — server component wrapper.
 * force-dynamic ensures no CDN caching (critical for auth-gated content).
 * EBATT-683: the heading and <title> come from the request's Site (assistantHeading).
 * EBATT-864: the page seeds the anonymous auth state server-side so the first HTML
 * carries the disclosure-bearing empty-chat shell (see readSeededAuthState).
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { readUiFlag } from "@/lib/flags/ui-flag";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { assistantHeading } from "@/lib/ai/persona";
import { getRequestTenantBrand } from "@/lib/tenant/brand";
import { pageMetadata } from "@/lib/seo/metadata";
import AiAssistantClient from "./AiAssistantClient";

export const dynamic = "force-dynamic";

const DESCRIPTION = "Ask battery engineering questions and get AI-powered answers with real data.";

/**
 * EBATT-864 regression fix: `useAuthCheck` starts at "loading" and only probes
 * `/api/auth/check` in a client effect, so a server render always painted the
 * `assistant-starting` skeleton and the served HTML lost the AI disclosure and
 * the empty-chat intro/Kicker that the EBATT-864 runtime probe asserts. A request
 * with no session cookie is certainly anonymous, so seed that state and let the
 * first render be the anonymous chat (+ notice). A request that carries a cookie
 * keeps "loading" — the signed-in flow stays gated until the client probe answers.
 * Cookie presence is a UX hint only; the hook's probe remains authoritative.
 */
async function readSeededAuthState(): Promise<"unauthenticated" | undefined> {
  try {
    const store = await cookies();
    return store.get(SESSION_CONFIG.COOKIE_NAME) ? undefined : "unauthenticated";
  } catch {
    return undefined;
  }
}

export async function generateMetadata(): Promise<Metadata> {
  const brand = await getRequestTenantBrand();
  return {
    ...(await pageMetadata({ path: "/ai-assistant" })),
    title: `${assistantHeading(brand)} | ${brand.displayName}`,
    description: DESCRIPTION,
  };
}

export default async function AiAssistantPage(): Promise<React.ReactElement> {
  const [ui, brand, initialAuthState] = await Promise.all([
    readUiFlag(),
    getRequestTenantBrand(),
    readSeededAuthState(),
  ]);
  return <AiAssistantClient ui={ui} heading={assistantHeading(brand)} initialAuthState={initialAuthState} />;
}
