# ADR-061 — Interview Capture: One Answer Store, a Gate Inside the Send, and a Separate Interview Route

> **TL;DR** Validation-interview answers are stored in D1 per respondent and per stable question
> id, readable by operator staff only. No invitation can be sent until the owner has confirmed its
> cohort's launch gate, and that test lives inside the SQL write that claims the invitation. The AI
> interviewer is its own route with a server-held transcript and one tool that copies the
> respondent's own messages into an answer.
>
> **Proposed, not yet accepted by the owner.** The IC_S1 Docs stage moved this record from
> `docs/prds/EBATT-INTERVIEW-CAPTURE-ADR-DRAFT-2026-11-14.md` into `adr/` as ADR-061 on 2026-11-14
> and regenerated `src/lib/marketing/generated-adr-content.ts`; the status stays **Proposed** until
> the owner rules on it. It was drafted from owner decisions S-1 to S-8 and OD-40 of 2026-11-14.

| Field                   | Value |
| ----------------------- | ----- |
| **Status**              | Proposed |
| **Date**                | 2026-11-14 |
| **Domain**              | Architecture / Research instrument / Privacy |
| **Decision-makers**     | Owner decisions S-1 to S-8 and OD-40 of 2026-11-14 |
| **Companion documents** | [PRD](../docs/prds/EBATT-INTERVIEW-CAPTURE-PRD-2026-11-14.md), [01 §5](../docs/multi-tenancy/01-TENANT-ARCHETYPES.md), [06 OD-35](../docs/multi-tenancy/06-OWNER-DECISIONS.md), [09 §2](../docs/multi-tenancy/09-PLAN-REVIEW-2026-11-13.md), [EBATT-701 spec](../docs/agent-comms/EBATT-701/SPEC.md) |

## Context

The plan review of 2026-11-13 found 30 users, 2 quote requests and no recorded interview, and OD-35
stopped new programmes until two interviews against Guide A3 or A4 exist. The guides were there.
They sat in a document as numbered lists, with hypothesis tags printed inline on four questions,
and the only in-product channel for a visitor's words was a feedback panel that files GitHub issues
carrying the reporter's email and a public screenshot; the assistant, for its part, keeps a
transcript only for a signed-in chat with a project, trusts a message array supplied by the client
and may hand the conversation to a smaller model. None of that will hold a commercially sensitive
answer.

## Decisions

1. **One store, keyed by stable question id.** An answer is (response, question id, question
   revision, the respondent's own words). Ids are never renumbered; a guide's question set is
   versioned, and a response pins the version it started on.
2. **The question bank is content in the repository, not rows.** Hypothesis tags sit in a
   `server-only` module that no respondent route and no model prompt reads.
3. **Gate state is derived, and the gate test is inside the write.** A cohort is confirmed while
   an unrevoked confirmation row matches the current checklist and consent versions. The UPDATE
   that claims an invitation for sending carries that test, the email function accepts only a
   claimed invitation, and a test asserts a single email sender in the module.
4. **Respondents sign in.** A respondent is the signed-in user whose verified email matches a sent
   invitation. No invitation token exists, and no auth file changes.
5. **The AI interviewer is a separate route.** The server holds the transcript and builds the
   model's messages. Code computes which questions remain and decides completion. One tool names
   a question and the respondent's message numbers; code copies those messages' text.
6. **Withdrawal deletes.** Answers, transcript, uploads, consents, and the operator's review and
   verdict rows for that response are removed; the respondent row becomes a tombstone.
7. **Artefacts reuse `PROJECT_DOCS`** under their own prefix, never the content-addressed key.
8. **Operator-only reads.** Every read of interview data goes through `requirePlatformRole` and
   requires a session.

## Alternatives rejected

- **A one-tap invitation link with no account.** Less friction on a phone; rejected by the owner
  (S-8) because the respondent would never enter the product.
- **An interview mode of the existing assistant.** It would inherit client-supplied history,
  compaction through the model provider, model routing and the product's tools.
- **Reusing `org_invitations`.** They grant membership of an organisation, which a respondent
  must not receive.
- **The question bank in D1.** Every wording fix would need an owner-gated migration.
- **A dedicated R2 bucket.** Cleaner separation, at the cost of a `wrangler.jsonc` park.

## Consequences

- Changing a checklist or the consent text un-confirms every cohort until the owner confirms again.
- Changing the role-and-sector table is a deploy, because the config document is mirrored in code.
- An invited respondent who signs up is recorded as a CRM contact by the existing signup route.
  The consent notice says so; keeping them out would mean editing a frozen auth path.
- Withdrawal removes the owner's verdict rows for that response. The evidence tally recomputes;
  decisions already recorded in `06-OWNER-DECISIONS.md` stand on the owner's own record.
- No CI leg can prove a model turn, so the interviewer's Runtime Acceptance asserts the write
  path, the refusal paths and the fallback, and never the model's behaviour.
