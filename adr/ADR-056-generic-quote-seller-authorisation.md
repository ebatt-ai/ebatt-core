# ADR-056: Generic Quote Seller Authorisation, the Seller Quote Builder and the 0088 Data Semantics

> **TL;DR** An organisation is the seller of an RFQ only when stored state says so: a `site_owner`
> invitation addressed to it, or a matched manufacturer whose `manufacturers.org_id` is it, read
> through `ActorContext`. The buyer is `quote_requests.org_id`; a seller may never quote its own
> RFQ. The three new tables have NO ACTION foreign keys that constrain future rebuilds.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-11-08 |
| **Domain** | Architecture / Quotes / Tenancy |
| **Decision-makers** | EBATT-664 spec (plan rev 3), operator amendments A1–A11; owner merges the PR |
| **Companion documents** | [ADR-048](ADR-048-system-quotes-one-prime.md), [ADR-052](ADR-052-money-markets-tax.md), [ADR-055](ADR-055-one-rfq-pipeline-and-tier-links.md), [02 I13–I15](../docs/multi-tenancy/02-DOMAIN-MODEL.md), [EBATT-664 spec](../docs/agent-comms/EBATT-664/SPEC.md), `migrations/0088_generic-quotes-markets.sql`, `src/lib/quotes/quote-create.ts`, `src/lib/quotes/quote-view.ts` |

## Context

ADR-048 defines the generic quote (one seller, one buyer, typed lines, computed firmness) and
ADR-052 the integer minor-unit money and date-versioned market tax rows, but neither says **which
stored facts make an organisation the seller of an RFQ**. The cancelled EBATT-660 answered that with
`users.tenant_id → tenants.owner_org_id`, a rule that cannot express a matched vendor and that the
EBATT-651/656/659 tenancy work replaced. EBATT-659 now stores the routing decision: an owner-routed
submit writes one `rfq_invitations` row (`reason = 'site_owner'`, `invitee_org_id`) and no junction
rows; the platform-matching path keeps `quote_request_manufacturers` rows that EBATT-662 links to
`manufacturers.org_id`.

Phase 1A also needed a write surface: `POST /api/v1/quotes/from-rfq` creates a draft from a routed
RFQ, `POST /api/v1/quotes/{id}/lines/{n}/confirm` confirms a line, and the legacy
`GET /api/v1/quotes/{id}` (an RFQ detail route) must serve generic quotes without colliding with
RFQ ids. Those choices fix durable data semantics: three new tables whose foreign keys constrain
any future rebuild of `quote_requests`, `project_contexts`, `organisations` or `users`.

## Decision

1. **The seller is the acting organisation, and the authorisation inputs are stored.** A request's
   seller is `ActorContext.org.id`. It is authorised for an RFQ iff either (a) `rfq_invitations`
   holds a `site_owner` row for `(rfq_id, invitee_org_id)` whose status is not `declined`/`expired`,
   or (b) a `quote_request_manufacturers` row for the RFQ joins a manufacturer whose
   `manufacturers.org_id` is the acting org and whose junction status is not `declined`/`expired`
   (amendment A7). Nothing else authorises a seller; in particular `users.tenant_id →
   tenants.owner_org_id` is not read, and no org id is accepted from the client.
2. **The buyer is `quote_requests.org_id`.** It is not the requester's personal organisation. A
   missing buyer org refuses creation (`buyer_org_missing`, 409) and `buyer_org_id === seller`
   refuses it as `self_quote` (409): a member of the first branded site submitting on that site's host stores
   the site's owner organisation and may not then quote their own RFQ.
3. **The create write accepts only line content and the market.** `confirmation`, `engine_check`,
   `firmness`, `status`, totals and both org ids cannot be set by the body. The header, the lines
   and the invitation's `accepted` status are written in one `db.batch`; the invitation statement
   matches nothing on the matched-vendor path, so one batch serves both.
4. **A draft quote is seller-only.** A buyer, or anyone else, reading a draft gets `404` until
   MT_P1A_S4 issues the quote (amendment A9). `GET /api/v1/quotes/from-rfq` likewise answers `404`
   for an unauthorised seller rather than the spec's literal `403`, so existence is not disclosed
   (A4, R6). `POST .../lines/{n}/confirm` is the one exception: `not_seller` is `403`, because that
   write names an existing quote (spec §4.8); a `viewer` membership is `read_only` (403).
5. **Money and tax stay integer minor units.** `taxOnMinor` rounds half-up at quote level with
   `BigInt`, and `importerOfRecord` must equal `marketId` (A6), so a seller cannot zero another
   market's GST. `markets` is authoritative for GST; `VAT_GST_RATES` in
   `src/lib/logistics/hs-codes.ts` remains a logistics estimate.
6. **The 0088 tables use NO ACTION foreign keys everywhere** (amendment A2): `quote_lines.quote_id`,
   `quotes.buyer_org_id`, `quotes.created_by`, `quote_lines.warranty_holder_org_id` and
   `quote_lines.sourced_from_line_id` never cascade or null out. Delete `quote_lines` before
   `quotes`, and a future table rebuild must copy and restore `quotes`, `quote_lines`,
   `rfq_invitations` and `quote_responses` deliberately (the 0087/0072 warning).
