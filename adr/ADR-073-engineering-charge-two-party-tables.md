# ADR-073: Record engineering charges as two-party rows, with no eBatt payment

| Field | Value |
|---|---|
| **Status** | Accepted — shipped; site switch-on gated on owner approval of the wording, a legal read and the account-deletion scrub |
| **Date** | 2026-12-05 |
| **Domain** | Product / Quotes / D1 / Billing boundary |
| **Decision-makers** | EBATT-894 spec v2.0-schema-first (programme `engineering-charge-2026-12`, item NR_S1), plan §6–§11, owner rulings in plan §10 |
| **Companion documents** | [ADR-045](ADR-045-capabilities-and-tool-gating.md), [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md), [ADR-052](ADR-052-money-markets-tax.md), [ADR-053](ADR-053-billing-by-capability.md), [`migrations/0126_engineering-charges.sql`](../migrations/0126_engineering-charges.sql), [EBATT-894 spec](../docs/agent-comms/EBATT-894/SPEC.md), [plan](../docs/plans/EBATT-894-implementation-plan.md) |

## Context

On a branded site, a buyer with a submitted, site-owner-routed RFQ may ask the site's vendor for a
firm price on a customised system; the vendor later answers with a one-off engineering charge or
waives it (NR_S2 onwards). This item builds the foundation and the buyer's first step only: the
tables, the per-site switch, the vocabularies, the pure transition table, the drafted wording, the
buyer and vendor views, the availability rule, and `GET`/`POST /api/v1/engineering-charges` plus
`GET /api/v1/engineering-charges/{id}`.

Three constraints force the shape:

- **eBatt is not a party.** No payment, fee, commission or Stripe call may exist anywhere in this
  item (OD-5; ADR-053 rule 4). The vendor sets and collects its own charge.
- **Two owning organisations.** Each row belongs to the buyer organisation and the vendor
  organisation, so ADR-049's single `org_id` scoping and `ORG_OWNED_TABLES` do not fit.
- **Off by default, and the wording is not approved.** `SiteSettings.engineeringCharge` must be
  `false` everywhere and forced `false` on `ebatt`; the owner has drafted but not approved the
  §9 wording, and plan §10 makes his approval, a lawyer's reading of S-7/S-9/S-20 and an
  account-deletion scrub conditions of switching any site on.

## Decision

- **Store a charge as two-party rows.** `engineering_charges` carries `vendor_org_id` and
  `buyer_org_id` (never `org_id`), plus the RFQ, site, buyer user and the lifecycle columns;
  `engineering_charge_events` records who did what; `engineering_charge_defaults` stores a vendor's
  optional per-site default for NR_S2. Migration `0126` is additive only: three STRICT tables, four
  indexes, no CHECK, DROP, rebuild or backfill, and no column for a payment taken by eBatt, a fee or
  a commission. The tables are not added to `ORG_OWNED_TABLES`; every charge read names
  `buyer_org_id` or `vendor_org_id` bound to the caller's organisation.
- **At most one open charge per RFQ and vendor.** A partial unique index over the five open statuses
  (`requested`, `offered`, `accepted`, `received`, `waived`) enforces it, and a second request is
  answered 409 `open_charge_exists`, never a second row.
- **The site switch and the runtime rule are separate.** `SiteSettings.engineeringCharge` defaults
  to `false` and `ebatt` is pinned to defaults. Even when it is on, availability additionally needs
  the RFQ's origin to be this tenant, the RFQ to be open for quoting, a buyer organisation, an
  active owner organisation with an active C5 grant, a live `site_owner` invitation and a buyer that
  is not the vendor. Any failure answers `available: false` / 404 and writes nothing.
- **The full state table ships now, but only `request` is written.** The nine statuses and nine
  actions live in one pure module so NR_S2–NR_S4 guard on it; this item writes `requested` and its
  `request` event only.
