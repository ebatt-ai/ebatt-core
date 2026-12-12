# ADR-076: Decide an engineering charge with guarded two-organisation writes, and keep it dark until the owner rules

> **TL;DR** The buyer accepts, declines or withdraws an engineering charge only through a guarded
> `UPDATE` that carries the buyer organisation, the status and — for acceptance — the exact amount and
> currency, beside one event row in the same `db.batch`; acceptance is the consent point and stores the
> wording and consent versions plus the buyer's email. The vendor records receipt (copying the accepted
> amount and currency) or closes with a buyer-visible note, owner/admin only. Non-parties get 404 before
> any role 403. No money moves, no migration is added, and every surface stays dark until the owner
> approves the consent tick, the strings and the tax treatment.

| Field | Value |
|---|---|
| **Status** | Accepted |
| **Date** | 2026-12-05 |
| **Domain** | Architecture / Quotes / Engineering charge / D1 |
| **Decision-makers** | EBATT-903 spec v2.0-schema-first (programme `engineering-charge-2026-12`, item NR_S3), operator amendment §0 A1–A3, plan §11 |
| **Companion documents** | [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md), [ADR-052](ADR-052-money-markets-tax.md), [ADR-053](ADR-053-billing-by-capability.md), [ADR-056](ADR-056-generic-quote-seller-authorisation.md), [EBATT-903 spec](../docs/agent-comms/EBATT-903/SPEC.md), [plan](../docs/plans/EBATT-903-implementation-plan.md) |

## Context

The `engineering-charge-2026-12` programme records a vendor's firm price for an engineering request
without making eBatt a party. EBATT-894 (NR_S1) created migration `0126` with `engineering_charges`
and `engineering_charge_events`, the request route and the buyer/vendor views; EBATT-901 (NR_S2) added
the vendor's offer and waiver, the vendor panel and the defaults. NR_S3 is the two remaining sides of
the same record: the buyer's decision (accept, decline, withdraw) and the vendor's record of what
happened next (receipt, or close with a note). Until NR_S3 the resource has no buyer write path and no
vendor receipt/close path, so the state machine's `accept`, `decline`, `withdraw`, `receive` and
`close` transitions are declared but unreachable.

Two properties force the design. First, the charge is a **two-organisation resource**: the table
carries `vendor_org_id` and `buyer_org_id`, not `org_id`, so it is outside `ORG_OWNED_TABLES` and
ADR-049's kernel has to be stretched: every statement that reads or moves a charge names the caller's
organisation in the same statement, and the buyer must additionally be able to see the RFQ.
Second, **acceptance is the consent point** (R10, C-4): the buyer's email and the wording version it
saw have to be stored exactly once, by the statement that accepts, and the vendor learns the contact
email only after acceptance. A re-offer between the buyer's read and write must not be accepted at the
old price, and a crash between the state write and its event must not leave either half behind.

The feature must ship dark. No site sets `engineeringCharge`; the owner has not approved the consent
tick (S-9), the buyer and vendor strings or the tax treatment. The operator amendment (A3) makes that
a hard rule for every sprint, probe and document, not a deployment-day intention.

## Decision

1. **One guarded `UPDATE` and one event per buyer action, in one `db.batch`.** `acceptCharge`,
   `declineCharge` and `withdrawCharge` each run two statements: the state write and an
   `INSERT … SELECT … WHERE EXISTS` that lands only beside the state and `updated_at` the first
   statement wrote. The accept `UPDATE` carries `status IN ('offered')`, `buyer_org_id`,
   `amount_minor = ?` and `currency = ?` in its `WHERE`, so a stale amount or currency cannot be
   accepted. The event carries the accepted amount and currency for accept and `NULL` for decline and
   withdraw. A non-unique or FK failure propagates and rolls the batch back.
2. **Acceptance stores the consent it saw.** The accept `UPDATE` writes
   `accepted_amount_minor`, `accepted_currency`, `accepted_wording_version`,
   `contact_consent_version` (both `ec-wording@1`), `accepted_at`, `buyer_contact_email` and
   `updated_at`. The route requires `contactConsent: true` and the exact wording version; any other
   body is a 400. The row, not an event join, is the proof of what was accepted.