7. **Generic quote ids carry a `q_` prefix** so the legacy `GET /api/v1/quotes/{id}` can dispatch on
   the prefix before `getQuoteRequestById`; RFQ ids are bare UUIDs, so the dispatch is unambiguous.
   Indexes are named `idx_gq_*` because `idx_quotes_*` already names `quote_requests` indexes.

## Consequences

### Positive

- Seller authorisation is a read of stored routing state, so the same rule serves the first branded site's
  case and platform-matched vendors, and it does not depend on tenant defaults.
- Totals, tax and firmness are recomputed from stored state on every read; the `quotes.firmness`
  column is only a cache and is never rendered. Quote-level half-up rounding settles ADR-052's open
  rounding item.
- Migration 0088 is additive with sourced rates (AU 10 % from *A New Tax System (GST) Act 1999*
  s 9-70, effective 2000-07-01; NZ 15 % from *GST Act 1985* s 8(1), effective 2010-10-01) and no
  `REAL` money column.

### Negative

- **The matched-vendor path is not reachable through a real request yet.**
  `resolveActorContext` selects the site owner org when the caller is a member of it, otherwise the
  caller's personal org, so a vendor-org member acting on `ebatt.ai` resolves to their personal org
  rather than `org_m_<id>`. Path (b) is implemented and unit-tested but waits on the MT-P1B-S1 org
  switcher (or a site whose owner org is the vendor org). The §8.A probe does not claim it.
- **The seller builder is reachable only by direct URL.** `/seller/rfqs/{rfqId}/quote` exists, but no
  invitation-inbox link points at it until MT_P1A_S4 grows the 368-line `QuoteDetailClient.tsx`.
- **A draft created without `valid_until` can never become firm**, because there is no edit path in
  this spec. The page and the probe both send a future date; the rule is pinned by tests.
- A future rebuild of `quote_requests`, `project_contexts`, `organisations` or `users` now fails
  while a quote references it, and must copy the new tables explicitly.

### Deferred

- Issuing, versioning, superseding and acceptance (`MT_P1A_S4`); the buyer-facing journey in the
  spec's §3 step 5 is post-issue behaviour.
- Catalogue-sourced lines: `quote_lines.product_id`, `offer_id` and `authorisation_source` exist for
  MT-P2/MT-P3 but are written NULL and are absent from the API type.
- Importer-outside-market validation, FX snapshots (`fx_snapshot_json` is NULL in Phase 1A) and
  Pacific market rows.

## Alternatives Considered

- **Derive the seller from `users.tenant_id → tenants.owner_org_id`** (EBATT-660's rule). Rejected:
  it cannot express a matched vendor, and it assumes one owner org per tenant, which the
  organisation/membership model replaced.
- **Accept a seller org id from the client or a query parameter.** Rejected: a client-supplied
  seller id is an authorisation bypass; the acting org already comes from `ActorContext`.
- **Use `ON DELETE CASCADE`/`SET NULL` for convenience.** Rejected (A2): a table rebuild fires
  referential actions even under `defer_foreign_keys`, and rebuilding `users` would null every
  buyer through personal organisations.
- **Return `403` for an unauthorised seller on create.** Rejected for `POST`/`GET` from-rfq (A4,
  R6): `404` keeps a foreign RFQ's existence hidden; `403` is kept only for the confirm write, where
  the caller already had to name a quote id.
- **Store firmness as the source of truth.** Rejected (ADR-048, 02 I13): a cached "firm" would
  survive a passed `valid_until`; the read recomputes it.

## References

- Spec: `docs/agent-comms/EBATT-664/SPEC.md` (v2.1, operator amendments A1–A11).
- Plan: `docs/plans/EBATT-664-implementation-plan.md` (§13 ADR, §14 as-built notes, §21 Sprint 7).
- Related: ADR-048, ADR-052, ADR-055, ADR-049 (isolation kernel); EBATT-651, EBATT-656, EBATT-659,
  EBATT-662.
- Evidence: `docs/test-reports/EBATT-664-test-2026-11-08T02-38Z.md` (RA-664a–j 10/10 on a
  routes-stripped workerd preview), `docs/reviews/EBATT-664-review-2026-11-08T02-25Z.md`.
- EBATT-679: publisher-addressed RFQ from a picked standard system
  (`docs/agent-comms/EBATT-679/SPEC.md`).

## Addendum — EBATT-679 (selected_publisher)

**2026-11-09.** Decision 1(a) now reads: an organisation is authorised by a `site_owner` **or
`selected_publisher`** `rfq_invitations` row for `(rfq_id, invitee_org_id)` whose status is not
`declined`/`expired`. A `selected_publisher` invitation is written by submit when the RFQ names a
published standard system whose publisher is a non-custodian, active organisation (EBATT-679,
ADR-055 rule 1). The buyer rule (2), the batched write (3), the 404 semantics (4) and the NO ACTION
foreign keys (6) apply unchanged to the new reason.
