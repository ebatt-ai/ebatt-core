# ADR-011: Vendor Lead Pricing Model

**Status:** Accepted
**Date:** 2026-05-11
**Driver:** GitHub issue [ebatt-ai/ebatt#155](https://github.com/ebatt-ai/ebatt/issues/155) — vendor lead pricing enhancement
**Plan reference:** `docs/plans/SPEC-PLAN-151-155-2026-05-11.md` §4
**Downstream spec:** EBATT-232 — Vendor Lead Pricing (Starter Grant) Implementation
**Operator sign-off:** Vanya Smythe, 2026-05-11 (AskUserQuestion in the authoring session — selected Option A with N=3)

## Context

The Hybrid Vendor Portal (EBATT-227..230) shipped with a single, simple credit model for vendor lead unlocks:

- `CREDIT_COSTS.vendor_lead_unlock = 1` (`src/lib/credits/types.ts:63`).
- Atomic deduct flow: `src/lib/vendor-listings/leads-write-queries.ts:101-184` (SELECT-then-UPDATE with `WHERE credits_remaining >= 1` guard at lines 129-155).
- Vendors and users share **one** fungible `credits` table; vendor rows use `user_id = String(manufacturerId)` (single-resolver note at `leads-write-queries.ts:94-99`).
- **No starter grant on signup.** `registerManufacturer` and the admin approve route do not INSERT into `credits`. New vendors start at 0.
- **No vendor self-serve Stripe checkout.** The user PDF-credit checkout at `/api/v1/checkout/*` is not generalised for vendor SKUs.

Verification of EBATT-229b ran into this on 2026-05-09: the EverExceed test account (`manufacturer_id = 1`) was approved and active, but had 0 credits and **no way to acquire any** without operator intervention. The unlock-flow could not be exercised end-to-end from a real-vendor perspective.

Issue #155 proposes four candidate fixes:

| Option | Mechanism | Aliases |
|--------|-----------|---------|
| **A** | Starter credit grant on signup/approval (N free credits, one-shot). | "free trial", "kick-off bundle" |
| **B** | Monthly credit allowance (N free credits per month, recurring). | "freemium tier" |
| **C** | Tiered cost: view tech specs free; pay only for contact-detail unlock. | "lazy unlock" |
| **D** | Hybrid (any combination of A/B/C). | — |

This ADR is the decision record for which option (or combination) EBATT-232 ships. EBATT-232 inherits the choice and is purely implementation.

## Decision

**ACCEPTED 2026-05-11:** Ship **Option A — Starter credit grant on approval — N = 3.**

Confirmed by operator (Vanya Smythe) via AskUserQuestion during the EBATT-232 spec-authoring session. The downstream spec EBATT-232 inherits this choice as a hard constraint.

The starter grant fires once per manufacturer, on the admin's `approve` action (not on signup itself, which is gated by admin review anyway). New manufacturers go from `account_status='pending'` → `account_status='active'` with `credits_remaining=3` instead of `0`. No new SKUs, no new tables, no cron infrastructure. Existing atomic-deduct path at `leads-write-queries.ts:129-155` is unchanged.

The 3-credit constant is chosen so that:

- A new vendor can unlock **three real leads** to evaluate the platform before being asked to top up.
- Farming risk is bounded: a bad actor signing up 10 sock-puppet manufacturers nets 30 credits, but signup is already gated by (a) Turnstile (EBATT-216 Sprint 3, deployed), and (b) **manual admin approval** — every grant has a human in the loop.
- Three is large enough to be useful (one lead miss + two productive unlocks) but small enough that the platform isn't subsidising tyre-kickers indefinitely.

The grant uses the existing `credits` schema — one INSERT into `credits` with `user_id = String(manufacturerId)`, `credits_remaining = 3`, `expires_at = NULL`, `credit_type = 'promotional'` (already a permitted value at `migrations/0001_*.sql`). No schema delta.

## Considered alternatives

### Option B — Monthly credit allowance (rejected for v1)

3 free credits per active manufacturer per month, refreshed via a Cloudflare Workers Scheduled Event (cron in `wrangler.jsonc`).

**Rejected because:**

- **Cron infrastructure cost.** The repo has no monthly cron today; the only existing schedule is the daily 04:30 UTC job in `wrangler.jsonc`. Monthly grants need either a new Scheduled trigger or external orchestration via `scheduled-tasks` MCP.
- **Recurring abuse surface.** A dormant farmer-account harvests credits forever. Option A grants once.
- **Acquisition vs retention.** Option A solves the acquisition problem (issue #155's actual complaint — first-time vendors can't try the platform). Option B solves a retention problem nobody has reported yet.
- **Easy to bolt on later.** B can be layered on top of A in a follow-up spec without re-architecting anything.

### Option C — Tiered cost (rejected for v1)

View technical specs free; deduct only on contact-detail reveal.

**Rejected because:**

- **Schema or constant duplication.** Either we add a `credits_used_for` column to the `credits` ledger (medium migration) or we split `CREDIT_COSTS.vendor_lead_view = 0` + `CREDIT_COSTS.vendor_lead_unlock_contact = N` and branch the deduct flow. Either way is more surface area than Option A.
- **UX redesign required.** The current `<VendorLeadCard>` reveals everything on "Unlock". Tiered would need a two-state card (tech-specs visible, contact gated behind a separate button) and a corresponding two-step unlock route.
- **Solves a different problem.** Tiered helps vendors *filter* paid leads. Issue #155 says new vendors can't *afford* their first lead. Different friction.

### Option D — Hybrid (rejected for v1)

Combination of A + B or A + C.

**Rejected because:**

- Compounding risk: any one of A/B/C touches a separate code path; doing two at once doubles the regression surface against a LIVE Stripe-adjacent ledger.
- Spec sizing: plan §5 estimated 1 sprint for a single model, 2 sprints for D. EBATT-231 just over-ran from 1 → 7 sprints; we should not stack another wide-scope spec.
- Layer-later optimality: A is a strict subset of any future hybrid. Building B/C on top of a shipped A is cheaper than building D from scratch.

## Consequences

### Positive

- **Acquisition friction removed for net-new vendors.** EverExceed (the issue's trigger) can verify the unlock flow without operator intervention as soon as ADR-011 ships in EBATT-232.
- **`getInstallerAvailability` AI tool starts returning real data.** With EBATT-231 deployed (services CRUD UI), real vendors will create services. With ADR-011/EBATT-232 deployed, those vendors will have credits and will start unlocking real leads — closing the empty-state UX gap in the chat surface.
- **One sprint, zero schema delta, zero new SKUs.** Lowest possible blast radius.
- **No regression risk to the atomic-deduct path.** EBATT-232 only INSERTs a row; the existing UPDATE-with-guard at `leads-write-queries.ts:129-155` is untouched.

### Negative

- **Vendor-fungible credits remain shared with user PDF credits.** Anyone holding `manufacturer_id` X also has user-credit balance under `user_id = "X"`. This is the existing design choice from EBATT-228a, not introduced by this ADR — but if Option C lands later, this single-resolver design will need revisiting (separate spec).
- **No monthly retention loop.** Vendors who churn after burning 3 starter credits don't get re-engaged. Acceptable for v1; revisit in 90 days once we have real-vendor data on lead-conversion rates.
- **Re-grant edge case.** If admin rejects and later re-approves a manufacturer (status `rejected` → `pending` → `active`), the grant should fire only on the *first* approval. EBATT-232 must enforce idempotency via either `INSERT … ON CONFLICT DO NOTHING` keyed on `(user_id, credit_type='promotional')` or a `manufacturers.starter_credits_granted_at` timestamp column. Open implementation question; not an ADR-level concern.

### Neutral / Future

- **Self-serve Stripe vendor checkout** is out of scope for ADR-011/EBATT-232. Today, admin manually INSERTs vendor credit top-ups. That stays. Stripe vendor SKUs are deferred to a future spec when there is evidence of demand.
- **Fungible vs split-ledger** is also deferred. Single-resolver (current) is fine for v1.

## Implementation notes for EBATT-232

EBATT-232's scope, assuming Option A is approved:

1. Add `CREDIT_COSTS.vendor_lead_starter_grant = 3` (or a top-level constant — naming choice for the spec author).
2. Modify the admin approve route at `src/app/api/v1/admin/manufacturers/[id]/approve/route.ts` (or equivalent — confirm path at spec-write time) to, after a successful `account_status='active'` transition, conditionally INSERT into `credits`.
3. Idempotency guard: only insert if no prior promotional grant exists for this manufacturer. Two viable mechanisms:
   - **DB-level:** `INSERT INTO credits (...) WHERE NOT EXISTS (SELECT 1 FROM credits WHERE user_id = ? AND credit_type = 'promotional')`. Simple, no schema change.
   - **Column-level:** new column `manufacturers.starter_credits_granted_at INTEGER NULL`. Cleaner audit trail; needs migration.
   - Spec author picks one; default to the simpler DB-level guard.
4. Tests: happy path (new approval grants 3 credits), idempotency (second approval after rejection does not re-grant), rejected manufacturer never has credits, concurrent approval (two admins click approve simultaneously — atomicity).
5. **Backfill?** Existing approved manufacturers with `credits_remaining = 0` (EverExceed `manufacturer_id=1` is the canonical case). One-shot migration script OR manual operator UPDATE during deploy window. Spec must enumerate.
6. UI: vendor-facing credit balance display is **out of scope** here (separate UX spec) — the grant is invisible to the vendor until they unlock a lead and see "2 credits remaining" in the existing toast/badge. Acceptable for v1.
7. Single sprint expected. No D1 migration if option (3a) is taken. One migration if (3b) is taken.

## Amendment — OD-14 seeding window (EBATT-677, 2026-11)

ADR-053 OD-14 opens a publisher seeding window, and EBATT-677 makes the vendor starter grant follow it.

- The grant is `inWindowStarterGrant` (10) for a vendor approved while today's UTC date is on or before `endsOn` (2027-03-31) **and** active publishers are below `maxActivePublishers` (50). Otherwise it is `CREDIT_COSTS.vendor_lead_starter_grant` (3). The values live in `schema/config.json` under `$defs.seeding`.
- An active publisher is an `active` organisation, other than the custodian `org_ebatt`, with at least one `published` `dc_systems` row.
- The count is live, with no latch. If active publishers fall back below 50 before `endsOn`, the in-window grant of 10 resumes.
- There is still one promotional grant per vendor and no retroactive top-up: a vendor already holding a promotional grant keeps its original amount whatever the window says now.

ADR-053 OD-14 is the policy source; this amendment records the implementation decision only.

## References

- Issue [ebatt-ai/ebatt#155](https://github.com/ebatt-ai/ebatt/issues/155) — original enhancement request.
- `docs/plans/SPEC-PLAN-151-155-2026-05-11.md` §4 — comparison criteria.
- `docs/verification-checklist-2026-05-08.md` Tier 1 §3 step 5 — verification run that surfaced the 0-credit blocker.
- `src/lib/credits/types.ts` — current `CREDIT_COSTS` constants.
- `src/lib/vendor-listings/leads-write-queries.ts:94-184` — single-resolver design note and atomic-deduct flow.
- ADR-010 (config centralization) — referenced as a precedent for "add to existing config namespace, don't fork a new one".