3. **Authorise the charge, then the RFQ, in that order, and answer 404 before 403.** The buyer path
   reads the charge for the caller's acting organisation, requires `viewer: "buyer"`, requires a
   `QUOTE_WRITE_ROLES` membership (`owner`/`admin`/`member`) and requires the RFQ to be visible through
   `getQuoteRequestById`. A non-party, an unknown id, a foreign `buyer_org_id` and an invisible RFQ are
   all `not_found`; only a visible buyer with a read-only role gets `forbidden`. The vendor path is
   `owner`/`admin` only on `vendor_org_id`.
4. **A zero-change write is classified, never retried.** After the batch the route reads
   `results[0].meta.changes`. One read-back distinguishes a vanished row or a non-buyer view (404) from
   a wrong state (409 `illegal_state`); for accept, a still-`offered` row at another amount or currency
   is 409 `charge_changed` with the current read, so the buyer can be shown the new amount.
5. **Receipt copies the accepted values; close stores the note.** `receiveCharge` moves `accepted` to
   `received` and sets `received_amount_minor = accepted_amount_minor`,
   `received_currency = accepted_currency` and `received_at` in the same `UPDATE`, so a receipt can
   never disagree with the acceptance. `closeCharge` moves any closeable status to `vendor_closed` and
   stores `closed_note`, which the buyer read returns. Both write their event in the same batch and both
   carry `vendor_org_id`.
6. **The buyer UI is three components, gated on availability.** `BuyerChargePanel` owns the read, the
   request form and the action helper; `BuyerChargeStatus` renders the status copy and withdraw;
   `BuyerChargeOffer` renders the offer, consent and accept/decline. The panel is mounted on the RFQ
   page and the generic-quote page and renders nothing unless the feature is available and the viewer is
   the buyer. It fetches the charge first and `/orgs/current` only after an available buyer read (A2), so
   a hidden panel costs one GET. A `viewer` sees the stored state read-only; hiding a control is never
   the authorisation.
7. **No migration, no new copy and no money movement.** `0126` already has every column; the schema,
   `generated/types.ts` and `wrangler.jsonc` are untouched. Every visible string is a
   `BUYER_COPY`/`VENDOR_COPY`/`CHARGE_ERRORS`/`WAIVER_BASIS_LABELS` constant shipped by EBATT-894/901.
   eBatt processes no payment, issues no invoice and takes no fee (OD-5, ADR-053 rule 4). The buyer view
   has no field for the waiver basis or note, and no route returns them.
8. **The feature stays dark until the owner rules.** No sprint sets `engineeringCharge` on any site.
   Creation is gated on availability; acting on a stored charge is not, so a switch-off hides the buyer
   panel rather than deleting the row. Switch-on requires the owner's ruling on the consent tick, the
   strings and the tax treatment, in addition to the programme's existing checklist.

### Close-out addendum (2026-12-06): what the later items add to switch-on

Six close-out branches each took the number ADR-071 while their pull requests sat open. The consolidated
close-out renumbered them: ADR-071 sign-in gate (EBATT-890), ADR-072 account-deletion preview (EBATT-889),
ADR-073 charge tables (EBATT-894), ADR-074 R2 sweep (EBATT-900, written as ADR-072), ADR-075 vendor write
and defaults (EBATT-901) and this file (EBATT-903). The as-built files for EBATT-905, 906 and 907 say
"ADR-071's switch-on list"; they mean rule 8 above.

Rule 8 therefore also waits on the owner for:

- **EBATT-905:** the vendor-facing string `CREDIT_LINE_LIMIT_MESSAGE`; whether delivery may be recorded
  against a quote the buyer has already accepted (today it cannot, and the charge stays at `received`);
  and whether two quotes from one RFQ may both carry the credit.
- **EBATT-906:** the seven email subjects and bodies E-1 … E-6 and the fallback "Name not given"; and
  the missing reply-to address on notices (`sendResendEmail` has no such field).
- **EBATT-907:** the statement strings `ledgerLede`, "Engineering charge received",
  "Net total ({currency})" and the "—" placeholder.

## Consequences

**Positive**

- The accept guard makes a stale price a database outcome, not a race: a re-offer between read and
  write yields 409 `charge_changed` and the buyer can re-read the new amount.
- The state write and its event share one transaction, so a reader never sees an accepted charge with
  no accept event, or the reverse.
