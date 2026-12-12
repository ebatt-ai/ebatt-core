/**
 * Engineering-charge email notices (EBATT-906; plan §9 E-1…E-6, §13 NR_S5). Best-effort: a state
 * write schedules one notice after its batch; the notice only writes
 * engineering_charge_events.notice_status and never changes the charge. No waiver field and no
 * email address enters a body (R11); eBatt processes no payment (OD-5).
 */
import { resolveTenantById } from "@/lib/api/tenant";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { sendResendEmail } from "@/lib/comms/resend";
import { readPublicBuyerIdentity } from "@/lib/quotes/buyer-identity";
import { scheduleBackground } from "@/lib/schedule-background";
import { formatChargeAmount } from "./copy";
import type { EngineeringChargeEvent, NoticeStatus } from "./types";

export interface NoticeEnv { DB: D1Database; RESEND_API_KEY?: string; AI_CACHE?: KVNamespace }

interface NoticeCharge {
  id: string; rfqId: string; siteId: string; vendorOrgId: string; buyerUserId: string;
  buyerOrgId: string; amountMinor: number | null; currency: string | null;
  acceptedAmountMinor: number | null; acceptedCurrency: string | null;
  deliveredQuoteId: string | null;
}

interface NoticeContext {
  displayName: string; rfqTitle: string; buyerName: string; link: string; amount: string | null;
}

const CHARGE_SQL = `SELECT id, rfq_id AS rfqId, site_id AS siteId, vendor_org_id AS vendorOrgId,
  buyer_user_id AS buyerUserId, buyer_org_id AS buyerOrgId, amount_minor AS amountMinor, currency,
  accepted_amount_minor AS acceptedAmountMinor, accepted_currency AS acceptedCurrency,
  delivered_quote_id AS deliveredQuoteId FROM engineering_charges WHERE id = ?1`;
// quote_requests is org-owned (ADR-049): the buyer-org predicate scopes this read.
const TITLE_SQL = `SELECT qr.title FROM quote_requests qr WHERE qr.id = ?1 AND qr.org_id = ?2`;
const VENDOR_RECIPIENTS_SQL = `SELECT DISTINCT lower(u.email) AS email FROM memberships mem
  JOIN users u ON u.id = mem.user_id WHERE mem.org_id = ?1 AND mem.role IN ('owner', 'admin')`;
const BUYER_RECIPIENT_SQL = `SELECT lower(email) AS email FROM users WHERE id = ?1`;

/** Mirrors tenantOrigin (src/lib/tenant/brand.ts:74-77); importing that module would pull Next/React into store.ts. */
const BARE_HOSTNAME = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const originOf = (domain: string): string | null =>
  (BARE_HOSTNAME.test(domain) ? `https://${domain}` : null);

/** E-1/E-4 go to the vendor; E-2/E-3/E-5/E-6 to the buyer; receive, withdraw and credited have none. */
function targetOf(event: EngineeringChargeEvent): "vendor" | "buyer" | null {
  if (event === "request" || event === "accept" || event === "decline") return "vendor";
  if (event === "offer" || event === "waive" || event === "deliver" || event === "close") return "buyer";
  return null;
}

/** Lower-cased addresses, de-duplicated and blanks dropped (the rfq-recipients.ts rule). */
async function recipientsFor(
  env: NoticeEnv, charge: NoticeCharge, target: "vendor" | "buyer",
): Promise<string[]> {
  const sql = target === "vendor" ? VENDOR_RECIPIENTS_SQL : BUYER_RECIPIENT_SQL;
  const id = target === "vendor" ? charge.vendorOrgId : charge.buyerUserId;
  const rows = await env.DB.prepare(sql).bind(id).all<{ email: string | null }>();
  const emails = (rows.results ?? []).map((r) => (r.email ?? "").trim()).filter((e) => e !== "");
  return [...new Set(emails)];
}

function noticeAmount(charge: NoticeCharge, event: EngineeringChargeEvent): string | null {
  const amount = event === "accept" ? charge.acceptedAmountMinor
    : event === "offer" || event === "decline" ? charge.amountMinor : null;
  const currency = event === "accept" ? charge.acceptedCurrency : charge.currency;
  return amount === null || currency === null ? null : formatChargeAmount(amount, currency);
}

function linkFor(event: EngineeringChargeEvent, origin: string, charge: NoticeCharge): string {
  if (event === "request" || event === "accept" || event === "decline") {
    return `${origin}/seller/rfqs/${encodeURIComponent(charge.rfqId)}/quote`;
  }
  if (event === "deliver" && charge.deliveredQuoteId !== null) {
    return `${origin}/quotes/${encodeURIComponent(charge.deliveredQuoteId)}`;
  }
  return `${origin}/quotes/${encodeURIComponent(charge.rfqId)}`;
}

