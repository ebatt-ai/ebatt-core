# ADR-051: AI Tools and Agents Run in the Acting Organisation's Context

> **TL;DR** Every AI tool runs with the acting organisation's context; the ownership census gains an other-org probe; AI creates drafts but never sets confirmation or firmness; org API and MCP share one scope model.

| Field | Value |
|---|---|
| **Status** | Accepted (2026-10-11, owner; multi-tenancy master plan, decisions OD-1 … OD-33) |
| **Date** | 2026-10-11 |
| **Domain** | Architecture / AI |
| **Decision-makers** | Vanya (owner) |
| **Companion documents** | [03 §5](../docs/multi-tenancy/03-TARGET-ARCHITECTURE.md#5-ai-native-layer-p8), `src/lib/ai/tools/tool-ownership-registry.ts` (EBATT-530), `src/lib/ai/system-prompts.ts`, `.claude/rules/quality-gates.md` (Claim ↔ Effect) |

## Context

About 40 chat tools exist. EBATT-530's census classifies every id-like input and fails CI on an unchecked owned id, but only at user level; findings F1–F3 are open (`tool-ownership-registry.ts:165-168`, `:223-226`, `:233-236`). Tool factories default `tenantId` to `'ebatt'` (`src/lib/ai/tools/index.ts:125`). The assistant always introduces itself as eBatt's (`src/lib/ai/system-prompts.ts:19`). Tenants want their own agents to query the catalogue (H10).

## Decision

1. Every tool factory takes the `ActorContext`; no defaults.
2. The census adds an "owned by another org" probe for each owned id; F1–F3 close before org rollout.
3. The assistant persona comes from the Site.
4. Tools are exposed per capability (ADR-045).
5. AI may create **drafts** only. It cannot set confirmation, firmness, authorisation or engine-check state, and any AI text claiming an outcome must match stored state.
6. Org API clients with scopes; an MCP endpoint offers the same operations under the same scopes, with per-org rate limits and an audit log.
7. Retrieval (when built): a public index of T1+ documents plus per-org private namespaces; the acting org is always passed.

## Alternatives considered

- **Separate assistant per tenant.** Rejected: duplicates prompts and tools; persona is a prefix.
- **MCP with broader rights than the API.** Rejected: agents would bypass the API's rules.

## Consequences

- **Positive:** AI cannot cross orgs by construction; tenants' agents become first-class.
- **Negative:** every tool signature changes once.
- **Risks:** prompt injection through uploaded documents steering tools to other ids. Mitigation: org-scoped accessors make foreign ids unreadable regardless of prompt.

## Open detail (settled at spec authoring)

The scope list; MCP transport and auth; the retrieval store choice.