- **Views are built field by field.** The buyer view has no field for the waiver basis or note, the
  buyer's note, the contact email, or any user id, so a spread cannot leak them. The vendor view adds
  them and reveals the contact email only after acceptance with the S-9 consent.
- **The wording is versioned and explicitly unapproved.** `ec-wording@1` and
  `CONTACT_CONSENT_VERSION` travel with acceptance; changing S-6, S-7, S-9, S-10 or S-21 bumps the
  version. No site is switched on, and no code comment or handoff may call the wording approved.

## Consequences

**Positive.** A buyer request is one row plus one event in one guarded `db.batch`; the index makes a
duplicate open request structurally impossible. Private fields cannot reach a buyer by construction,
not by filtering. Nothing in the feature can take or record an eBatt payment. Two-org ownership is
explicit and the isolation guard continues to see only bound organisation ids. The API and its
privacy assertions are proven on a real Workers runtime by the eleven-leg §8.A probe.

**Negative.** The item took five sprints against the plan's estimate of two (~725 written code
lines), so the estimate was wrong by more than a factor of two. The feature is dark: no site is
switched on, so no user-visible surface is live, and `featureExercisedLive` is false because the
routes need a signed-in session. The three tables carry `NO ACTION` foreign keys to `users(id)`, so
the account-deletion programme (EBATT-889) must add a scrub of `buyer_contact_email`, `buyer_note`
and, where personal data was written, `closed_note`/`vendor_terms` before switch-on; its inventory
was built before migration 0126. A future `quote_requests` rebuild must copy and restore
`engineering_charges.rfq_id`. Reviewer LOW remains open: the probe fixture's `display_name` is
`RA EC ra-ec-on` where the plan says `RA EC On`; nothing asserts it.

**Deferred.** NR_S2 (offer or waive, site default), NR_S3 (buyer accepts or declines; vendor records
receipt or closes; the UI panels), NR_S4 (credit against the order and delivery), NR_S5 (email
notices), NR_S6 (statement entries); the operator switch-on; the owner's approval of the wording; the
legal read; the account-deletion scrub.

## Alternatives Considered

- **One `org_id` column, following ADR-049's default.** Rejected: two organisations own each charge,
  so one column would force the reader to guess the side and need a second scoping model.
- **A global switch like design reviews (EBATT-882).** Rejected: this programme is per branded site,
  and each site's owner switches its own charge on.
- **Store the private values and filter them in the view.** Rejected: a buyer-view type with no field
  for them makes a leak impossible even if a later mapper spreads a row.
- **Build the vendor panel, offer, waiver and credit now.** Rejected: this item is NR_S1 only; the
  programme decomposes the rest into NR_S2–NR_S6, and building ahead would skip their planning passes.
- **A `site_settings` key for the vendor's default charge.** Rejected: `site_settings` is operator data
  cached in KV for an hour, while the vendor edits its default itself; NR_S2 uses a table.

## References

- EBATT-894 spec: [`docs/agent-comms/EBATT-894/SPEC.md`](../docs/agent-comms/EBATT-894/SPEC.md) §1–§10
- EBATT-894 plan: [`docs/plans/EBATT-894-implementation-plan.md`](../docs/plans/EBATT-894-implementation-plan.md)
- As-built: [`docs/architecture-status/EBATT-894.md`](../docs/architecture-status/EBATT-894.md)
- Migration: [`migrations/0126_engineering-charges.sql`](../migrations/0126_engineering-charges.sql)
- [ADR-045](ADR-045-capabilities-and-tool-gating.md) (C5 Engineering Services),
  [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md) (org scoping),
  [ADR-052](ADR-052-money-markets-tax.md) (integer minor-unit money),
  [ADR-053](ADR-053-billing-by-capability.md) (no transaction fee, OD-5)
- EBATT-892 (`SiteSettings`), EBATT-882 (design-review patterns),
  [`src/lib/engineering-charge/`](../src/lib/engineering-charge/)
