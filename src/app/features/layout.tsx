import type { Metadata } from "next";
import type { ReactElement, ReactNode } from "react";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { DEFAULT_TENANT_ID, resolveTenantFromHost, type TenantConfig } from "@/lib/api/tenant";
import { MarketingPage } from "@/components/marketing/MarketingPage";
import { ISSUE_LOG_TAB_ENABLED } from "@/lib/marketing/features";
import { FeaturesTabs } from "./FeaturesTabs";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Features",
  description: "What eBatt does today, what is built but switched off, and what is not built.",
};

const TITLE = "What it does, and what it does not";
const LEDE = "Every feature, its limit, and its state. Nothing here is a promise.";

/** The request's tenant. Both the layout and the page gate on it, so neither streams copy. */
export async function resolveFeaturesTenant(): Promise<TenantConfig> {
  const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
  const db = env?.DB;
  if (!db) throw new Error("DB binding missing — server context is not CloudFlare Workers");
  return resolveTenantFromHost((await headers()).get("host"), { DB: db, AI_CACHE: env?.AI_CACHE });
}

export default async function FeaturesLayout({ children }: { children: ReactNode }): Promise<ReactElement> {
  const tenant = await resolveFeaturesTenant();
  if (tenant.id !== DEFAULT_TENANT_ID) notFound();

  return (
    <MarketingPage title={TITLE} lede={LEDE}>
      <FeaturesTabs issueLog={ISSUE_LOG_TAB_ENABLED} />
      {children}
    </MarketingPage>
  );
}
