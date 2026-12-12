# ADR-066 — RFQ submit emails the vendor after the stored write, and counts sends

> **TL;DR** `POST /api/v1/quotes/:id/submit` now awaits one Resend message per recipient
> address after the junction/invitation rows are committed: every active `manufacturer_users`
> login of a matched manufacturer and every `owner`/`admin` member of an invited organisation.
> The vendor body carries the RFQ title, the delivery country and that arm's portal link, never
> the buyer's contact details. `result.manufacturersNotified` becomes the number of manufacturers
> with at least one successful send; the DB-layer match count is renamed `manufacturersMatched`
> and the response carries both. A failed send never fails the submit (still 200, count 0, one
> operator alert). Sends are sequential and awaited, a recorded exception to the <100 ms API SLO.

| Field | Value |
| --- | --- |
| **Status** | Accepted |
| **Date** | 2026-11-24 |
| **Domain** | Architecture / RFQ notification / Email |
| **Decision-makers** | EBATT-798 spec v2.0-schema-first with programme `first-traffic-2026-11` item `FT_V1` (PRD §V1, owner ruling OD-3), operator amendments A1 and A3–A6, plan revision 1 |
| **Companion documents** | [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md), [ADR-055](ADR-055-one-rfq-pipeline-and-tier-links.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [EBATT-798 spec](../docs/agent-comms/EBATT-798/SPEC.md), [plan](../docs/plans/EBATT-798-implementation-plan.md) |

## Context

Before this spec, `POST /api/v1/quotes/:id/submit` imported no email module. `submitQuoteRequest`
(`src/lib/quotes/queries.ts`) wrote one `quote_request_manufacturers` row per matched manufacturer
or one `rfq_invitations` row for an invited organisation (an equipment-rack RFQ derived from a
published system writes both), flipped the status to `submitted` and returned. Its response field
`manufacturersNotified` was `matchResults.matches.length` — a count of matches — and the comment
beside it said a "manufacturer-notify" step had already run. At the layer it described, both
claims were false: a matched vendor learned of an RFQ only by opening the portal, and the API told
the buyer that vendors had been "notified" when nothing had been sent. EBATT-646 had already
established that the field counted junction rows, not sends, and had kept the name.

Item V1 of programme `first-traffic-2026-11` (owner ruling OD-3) closes that claim/effect gap.
The decision forced by it is not "should we send an email" but where the send sits, what it may
contain, and what "notified" is allowed to mean. The alternatives — a background send, a match
count kept under a new label, one message addressed to a whole company — are rejected below.

The path is already bounded: the submit route refuses `not_found`, `not_draft` and
`already_submitted` before any email work, and `RESEND_API_KEY` is already a production secret
(the response-received email uses it). `sendResendEmail` (`src/lib/comms/resend.ts`) never throws
and returns `false` on a missing key, a non-2xx response or a network error, honouring a loopback
`apiBase` seam for tests.

## Decision

1. **Email after the stored write, before the response, in the request.** The route calls
   `loadRfqNotificationTargets(env.DB, id, scope)` — the RFQ read is org-scoped through
   `orgScope`/`projectScope` per ADR-049 — and then `notifyRfqRecipients` once
   `submitQuoteRequest` has returned success. A failed send cannot roll back or fail the stored
   submit: the whole notify block is inside one `try`/`catch` that logs
   `{ event: "rfq_vendor_notify_failed", requestId, rfqId, code }` (never an address) and answers
   the existing 200 envelope with `manufacturersNotified: 0`. There is no queue and no later
   retry.
2. **Recipients come only from stored rows, never from the request body.** A matched manufacturer
   contributes every `manufacturer_users` address with `account_status = 'active'`; an invited
   organisation contributes every `memberships` row with role `owner` or `admin` joined to
   `users.email`. Addresses are lower-cased, trimmed and de-duplicated across both arms; a
   matched manufacturer wins the de-duplication so a shared login still counts toward the
   manufacturer total. `member` and `viewer` are excluded deliberately. The read names no buyer
   column.
3. **One message per address, and the recipient arm decides the link.** Each address gets its own
   awaited `sendResendEmail` call with its own idempotency key
   (`rfq-submit/<rfqId>/<address>`). A matched manufacturer's login is pointed at
   `https://ebatt.ai/manufacturer/portal/rfq/<id>`; an invited organisation's owner/admin is a
   `users` row with no manufacturer portal access, so it is pointed at
   `https://ebatt.ai/seller/rfqs/<id>/quote` (operator amendment A3, which supersedes the spec's
   single manufacturer link). Both bodies carry the RFQ title and the delivery country; neither
   reads or renders the buyer's email or phone. The title and country are HTML-escaped in the
   HTML body; the RFQ id is a server-generated UUID.
4. **`manufacturersNotified` is a send count and the match count keeps its own name.** At the DB
   layer `SubmitQuoteResult.manufacturersNotified` is renamed `manufacturersMatched` (same value,
   what its name says). The route builds the response explicitly and carries **both**
   `manufacturersNotified` (distinct manufacturers with at least one successful send, from
   `notifyRfqRecipients`) and `manufacturersMatched` (`submitResult.result.manufacturersMatched`,
   operator amendment A1), plus the unchanged `quote`, `matchResults`, `invitationsCreated`,
   `routingMode` and `routing`. Existing probes that pinned "the field equals the junction rows"
   move to `manufacturersMatched`; nothing is deleted or loosened.
5. **When nobody was reached, one operator alert.** If `sentCount` is 0 — no address resolved, or
   every send failed — one alert is sent to `CONTACT_ADMIN_RECIPIENT` (falling back to
   `hello@ebatt.ai`) naming the RFQ title and id, the delivery country and the number of
   addresses attempted. Both OD-3's empty-recipient case and the plan's DP-6 total-failure case
   are covered by the same condition. `operatorAlerted` reports whether that alert was accepted,
   not whether it was attempted.
6. **Sends are sequential and awaited.** Operator amendment A6: one `await` per address, in
   order. A concurrent burst would risk Resend's per-team rate limit and 429s that under-count
   notifications, and recipient lists are small (typically 1–3 addresses). The extra latency is a
   recorded exception to CLAUDE.md Core Rule 4's <100 ms API SLO for this route, not a general
   permission to await third-party calls before responding. A resubmit still returns 409 before
   any email work, so a retry cannot send twice.

## Consequences

**Positive**

- The API's field now means what its name says: a manufacturer counts once when at least one of
  its addresses accepted the message, and zero when every send failed. The buyer's screen reads
  neither count today (`QuoteSubmitSection.tsx`), so no UI claim had to change.
- A matched vendor and an invited organisation both learn about a new RFQ without opening the
  portal, and the invited-org arm reaches the page its users can actually open.
- The vendor message carries no buyer contact detail, and the log line carries no address, so
  the notify path does not widen buyer or vendor PII exposure.
- Fail-open is structural, not defensive coding: the stores commit first, `sendResendEmail` never
  throws, and the catch covers the recipient read too (`rfq-recipients` lets D1 errors propagate).
- The operator hears about a silent no-send instead of the buyer seeing a false "notified".

**Negative**

- Submit latency now includes one network round-trip per recipient before the response, and the
  route violates the 100 ms SLO on the normal one-vendor path. Accepted under A6; the alternative
  (respond first, send later) would let the response claim a notify that had not happened.
- The send is not transactional and has no retry. A transient Resend failure produces no email
  and no automatic second attempt; the operator alert is the only recovery path, and a buyer
  cannot tell from the 200 that a send failed.
- A buyer-controlled RFQ title becomes the vendor email subject. It is JSON-encoded through
  Resend (no SMTP header construction), but the wording third-party vendors see is buyer-chosen
  (security below-gate note, confidence 55).
- The invited-org arm has no account-status or email-verification filter, because OD-3 names
  every owner/admin member. A suspended `users` row in an invited org would still be emailed;
  excluding it is a follow-up decision, not part of this ADR.
- The route's `POST` handler is now about 135 lines, above the 50-line quality gate (reviewer LOW
  F2). The send block is the plan-prescribed shape; extracting it into a helper is a follow-up
  refactor with no runtime change.
