import { PUBLIC_REPOSITORY_URL } from "@/lib/marketing/public-repository";
import type { Metadata } from "next";
import type { ReactElement, ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingSection } from "@/components/marketing/MarketingPage";
import { MarketingProse, MarketingTable } from "@/components/marketing/MarketingProse";
import { DEFAULT_TENANT_ID } from "@/lib/api/tenant";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import type { D1Database } from "@/lib/cloudflare-types";
import { resolveFeedbackRepository } from "@/lib/feedback/github-client";
import {
  listPublicLog,
  parseLogQuery,
  type LogKindFilter,
  type LogQuery,
  type PublicLogRow,
} from "@/lib/public-issues/log";
import { PUBLIC_ISSUE_STATES, type PublicIssueState } from "@/lib/public-issues/types";
import { ReportLink } from "./ReportLink";
import { resolveFeaturesTenant } from "../layout";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Issue log",
  description: "Every fault and request eBatt tracks, with its state.",
  robots: { index: false, follow: false },
};

const COLUMNS = ["Ref", "Title", "Type", "Area", "State", "Opened", "Closed"] as const;
const TYPE_LABELS = { fault: "Fault", request: "Request", task: "Task" } as const;
const STATUS_LINKS = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
  { value: "all", label: "All" },
] as const;
const KIND_LINKS: ReadonlyArray<{ value: LogKindFilter; label: string }> = [
  { value: "fault", label: "Faults" },
  { value: "request", label: "Requests" },
  { value: "task", label: "Tasks" },
];
const DATE_FORMAT = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const TIME_FORMAT = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const LINK = "text-[color:var(--accent-light)] underline underline-offset-2";
const ACTIVE = "border-b-2 border-[color:var(--accent)] font-semibold text-foreground";
const TAG = "inline-flex items-center whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold text-foreground";
const STATE_STYLE: Record<PublicIssueState, { border: string; fill: string | null }> = {
  "Not yet reviewed": { border: "border-dashed border-idle", fill: null },
  Logged: { border: "border-solid border-idle", fill: "color-mix(in srgb, var(--idle) 15%, transparent)" },
  "Needs more detail": { border: "border-dotted border-idle", fill: null },
  Accepted: { border: "border-solid border-rim", fill: null },
  "In progress": { border: "border-dotted border-warm", fill: "color-mix(in srgb, var(--warm) 12%, transparent)" },
  "Fixed, being checked": { border: "border-solid border-rim", fill: "color-mix(in srgb, var(--rim) 12%, transparent)" },
  Done: { border: "border-solid border-ok", fill: "color-mix(in srgb, var(--ok) 18%, transparent)" },
  Declined: { border: "border-solid border-fault", fill: null },
  Duplicate: { border: "border-double border-idle", fill: null },
};
const STATE_LEGEND: Record<PublicIssueState, string> = {
  "Not yet reviewed": "Sent from the site. Nobody has checked it.",
  Logged: "Filed by us. Not yet scheduled.",
  "Needs more detail": "We could not reproduce it or understand it yet.",
  Accepted: "We agree. Not started.",
  "In progress": "Work has started.",
  "Fixed, being checked": "The fix is live. We are confirming it.",
  Done: "Closed.",
  Declined: "We will not do this.",
  Duplicate: "Tracked under another entry.",
};

/** A3: every filter link resets the page, so a filter click never keeps `?page=3`. */
function hrefFor(query: LogQuery, patch: Partial<LogQuery>): string {
  const next = { ...query, ...patch };
  const params = new URLSearchParams();
  if (next.status !== "open") params.set("status", next.status);
  if (next.kind !== "all") params.set("kind", next.kind);
  if (next.page > 1) params.set("page", String(next.page));
  const search = params.toString();
  return search === "" ? "/features/issues" : `/features/issues?${search}`;
}

function day(iso: string | null): string {
  return iso === null ? "" : iso.slice(0, 10);
}

function countLine(open: number, closed: number, syncedAt: string | null): string {
  const counts = `${open} open \u00b7 ${closed} closed`;
  const time = syncedAt === null ? null : Date.parse(syncedAt);
  if (time === null || Number.isNaN(time)) return counts;
  return `${counts} \u00b7 synced ${DATE_FORMAT.format(time)}, ${TIME_FORMAT.format(time)} UTC`;
}

