# ADR-036: Commercial-Licence Enquiries Are Filed as an ERPNext Lead Plus an Info Comment; Either Write Failing Fails the Request

| Field | Value |
|---|---|
| **Status** | **Accepted** (as built, EBATT-579, 2026-10-03). Delivery to the live CRM is **not yet proven**; see Consequences |
| **Date** | 2026-10-03 |
| **Domain** | Architecture / Public API / CRM integration |
| **Decision-makers** | Spec author (EBATT-579) and planner; implemented through the iwo-dbos pipeline. Not separately reviewed by the owner |
| **Companion documents** | `docs/agent-comms/EBATT-579/SPEC.md` (§2.5, §2.6, §8.A), `docs/plans/EBATT-579-implementation-plan.md`, ADR-006 (error envelope; the shipped envelope is used) |

## Context

EBATT-579 adds `/commercial-licence` with an enquiry form. The page is a server component. The form is a client island that POSTs to `/api/v1/commercial-licence/enquiries`. The route is the first anonymous public write path whose only effect is a record in the **production CRM**, `erp.ethospower.org`. That instance is shared with ethosPower.

Constraints that forced a decision:

- The visitor's free-text paragraph *is* the enquiry. A Lead with no paragraph is of no use to sales, and the page promises "a written answer".
- `Lead.notes` is an ERPNext v16+ child table (`src/lib/erpnext/types.ts`). On an older instance it is dropped silently. `upsertLead` also replaces it on update, so a second enquiry from the same email would delete the first paragraph.
- The route sends no email. The CRM record is the only channel.
- Nothing in CI holds ERPNext credentials, and no workflow under `.github/workflows/` mentions `ERPNEXT`.

## Decision

We will upsert a Lead by email (`upsertLead`), then file the visitor's paragraph as an Info `Comment` on that Lead (`addComment`). Visitor text is HTML-escaped (`& < > " '`, newlines to `<br>`) before it is sent, because Frappe renders timeline comments as HTML.

The request fails visibly. No credentials gives **503** before any network call. A failed upsert or a failed Comment write gives **502**. Only a successful Comment write returns 2xx. A Lead left without its paragraph shows the visitor an error, and a resubmission upserts the same Lead and adds the Comment.

Abuse controls: 3 admitted requests per IP per rolling hour (`licence_enquiry_ip`), checked before parsing and recorded only after validation passes. The route accepts only `application/json`. It compares the media-type essence, because `text/plain; x=application/json` is CORS-safelisted and would let a cross-origin no-cors POST skip the preflight. Errors never echo submitted data: fixed messages, no zod issue details, no submitted values in log lines. We will **not** add Turnstile.

## Consequences

### Positive

- A repeat enquiry updates the existing Lead and adds a second Comment, so no paragraph is overwritten.
- The comment channel has no ERPNext-version dependence.
- No success response can be returned while the paragraph is missing from the CRM.
- Escaping closes a stored-XSS path from a public form into the CRM desk.

### Negative

- **The rate limit is per Worker isolate, not global.** The buckets are in-memory (`src/lib/rate-limit/rolling-window.ts`). In production an attacker spread across isolates can exceed 3 per hour. `/api/v1/vendor-leads` and `/api/contact` accept the same caveat. With no Turnstile, a scripted flood can create Leads and Comments in a CRM shared with another business.
- **A failure after a successful upsert leaves a Lead with no paragraph.** That is visible to the visitor but is not rolled back. Repeated failures can leave empty Leads.
- **Delivery has never been proven against the live instance.** CI and the tester exercised the route only to the ERPNext client boundary (RA-579b sees a 503). RA-579c, which reads the Lead and Comment back, was skipped in every run. Unverified: whether the API user may insert `Comment` and delete `Lead`/`Comment`, whether `tool_used: "Other"` is accepted, and whether Frappe preserves U+2014 and § in Comment content. `addComment` had no production caller before this spec.
- A Lead insert may fire CRM automations (webhooks, assignment rules, notifications), so live-mode proof is operator-run and writes to production.
- No email is sent to `licensing@ebatt.ai`. The page's promise of a written answer holds only if someone works the Leads whose timeline starts "Commercial licence enquiry".

### Neutral

- `source_type: "contact_form"` is reused because the typed Select options have no licence value and an unknown option would be rejected. The Comment's first line identifies the enquiry.
- No `consent_marketing` is sent and the enquirer is not added to Listmonk, because an enquiry is not marketing consent.
- The leg number 1570 was the last free one in the programme's 1510-1570 range. The next spec to add a leg needs a number outside it.

## Alternatives Considered

- **Write the paragraph to `Lead.notes`.** Rejected: silently dropped on pre-v16 instances and replaced on every update.
- **`createLead` instead of `upsertLead`.** Rejected: a repeat enquiry would create a duplicate Lead.
- **Return 2xx if the Lead was created even when the Comment failed.** Rejected: that reports success while the paragraph is lost.
- **Send the paragraph by Resend email as well or instead.** Rejected for this spec: the enquiry should live in the CRM beside the Lead. It does leave the answer dependent on someone watching the CRM.
- **Turnstile or a D1/KV-backed global rate limit.** Not done: the existing per-isolate limiter was reused to match the two other public lead routes. This is the main open weakness.

## References

- Spec: `docs/agent-comms/EBATT-579/SPEC.md` (§2.5 design decisions, §2.6 risks, §8.A runtime acceptance, §9 operator actions)
- Plan: `docs/plans/EBATT-579-implementation-plan.md`
- Route: `src/app/api/v1/commercial-licence/enquiries/route.ts`
- Probe: `scripts/verify-ebatt-579-commercial-licence-runtime.ts`, leg `.github/ra-legs/1570-ebatt-579-commercial-licence-runtime.sh`
- PRs: #1334, #1343, #1344, #1347

## Amendment

Amended by EBATT-FRAPPE-CRM (2026-10-05, [ADR-038](ADR-038-website-lead-writes-frappe-crm-target.md)): the Lead and Comment now go to the CRM selected by `LEAD_CRM_TARGET` (default production: crm.ethospower.ai). With `LEAD_CRM_TARGET=erpnext` or unset the behaviour above applies unchanged. The 502/503 contract is kept; RA-579 live mode no longer applies while the target is the CRM.
