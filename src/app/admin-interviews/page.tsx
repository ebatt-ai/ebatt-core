/**
 * The interview operator console (EBATT-728, PRD §7.9, §8 IC_S11). Server component.
 *
 * Order (D1): the Host's tenant first. Any tenant other than the home site gets notFound() before
 * a cookie is read, because the session lookup below is tenant-filtered and would otherwise send a
 * tenant host to login (the src/app/interview/page.tsx order). Then no session → login with
 * returnTo. Then the operator guard at the admin floor (D2), as admin-atlas-7 gates: a caller who
 * is not operator staff gets notFound(). noindex, force-dynamic (auth-gated content).
 *
 * From Sprint 2 the page computes canWriteGate (a second literal super_admin guard, D2) and passes
 * the server's AI release flag (A2) to the client.
 * From Sprint 7 it passes the viewer's user id (A10), so the gate record can say whether the viewer
 * or another operator confirmed it.
 */
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { getSession } from "@/lib/auth/session";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { requirePlatformRole } from "@/lib/api/authorization";
import { loadActorContext } from "@/lib/orgs/actor-context";
import { DEFAULT_TENANT_ID, resolveTenantFromHost } from "@/lib/api/tenant";
import { INTERVIEW_AI_MODE_RELEASED } from "@/lib/interviews/ai/chat-access";
import ConsoleClient from "@/components/admin-interviews/ConsoleClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Interview Console | eBatt.ai",
  robots: { index: false, follow: false },
};

const LOGIN_REDIRECT = "/auth/login?returnTo=%2Fadmin-interviews";

export default async function InterviewConsolePage(): Promise<React.ReactElement> {
  const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
  const db = env?.DB;
  if (!db) {
    throw new Error("DB binding missing — server context is not CloudFlare Workers");
  }
  const tenant = await resolveTenantFromHost((await headers()).get("host"), {
    DB: db,
    AI_CACHE: env?.AI_CACHE,
  });
  if (tenant.id !== DEFAULT_TENANT_ID) notFound();

  const sessionCookie = (await cookies()).get(SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) redirect(LOGIN_REDIRECT);
  const authResult = await getSession(sessionCookie.value, { DB: db }, tenant.id);
  if (!authResult) redirect(LOGIN_REDIRECT);

  const platformContext = {
    role: authResult.user.role,
    actor: await loadActorContext(db, authResult.user.id, tenant.id),
  };
  if (!requirePlatformRole(platformContext, "admin").authorized) notFound();
  const canWriteGate = requirePlatformRole(platformContext, "super_admin").authorized;

  return (
    <main className="interview-surface mx-auto max-w-6xl px-4 py-8">
      <h1 className="text-2xl font-semibold">Interview console</h1>
      <ConsoleClient
        canWriteGate={canWriteGate}
        aiModeReleased={INTERVIEW_AI_MODE_RELEASED}
        viewerUserId={authResult.user.id}
      />
    </main>
  );
}