- There is no per-recipient delivery status, no resend, no digest and no preference/opt-out store.

**Neutral / deferred**

- The read projections `RfqNotificationTargets` and `RfqRecipientAddress` stay owned by
  `src/lib/quotes/rfq-recipients.ts` (operator amendment A7, precedent
  `src/lib/quotes/invitation-queries.ts`), not `schema/definitions.json`.
- The §8.A probe's sink half is the only evidence that a message was actually produced: CI sets
  `RESEND_API_KEY=test-dummy`, so the CI leg can assert only that no send succeeded and the submit
  stayed 200, not that a vendor was emailed.
- The submit route's rate limiter is still 20 POST/min/user; a buyer matching many manufacturers
  can amplify sends within it (security below-gate note, confidence 60).
- `manufacturersMatched` is now a public response field. Any future change to either count is an
  API change, and the two must not be collapsed again.

## Alternatives Considered

- **Send in the background (queue, Durable Object alarm, `waitUntil`) and answer immediately.**
  Rejected: the response would carry a count before any send happened, which is exactly the
  claim/effect defect this item exists to remove; and the repo has no email queue to reuse.
- **Keep `manufacturersNotified` as the match count and add a new field for sends.** Rejected by
  owner ruling OD-3 and the spec: the name has promised a notification since EBATT-646, and
  leaving it as a match count keeps the false claim for every existing caller. Keeping the match
  count under `manufacturersMatched` preserves the rows-written meaning for probes.