/** E-1 … E-6 as written in the plan §9; null when the event has no message or no amount to show. */
function buildNotice(
  event: EngineeringChargeEvent, ctx: NoticeContext,
): { subject: string; text: string } | null {
  const name = ctx.displayName.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
  switch (event) {
    case "request": return { subject: "A buyer asked for a firm price",
      text: `${ctx.buyerName} asked ${ctx.displayName} for a firm price on “${ctx.rfqTitle}”. Set your engineering charge or waive it: ${ctx.link}` };
    case "offer": return ctx.amount === null ? null : { subject: `${name} sent its engineering charge`,
      text: `${ctx.displayName} has set an engineering charge of ${ctx.amount} for a firm price on “${ctx.rfqTitle}”. Review it before you accept: ${ctx.link}` };
    case "waive": return { subject: `${name} waived its engineering charge`,
      text: `${ctx.displayName} waived its engineering charge for “${ctx.rfqTitle}”. ${ctx.link}` };
    case "accept": return ctx.amount === null ? null : { subject: "The buyer accepted your charge",
      text: `The buyer accepted ${ctx.amount} for “${ctx.rfqTitle}”. ${ctx.link}` };
    case "decline": return ctx.amount === null ? null : { subject: "The buyer declined your charge",
      text: `The buyer declined ${ctx.amount} for “${ctx.rfqTitle}”. ${ctx.link}` };
    case "deliver": return { subject: `${name} issued your firm quote`,
      text: `${ctx.displayName} issued its firm quote for “${ctx.rfqTitle}”. ${ctx.link}` };
    case "close": return { subject: `${name} closed your request`,
      text: `${ctx.displayName} closed your request for “${ctx.rfqTitle}”. ${ctx.link}` };
    default: return null;
  }
}

/** Writes the outcome on its own event row and logs one line for anything but a send. */
async function finish(
  env: NoticeEnv, job: ChargeNoticeJob, status: NoticeStatus, reason: string | null, recipients: number,
): Promise<NoticeStatus> {
  await env.DB.prepare(
    `UPDATE engineering_charge_events SET notice_status = ?1 WHERE id = ?2 AND charge_id = ?3`,
  ).bind(status, job.eventId, job.chargeId).run();
  if (status !== "sent") {
    console.warn(JSON.stringify({ event: "engineering_charge_notice", notice: job.event,
      chargeId: job.chargeId, eventId: job.eventId, status, reason, recipients }));
  }
  return status;
}

export interface ChargeNoticeJob {
  chargeId: string;
  eventId: string;
  event: EngineeringChargeEvent;
}

/** Runs one notice; never throws and never changes the charge. */
export async function runChargeNotice(
  env: NoticeEnv, job: ChargeNoticeJob,
): Promise<NoticeStatus | null> {
  try {
    const charge = await env.DB.prepare(CHARGE_SQL).bind(job.chargeId).first<NoticeCharge>();
    if (charge === null) return null;
    const target = targetOf(job.event);
    if (target === null) return finish(env, job, "skipped", "no_notice", 0);
    if (!env.RESEND_API_KEY) return finish(env, job, "skipped", "no_resend_api_key", 0);
    const recipients = await recipientsFor(env, charge, target);
    if (recipients.length === 0) return finish(env, job, "skipped", "no_recipient", 0);
    const [title, buyer, tenant] = await Promise.all([
      env.DB.prepare(TITLE_SQL).bind(charge.rfqId, charge.buyerOrgId).first<{ title: string }>(),
      readPublicBuyerIdentity(env.DB, charge.rfqId),
      resolveTenantById(charge.siteId, env),
    ]);
    const origin = originOf(tenant.domain);
    if (title === null || origin === null || tenant.id !== charge.siteId) {
      return finish(env, job, "skipped", "no_context", recipients.length);
    }
    const message = buildNotice(job.event, {
      displayName: tenant.displayName, rfqTitle: title.title,
      buyerName: buyer.buyerName ?? "Name not given", link: linkFor(job.event, origin, charge),
      amount: noticeAmount(charge, job.event),
    });
    if (message === null) return finish(env, job, "skipped", "no_context", recipients.length);
    let sent = 0;
    for (const [index, to] of recipients.entries()) {
      const ok = await sendResendEmail({
        apiKey: env.RESEND_API_KEY, from: tenant.fromEmail, to,
        subject: message.subject, text: message.text,
        idempotencyKey: `engineering-charge/${charge.id}/${job.eventId}/${index}`,
      });
      if (ok) sent += 1;
    }
    return finish(env, job, sent > 0 ? "sent" : "failed", sent > 0 ? null : "send_failed", recipients.length);
  } catch (error) {
    console.error(JSON.stringify({ event: "engineering_charge_notice_error",
      chargeId: job.chargeId, eventId: job.eventId,
      code: error instanceof Error ? error.name : typeof error }));
    return null;
  }
}

/** Resolves the binding once, at the call site, and hands the send to waitUntil. */
export function scheduleChargeNotice(
  chargeId: string, eventId: string, event: EngineeringChargeEvent,
): void {
  const env = (globalThis as unknown as Record<symbol, { env?: NoticeEnv } | undefined>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
  if (!env?.DB) return;
  scheduleBackground(
    runChargeNotice(env, { chargeId, eventId, event }), "engineering_charge_notice_error",
  );
}