function noticeText(iso: string | null): string | null {
  if (iso === null) return null;
  const time = Date.parse(iso);
  return Number.isNaN(time) ? null : DATE_FORMAT.format(time);
}

/** DESIGN §5: pre-notice, reviewed in-app/operator detail, not-yet-reviewed silence, or withheld. */
function disclosure(row: PublicLogRow): { detail: string | null; note: string | null } {
  if (row.pre_notice === 1) {
    return { detail: null, note: "Sent before we published reports. Title and state only." };
  }
  const inAppReviewed = row.origin === "in-app" && row.state !== "Not yet reviewed";
  if (row.detail_public !== null && (row.detail_shown === 1 || inAppReviewed)) {
    return { detail: row.detail_public, note: null };
  }
  if (row.origin === "in-app" && row.state === "Not yet reviewed") return { detail: null, note: null };
  return { detail: null, note: "Detail not published." };
}

function titleCell(row: PublicLogRow): ReactNode {
  const { detail, note } = disclosure(row);
  const quiet = row.state === "Not yet reviewed"
    ? "text-[color:var(--foreground-muted)]"
    : "font-semibold text-foreground";
  return (
    <span>
      <span className={quiet}>{row.title_public}</span>
      {row.origin === "in-app" ? (
        <span className="ml-2 border border-[color:var(--rim-soft)] px-1 text-xs">Sent from the site</span>
      ) : null}
      {detail !== null ? <p className="m-0 mt-1">{detail}</p> : null}
      {note !== null ? <p className="m-0 mt-1 italic">{note}</p> : null}
    </span>
  );
}

/** A7: an unknown stored state degrades to a plain tag showing the raw value. */
function stateTag(state: PublicIssueState): ReactNode {
  const style = STATE_STYLE[state] as { border: string; fill: string | null } | undefined;
  if (style === undefined) return <span data-state={state}>{state}</span>;
  return (
    <span
      data-state={state}
      className={`${TAG} ${style.border}`}
      style={style.fill === null ? undefined : { backgroundColor: style.fill }}
    >
      {state}
    </span>
  );
}

function rowCells(row: PublicLogRow): ReactNode[] {
  return [
    <span key="ref" id={row.ref} className="font-mono text-foreground">
      {row.ref}
    </span>,
    titleCell(row),
    TYPE_LABELS[row.kind] ?? row.kind,
    row.area ?? "",
    stateTag(row.state),
    <span key="opened" className="font-mono text-xs">{day(row.opened_at)}</span>,
    <span key="closed" className="font-mono text-xs">{day(row.closed_at)}</span>,
  ];
}

const FEEDBACK_SOURCE_SQL =
  "SELECT 1 AS present FROM public_issue_sources WHERE owner = ? AND repo = ? LIMIT 1";

/** A3: paragraph 3 is true only while the repository the feedback client writes to has a source row. */
async function hasFeedbackSource(db: D1Database): Promise<boolean> {
  const { owner, repo } = resolveFeedbackRepository();
  const row = await db.prepare(FEEDBACK_SOURCE_SQL).bind(owner, repo).first<{ present: number }>();
  return row !== null;
}

/** A2: paragraph 2 is whole or absent; paragraph 3 is F08's and renders only while the feedback source row exists (A3). */
function Framing({
  notice,
  publishesOnSubmit,
}: {
  notice: string | null;
  publishesOnSubmit: boolean;
}): ReactElement {
  return (
    <MarketingProse>
      <p>
        Every fault and request we track is listed here: the ones we filed ourselves, the ones our
        build pipeline filed, and the ones users sent from inside the site. A list that showed only
        the fixed ones would be an advertisement.
      </p>
      {notice === null ? null : (
        <p>
          Three things are left off, each for a stated reason. A security fault is not listed until
          its fix is live, because an open one tells an attacker where to look. No entry names a
          person, a customer or a supplier; where a title did, the name is gone and the gap is
          marked &apos;[removed]&apos;. And a report sent from the site before {notice} shows its
          title and state only, because whoever sent it was not told it would be published.
        </p>
      )}
      {publishesOnSubmit ? (
        <p>
          A report sent from the site appears here at once, marked &apos;Not yet reviewed&apos;. Nobody has
          checked it. It may be wrong.
        </p>
      ) : null}
    </MarketingProse>
  );
}