- **One message per manufacturer with every address in `to`/`bcc`.** Rejected: it would expose
  each vendor user's address to the others and break the per-address idempotency key. One message
  per address is also what makes "counts once when at least one address accepted" meaningful.
- **Send concurrently with `Promise.all`.** Rejected by A6: Resend's per-team rate limit makes a
  burst risk 429s, and a partial 429 would under-count notifications.
- **Put the vendor body behind a template shared with the buyer's response-received email.**
  Rejected: the two audiences need different links and the buyer template reads contact fields
  this message must not carry; a private `escapeHTML` copy matches the existing pattern.
- **Require a new secret or a `wrangler.*` binding for the notify key.** Rejected as unnecessary:
  `RESEND_API_KEY` already exists in production and the route reads it with a `process.env`
  fallback. `RESEND_API_BASE` exists only for the loopback test sink.
- **Filter invited-organisation recipients by account status now.** Deferred, not rejected: OD-3
  names owner/admin members, and adding a filter would change who is notified without an owner
  decision.

## References

- Spec: `docs/agent-comms/EBATT-798/SPEC.md` (§1, §2, §4, §7, §8.A; amendments A1, A3–A8).
- Plan: `docs/plans/EBATT-798-implementation-plan.md` (§8 requires this record; §5 sprint
  breakdown; R11 records the SLO exception).
- Code: `src/app/api/v1/quotes/[id]/submit/route.ts`, `src/lib/quotes/rfq-recipients.ts`,
  `src/lib/quotes/vendor-notify.ts`, `src/lib/quotes/queries.ts`, `src/lib/comms/resend.ts`.
- Evidence: CI run 45357129351 leg 3830 (RA-798a–e), local sink preview RA-798f–i and sink-down
  RA-798j, `docs/test-reports/EBATT-798-test-2026-11-24T08-46Z.md`, PR
  [#2519](https://github.com/ebatt-ai/ebatt/pull/2519).
- Related ADRs: [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md) (org scope on the RFQ
  read), [ADR-055](ADR-055-one-rfq-pipeline-and-tier-links.md) (one RFQ pipeline),
  [ADR-056](ADR-056-generic-quote-seller-authorisation.md) (who is a seller).
