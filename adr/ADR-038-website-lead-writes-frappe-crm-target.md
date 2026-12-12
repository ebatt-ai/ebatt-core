# ADR-038: Website Lead Writes Go to the Frappe CRM, Selected by One Switch (`LEAD_CRM_TARGET`); the ERPNext Path Stays Intact

| Field | Value |
|---|---|
| **Status** | **Accepted** (as built, EBATT-FRAPPE-CRM, 2026-10-05). Delivery to the live CRM is **not yet proven**; see Consequences |
| **Date** | 2026-10-05 |
| **Domain** | Architecture / CRM integration / Lead pipeline |
| **Decision-makers** | Owner instruction 2026-10-05 ("switch the ebatt site to feed its leads and applicants for commercial licences into crm.ethospower.ai"); spec author and planner; implemented through the iwo-dbos pipeline (3 sprints) |
| **Companion documents** | `docs/agent-comms/EBATT-FRAPPE-CRM/SPEC.md` (§2.2 D1-D7, §8.A, §9), `docs/plans/EBATT-FRAPPE-CRM-implementation-plan.md`, ADR-036 (amended) |

## Context

Every website lead write went to ERPNext (`ERPNEXT_URL`, doctype `Lead`). The owner works leads in a separate Frappe CRM site, `https://crm.ethospower.ai` (doctype `CRM Lead`), so website leads were landing where nobody looked. Two writers were involved: `captureLeadAsync` (`src/lib/lead-pipeline/capture.ts`, used by contact, signup, lead capture and hybrid-simulation contact) and `POST /api/v1/commercial-licence/enquiries` (ADR-036).

Constraints: `CRM Lead` has none of the ERPNext `Lead` custom fields (`source_site`, `tool_used`, `consent_marketing`, ...); the integration user (`contact@ebatt.ai`, role Sales User) was verified to read the CRM before dispatch, but create and comment permission was not; ~40 existing tests pin the ERPNext behaviour and alert copy; CI holds no CRM credentials.

## Decision

We will add `FrappeCrmLeadClient` (`src/lib/frappe-crm/crm-lead-client.ts`) as a subclass of `ERPNextClient` (D1: reuses token auth, timeout and Frappe error mapping, so failures still surface as `ERPNextError`), and one switch, `resolveLeadCrmTarget()` (`src/lib/lead-pipeline/crm-target.ts`). It returns `"frappe-crm"` only when `process.env.LEAD_CRM_TARGET === "frappe-crm"`; unset or any other value means `"erpnext"` (D2). Production sets the var and `CRM_URL=https://crm.ethospower.ai` in `wrangler.jsonc`; credentials are the Worker secrets `CRM_API_KEY` / `CRM_API_SECRET`.

- Lead-by-email upsert: create with `status: New`, `source: Website`, `business_unit: ebatt`; on an existing lead update only `last_engagement_at` (D5, never overwrite a worked lead).
- CRM-only context (`source_site`, form, tool, stage, marketing consent and timestamp, project name) is written as one HTML-escaped timeline comment per write (D3), through `frappe.desk.form.utils.add_comment` (D7).
- `captureLeadAsync`: a comment failure does not fail the capture; it logs `lead_capture_crm_note_failed` with no PII (D4). On the licence route a comment failure is still 502 (the paragraph is the enquiry, ADR-036).
- The licence route selects its client inside the 503 `try` (`selectFiler`), so a missing credential stays 503 before any network call and a failing write stays 502. This differs from the spec's §4.7 snippet, which built the client inside the 502 path.
- Response keys keep their names: `CaptureResult.erpnext` and `/api/contact` `pipeline.erpnext` now mean "the CRM write" (D6).

We will not delete the ERPNext path. Rollback is one variable: set `LEAD_CRM_TARGET` to `erpnext` in `wrangler.jsonc` and redeploy (or `wrangler secret put LEAD_CRM_TARGET`).

## Consequences

### Positive

- Both lead writers switch in one deploy and revert with one variable and no code change.
- Every pre-existing ERPNext test passes unedited (vitest never sets the var); the licence route's T1-T9 are byte-identical.
- The admin alert copy names the target that failed.

### Negative

- **Delivery to crm.ethospower.ai is unproven.** No automated run writes to a production CRM (by design, spec §2.3). The deployed state was verified only up to the route (`POST .../enquiries` with `{}` returned 400 `validation_error`, not 503, so the CRM env vars resolve) and by a CI/preview probe that sees a 503 with no credentials (RA-FCRM 3/3). Whether the Sales User can create and comment on `CRM Lead` (risk R2) is proven only by the operator live check (spec §8.A steps 1-3), not yet performed at the time of writing.
- `enableERPNext: false` also disables CRM writes: the CRM branch sits after that flag check (R8). The flag is `true` in production.
- RA-579's **live** mode reads back from ERPNext and no longer applies while the target is the CRM.
- Context that ERPNext held as typed custom fields now lives in comment text, so it is not filterable in the CRM.
- `wrangler.jsonc` is a deploy-gate frozen path, so the switch needed an operator approval.

### Neutral

- Response keys still say `erpnext` (D6); a rename touches 5 routes and their tests and was deferred.
- The RA-FCRMa 503 cannot show which factory refused; a unit test covers branch selection.
- Leg `1700-ebatt-frappe-crm-lead-target-runtime.sh` was the next free number (spec said 1680; 1680 and 1690 were taken).

## Alternatives Considered

- **A separate fetch wrapper for the CRM.** Rejected: duplicates ~120 lines of tested error mapping (D1).
- **Default `frappe-crm` in code.** Rejected: rewrites ~40 ERPNext tests and removes the unset-means-old-behaviour guarantee (D2).
- **Custom fields on `CRM Lead`.** Rejected: needs CRM admin changes the owner did not request (D3).
- **`POST /api/resource/Comment`.** Rejected: needs `Comment` create permission the Sales User role may lack (D7).

## References

- Spec: `docs/agent-comms/EBATT-FRAPPE-CRM/SPEC.md`
- Plan: `docs/plans/EBATT-FRAPPE-CRM-implementation-plan.md`
- PRs: #1477 (sprint 1), #1481 (sprint 2), #1488 (sprint 3)
- Related: ADR-036 (licence enquiries), #1385 / EBATT-591 (CRM-failure alert)