- The buyer's organisation is named in every statement, which keeps ADR-049's isolation property on a
  resource the kernel's `org_id` census does not cover.
- Acceptance stores the email, wording version and consent version on the row, so the vendor's access
  to the contact and the exact terms the buyer agreed to are proved without reconstructing event
  history.
- The feature cannot be turned on by accident: no migration, no secret, no site setting and no
  committed default changes, and the preview gate proves both the buyer surfaces and the `ebatt.ai`
  absence.

**Negative**

- The buyer and vendor sides remain two separate writes with a read-back, not one cross-side
  transaction. A receipt that races a close is resolved by the second statement's status guard (one
  409), not by a shared lock; that is acceptable because the vendor is one organisation with
  owner/admin control.
- `delivered` is unreachable in this spec: NR_S4 adds it to the progress route, so `BuyerChargeStatus`
  and the vendor panel already carry the status rendering that nothing can reach yet.
- The UI is three components rather than the plan's one, and an early sprint cannot render a later
  sprint's component; the operator amendment re-split the panel so sprint 4 compiles alone (recorded
  as a lesson).
- `buyer_contact_email` is personal data on the charge row; account deletion already counts the table
  and scrubs the email (EBATT-894), but no new retention policy is added here.

**Deferred**

- The credit line, delivery and `delivered` state arrive in NR_S4; email notices in NR_S5; statement
  entries in NR_S6. No feature check on production is possible until a site is switched on.

## Alternatives Considered

- **One generic buyer-action endpoint with an action in the body.** Rejected: accept, decline and
  withdraw have different bodies, different guards and different refusal messages. Three routes match
  the existing charge routes and keep each Zod schema strict and testable.
- **Write the event in a second request after the update.** Rejected: a failure between the two leaves
  a state change with no audit event. The one-batch `INSERT … SELECT … WHERE EXISTS` makes the event
  conditional on the row the update wrote.
- **Read the charge, compare in TypeScript, then update by id.** Rejected: a re-offer between the read
  and the update would let the buyer accept the old price. The comparison belongs in the `UPDATE`
  `WHERE`, and the refused accept is classified from the read-back.
- **Store consent only as an event.** Rejected: the charge row is what the vendor view and later
  statement/notice items read; making the accepted terms a join over events would make the common read
  depend on event ordering. The row stores the versions and the email.
- **Authorise the vendor before the buyer to save a read.** Rejected: a buyer-side caller must not
  learn that a charge exists for another organisation; 404-before-403 on the charge's own party check
  is the A7 rule this resource follows.
- **Render one buyer panel component with all nine statuses and controls.** Rejected: it would exceed
  the 300-line file and 50-line function caps, and the plan's single component would still have to
  import components a later sprint creates before the earlier sprint deploys.
- **Switch the feature on with NR_S3.** Rejected: the owner has not approved the consent tick, the
  strings or the tax treatment (A3), and no one has reviewed the buyer-facing wording with a lawyer.
  Building it dark is the same choice EBATT-894 and EBATT-901 made.

## References

- EBATT-903 spec: `docs/agent-comms/EBATT-903/SPEC.md` (§0 A1–A3, §2, §4.1–§4.12, §8.A, §9).
- EBATT-903 plan: `docs/plans/EBATT-903-implementation-plan.md` (§11, C6.12).
- [ADR-049](ADR-049-isolation-kernel-and-split-triggers.md) — one shared D1 with `org_id`, enforced by
  the data-access kernel and a CI guard; this two-organisation resource is the recorded stretch.
- [ADR-052](ADR-052-money-markets-tax.md) — integer minor-unit money with an ISO currency.
- [ADR-053](ADR-053-billing-by-capability.md) — no transaction fee (OD-5).
- [ADR-056](ADR-056-generic-quote-seller-authorisation.md) — seller authorisation from stored state.
- `src/lib/engineering-charge/buyer-actions.ts`, `src/lib/engineering-charge/vendor-actions.ts`,
  `src/app/api/v1/engineering-charges/[id]/{accept,decline,progress}/route.ts`,
  `src/components/engineering-charge/{BuyerChargePanel,BuyerChargeStatus,BuyerChargeOffer,VendorChargePanel}.tsx`,
  `scripts/verify-nr-accept.ts`.