function Filters({ query }: { query: LogQuery }): ReactElement {
  return (
    <div className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
      <span className="flex gap-3">
        {STATUS_LINKS.map(({ value, label }) => (
          <Link
            key={value}
            href={hrefFor(query, { status: value, page: 1 })}
            aria-current={query.status === value ? "page" : undefined}
            className={query.status === value ? ACTIVE : LINK}
          >
            {label}
          </Link>
        ))}
      </span>
      <span aria-hidden="true" className="text-[color:var(--foreground-muted)]">|</span>
      <span className="flex gap-3">
        {KIND_LINKS.map(({ value, label }) => {
          const active = query.kind === value;
          return (
            <Link
              key={value}
              href={hrefFor(query, { kind: active ? "all" : value, page: 1 })}
              aria-current={active ? "page" : undefined}
              className={active ? ACTIVE : LINK}
            >
              {label}
            </Link>
          );
        })}
      </span>
    </div>
  );
}

/** Outside the empty branch, so a page past the last row still offers "Newer". */
function Pager({ query, hasOlder }: { query: LogQuery; hasOlder: boolean }): ReactElement | null {
  const newer = query.page > 1 ? (
    <Link href={hrefFor(query, { page: query.page - 1 })} className={LINK}>Newer</Link>
  ) : null;
  const older = hasOlder ? (
    <Link href={hrefFor(query, { page: query.page + 1 })} className={LINK}>Older</Link>
  ) : null;
  if (newer === null && older === null) return null;
  return (
    <nav aria-label="Issue log pages" className="mb-6 flex gap-6 text-sm">
      {newer}
      {older}
    </nav>
  );
}

/** A4: the legend is extracted so IssueLogPage stays within the 50-line function cap. */
function Legend(): ReactElement {
  return (
    <details className="mt-8">
      <summary className="cursor-pointer text-foreground">What the states mean</summary>
      <dl className="mt-3 grid gap-x-6 gap-y-2 sm:grid-cols-2">
        {PUBLIC_ISSUE_STATES.map((state) => (
          <div key={state} className="flex items-baseline gap-2">
            <dt className="m-0">{stateTag(state)}</dt>
            <dd className="m-0 text-sm text-[color:var(--foreground-muted)]">{STATE_LEGEND[state]}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}

export default async function IssueLogPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<ReactElement> {
  const tenant = await resolveFeaturesTenant();
  if (tenant.id !== DEFAULT_TENANT_ID) notFound();
  const env = getCloudflareEnv<{ DB?: D1Database }>();
  if (!env?.DB) throw new Error("DB binding missing \u2014 server context is not CloudFlare Workers");
  const query = parseLogQuery(await props.searchParams);
  const page = await listPublicLog(env.DB, query);
  const publishesOnSubmit = await hasFeedbackSource(env.DB);
  const notice = noticeText(page.noticeLiveAt);
  return (
    <MarketingSection id="issue-log" heading="Issue log">
      <Framing notice={notice} publishesOnSubmit={publishesOnSubmit} />
      <p className="mb-6 font-mono text-sm text-foreground">
        {countLine(page.openCount, page.closedCount, page.lastSyncedAt)}
      </p>
      <Filters query={query} />
      {page.rows.length === 0 ? (
        <p className="text-[color:var(--foreground-muted)]">Nothing matches.</p>
      ) : (
        <MarketingTable
          caption="Issue log"
          columns={COLUMNS}
          rows={page.rows.map(rowCells)}
          stackBelow720
        />
      )}
      <Pager query={query} hasOlder={page.hasOlder} />
      <p className="text-sm text-[color:var(--foreground-muted)]">
        A security fault goes to security@ebatt.ai, not this list.
      </p>
      <p className="text-sm text-[color:var(--foreground-muted)]">
        <a href={PUBLIC_REPOSITORY_URL} className={LINK}>Code issues live on the public repository.</a>
      </p>
      <p className="mb-8">
        <ReportLink label="Report a fault or ask for a feature" className={LINK} />
      </p>
      <Legend />
    </MarketingSection>
  );
}
