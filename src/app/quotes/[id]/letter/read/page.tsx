import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { D1Database } from "@/lib/cloudflare-types";
import { getSession } from "@/lib/auth/session";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { loadActorContext } from "@/lib/orgs/actor-context";
import { getQuoteViewForActor } from "@/lib/quotes/quote-view";
import { getLetterByQuote } from "@/lib/quotes/letter-store";
import { orgScope } from "@/lib/data/project-scope";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Letter of Intent | eBatt.ai",
  robots: { index: false, follow: false },
};

interface Props {
  params: Promise<{ id: string }>;
}
interface OwnedRow {
  owned: number;
}

/**
 * EBATT-878 Sprint 1 — the buyer's read-only view of a stored Letter of Intent.
 *
 * The stored letter, not the owner switch, is the discriminator (operator amendment 1): a quote
 * accepted through a letter keeps its body readable after the switch is turned off. The page
 * authenticates, checks ownership, and answers 404 only when the quote has no letter. A `q_`
 * quote admits its buyer (`viewer === "buyer"`); a legacy RFQ mirrors the status route's creator
 * predicate. No caller outside the owning organisation receives the body.
 */
export default async function LetterReadPage({ params }: Props): Promise<React.ReactElement> {
  const { id } = await params;

  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_CONFIG.COOKIE_NAME);
  const login = `/auth/login?returnTo=%2Fquotes%2F${encodeURIComponent(id)}%2Fletter%2Fread`;
  if (!sessionCookie?.value) redirect(login);

  const cfCtx = (globalThis as Record<symbol, Record<string, unknown>>)[
    Symbol.for("__cloudflare-context__")
  ];
  const db = (cfCtx?.env as { DB?: D1Database } | undefined)?.DB;
  if (!db) throw new Error("DB binding missing — server context is not CloudFlare Workers");

  const session = await getSession(sessionCookie.value, { DB: db });
  if (session === null) redirect(login);

  const actor = await loadActorContext(db, session.user.id, session.tenantId, session.session.id);
  if (id.startsWith("q_")) {
    const view = await getQuoteViewForActor(db, id, actor);
    if (view === null || view.viewer !== "buyer") notFound();
  } else {
    const scope = orgScope("qr", session.user.id);
    const owned = await db
      .prepare(`SELECT 1 AS owned FROM quote_requests qr WHERE ${scope.orgSql} AND qr.id = ? LIMIT 1`)
      .bind(...scope.orgParams, id)
      .first<OwnedRow>();
    if (owned === null) notFound();
  }

  const letter = await getLetterByQuote(db, id);
  if (letter === null) notFound();

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-4 flex items-center justify-between gap-3">
        <h1 className="text-xl font-medium text-white">Letter of Intent</h1>
        <Link className="text-sm text-sky-400 hover:text-sky-300" href={`/quotes/${id}`}>
          Back to quote
        </Link>
      </div>
      <p className="mb-4 text-sm text-slate-400">
        Authorised {letter.authorisedAt.slice(0, 10)} · {letter.templateVersion}
      </p>
      <pre
        data-testid="letter-body"
        className="whitespace-pre-wrap rounded-lg border border-slate-700 bg-slate-900/50 p-4 text-sm text-slate-200"
      >
        {letter.bodyText}
      </pre>
    </main>
  );
}
