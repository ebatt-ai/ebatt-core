# ADR-075: Vendor engineering charge writes and a per-site, off-by-default default

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-05 |
| **Domain** | Product / Quotes / D1 |
| **Decision-makers** | EBATT-901 spec v2.0-schema-first (programme `engineering-charge-2026-12`, item NR_S2), operator amendments A1–A9, plan §1–§13 |
| **Companion documents** | [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md), [ADR-052](ADR-052-money-markets-tax.md), [ADR-053](ADR-053-billing-by-capability.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [`migrations/0126_engineering-charges.sql`](../migrations/0126_engineering-charges.sql), [EBATT-894 spec](../docs/agent-comms/EBATT-894/SPEC.md), [EBATT-901 spec](../docs/agent-comms/EBATT-901/SPEC.md), [plan](../docs/plans/EBATT-901-implementation-plan.md) |

## Context

EBATT-894 shipped the buyer's side of the programme's engineering charge: migration `0126` created
`engineering_charges`, `engineering_charge_events` and `engineering_charge_defaults`, the charge
store and view, `GET`/`POST /api/v1/engineering-charges` and `GET /api/v1/engineering-charges/{id}`,
and the `engineeringCharge` site key. It records what a buyer is asked to pay; it records no answer.

EBATT-901 is the vendor's answer: a site's vendor `owner` or `admin` sets a one-off charge (integer
minor units and an ISO currency, with optional terms) or waives it with a private basis and note, and
keeps one optional default amount/currency/terms for its site. The spec adds three authenticated
write surfaces (`POST /{id}/offer`, `POST /{id}/waive`, and `GET`/`PUT /defaults`) behind a new
authorisation gate over a resource owned by two organisations. The tables already exist, so the spec
adds no table, column, service, data flow or migration.

Two long-lived policies force the design. First, the default is **per site and off by default
everywhere** (operator amendment A3), including on `ebatt.ai`; a site resolves to a vendor only when
it is branded and its owner has switched `engineeringCharge` on. Second, eBatt is never a party
(OD-5, ADR-053 rule 4): no payment, no Stripe call, no fee, no commission. The offer's currency is
constrained by the RFQ's market because a generic quote has one currency and no FX snapshot
(ADR-052 rule 3). The charge resource is owned by `vendor_org_id`/`buyer_org_id`, not `org_id`
(ADR-049 stretched), so authorisation follows the charge row, not an `ORG_OWNED_TABLES` census.

## Decision

1. **The write gate is the vendor organisation's `owner` or `admin`.** `ENGINEERING_CHARGE_WRITE_ROLES`
   is `["owner", "admin"]`; a null role is never a writer. Authorisation is the charge's
   `vendor_org_id` resolved from the acting organisation, never a caller-supplied site or charge
   owner. Refusals are non-disclosing, in this order: an unknown id, a buyer-side caller and a
   foreign organisation all answer **404** (A7); only a resolved member or viewer of the vendor
   organisation who lacks the role gets **403**. The defaults route re-resolves the vendor site from
   the acting org with the same rule.
2. **Offer and waiver are one guarded `UPDATE` plus its event in one `db.batch`.** The event
   `INSERT … SELECT` lands only beside the status, amount, currency and `updated_at` the `UPDATE`
   wrote (the "guard a batch's dependent writes" lesson), so a concurrent transition cannot leave an
   event describing a write that did not happen. The offer is allowed from `requested`/`offered` and
   enforces the RFQ market's currency when the delivery country resolves to a market
   (`offer_currency_mismatch`); a waiver skips the RFQ-open check deliberately, because a waiver
   takes nothing from the buyer.
3. **A site's default is keyed by `site_id` and owned by `tenants.owner_org_id`.** `resolveVendorSite`
   returns a site only when it is branded (`product_name` set) and
   `parseSiteSettings(...).engineeringCharge` is true; tenant `ebatt`, a NULL `product_name` and a
   switched-off site all resolve to null, so the defaults route and page answer **404 until the
   operator switches the site on** (A3). The upsert carries `site_id` and the owner org, so another
   organisation cannot overwrite an existing default (zero changes → not found).
4. **Money is integer minor units and ISO 4217, parsed once.** `parseMajorToMinor` is the only money
   parser (A5); it accepts 1–7 major digits and at most two decimals, returns null for anything else,
   and no amount goes through floating point. `amount_minor` is bounded 1 …
   `ENGINEERING_CHARGE_MAX_MINOR` (100,000,000), the existing quote-line bound, so any charge fits
   one credit line later. A blank amount with a currency, an amount with no currency, or a
   non-parseable amount shows the existing body-error copy and sends nothing.
5. **The feature is dark at the site switch, and silent until NR_S5.** No site may set
   `engineeringCharge` until the owner approves the vendor-facing strings. The panel renders nothing
   for a vendor read whose `charge` is null (A2); the defaults page/route 404 while the site is off.
   The waiver and offer write an event with `notice_status` NULL; V-5 notifies nobody until NR_S5
   builds the notice path.
6. **No schema change and no money movement.** The change is three routes, the library modules
   behind them, two UI surfaces and one browser/JSON probe (RA leg 4570). No migration, no
   `package.json` or `wrangler.jsonc` edit, no Stripe call, no fee, commission or invoice.

## Consequences

**Positive**

- One guarded `UPDATE` per transition plus a same-batch event means an offer or waiver cannot be
  recorded without the state it claims, and a foreign organisation cannot reach the row at all: the
  vendor predicate is in the statement, not only in the application check.
- The default is per site and off by default, so enabling a branded site is an explicit operator act
  and no other tenant inherits a setting it never chose. The 404-before-403 order avoids confirming
  that a charge exists to a caller who is not its vendor.
- One integer-minor parser removes the float-rounding class of money bugs from both the form and the
  probe; the 100,000,000 bound keeps a received charge representable as one credit line.
- The vendor's answer extends EBATT-894 without a migration, so the deploy is additive and D1 had
  zero pending migrations before and after it.

**Negative**

- The feature was **not exercised from the worker**: offer, waive and defaults need a signed-in
  seller session, and the deployer recorded `featureExercisedLive=false`. Runtime Acceptance is the
  colourless probe leg 4570 (`scripts/verify-nr-vendor-answer.ts`) against a real preview, plus a
  re-run of EBATT-894's 4550, not a production check.
- B3's Save is forwarded by the test harness over Node HTTP with the tenant's canonical
  `https://www.ra-ec902.test` Origin, because the local preview is served over `http` on a
  non-production origin and the session-auth Origin gate rejects it. The Save → route → D1 → reload
  path and the 7654.32 persisted-value assertion are unchanged; this is test-harness only and has no
  production effect.
- The browser legs B1/B2/B3 are local-only (CI has no Chromium); CI proves the nine JSON legs and the
  4550 re-run. A local preview observation remains open: `Origin: https://ra-ec902.test` was rejected
  while `https://www.ra-ec902.test` was allowed, attributed to a stale `AI_CACHE` tenant entry; the
  cached tenant `hosts` value is worth a separate check that it cannot omit `domain`.
- No site has `engineeringCharge` switched on yet, and no notice is sent until NR_S5; the feature is
  invisible in production until the operator acts.

**Deferred**

- NR_S3 (buyer accepts/declines; vendor records receipt or closes), NR_S4 (credit against the order
  and delivery), NR_S5 (email notices) and NR_S6 (statement entries) are not built here. The offer,
  waiver and default are the only vendor writes this spec ships.
- Any change to the origin gate, to the cached tenant-host shape, or to the server-rendered money
  formatting is a separate spec; this one leaves them as EBATT-894 / the platform built them.

## Alternatives Considered

- **Let any member of the vendor organisation write.** Rejected: the spec's gate is `owner`/`admin`,
  and a viewer or ordinary member must not set the price a buyer sees.
- **Return 403 for an unknown charge, a buyer-side caller or a foreign org.** Rejected (A7): that
  confirms the charge exists and belongs to someone else. The non-disclosing order is 404 first.
- **Store one default per organisation rather than per site.** Rejected: the default belongs to the
  site whose buyer sees it, and a vendor may own several sites with different answers.
- **Enable the default by default, or treat an absent switch as on.** Rejected (A3): the owner ruled
  it off everywhere until the strings are approved; an absent `engineeringCharge` is off.
- **Parse the form's amount with `Number(...)` or `parseFloat`.** Rejected (A5): it silently accepts
  `1e3`, `0x10` and `1.239`, and it reintroduces float rounding into money.

## References

- [EBATT-901 spec](../docs/agent-comms/EBATT-901/SPEC.md) (v2.0-schema-first; §0 A1–A9, §4, §8.A).
- [EBATT-901 implementation plan](../docs/plans/EBATT-901-implementation-plan.md) (§3 sprint map, §5.3
  market currency, §6–§7 routes, §8 role gate, §10 acceptance, §11 ADR).
- [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md) (two-organisation ownership pre-empts the
  `ORG_OWNED_TABLES` census), [ADR-052](ADR-052-money-markets-tax.md) (integer minor units, one
  currency per quote, market constraint), [ADR-053](ADR-053-billing-by-capability.md) (eBatt is not a
  party), [ADR-056](ADR-056-generic-quote-seller-authorisation.md) (seller authorisation from stored
  state).
- `migrations/0126_engineering-charges.sql` (tables created by EBATT-894; unchanged here).
- Runtime Acceptance: `.github/ra-legs/4570-nr-vendor-answer.sh`, `scripts/verify-nr-vendor-answer.ts`,
  `scripts/lib/nr-vendor-answer-browser-leg.ts`; CI run 47538541740 on head `428e95f3a`.
