# ADR-032: `compileDesignPackage` and every link to it are withdrawn; Assemble project package replaces them

- **Status:** Accepted
- **Date:** 2026-10-01
- **Spec:** EBATT-551 — Withdraw `compileDesignPackage` and its deep links (D4); closes #1134 and #976 (program `zero-reentry-2026-09`, item P17)
- **Deciders:** spec author (decisions D-1..D-11), Planner/Builder per sprint, recorded by the Docs agent

## Context

`compileDesignPackage` read a `project_workflows` row that nothing creates and fell back to the user's
latest workflow from any project (`package-tools.ts`), so it could not succeed on a production path
(#1134). The product still sent users to it: five link constructors opened
`/ai-assistant?…&intent=design-package`, the starter prompt for that intent named the fixture
"Data Center Alpha" to every user (#976), and three system-prompt sections plus the RFQ tool's
description routed package requests to it. EBATT-547 (ADR-031) had already shipped the replacement,
`AssemblePackageButton` (`id="assemble-project-package"`). ADR-029 row H5 had deferred removal to an
unnamed "P19".

## Decision

We withdraw the tool, its deep links, its steering text and its chat card, in six independently
deployable sprints, and point every former link at `/projects/{id}#assemble-project-package`
(a URL fragment, so no server round trip). We do not rewrite the tool to read `project_contexts`, and
we do not keep the card as a history renderer. The boundary is D4: `generateInstallationDocs` and
`generateContainerLoadingPlan` still resolve a `project_workflows` row and are P18's.

Order mattered (D-6): Sprint 4 stopped the prompt advertising the tool one sprint before Sprint 5
unregistered it, so "advertised ⇒ registered" held in every deployed state. Sprint 6 deleted
`design-package-card.tsx` last; a stored `compileDesignPackage` result now renders through the existing
`ErrorCard` (error branch) or `GenericCard` (default) with no new branch (D-10).

## Consequences

- **Positive:** no UI or prompt path leads to a call that cannot succeed; the "Data Center Alpha" opener
  is gone; the paid placeholder-Pro-revision path (`DraftUpgradePlaceholderPDF` -> `/api/v1/packages/upgrade`,
  3 credits) is no longer reachable from resumed chat threads. `src/__tests__/ai/withdrawn-tool-tombstone.test.ts`
  fails if any registered tool description names a withdrawn tool, which `prompt-tool-coherence.test.ts`
  T9 cannot see.
- **Negative:** the three install/maint/SDS/cert checklist rows and the legacy Design Packages card
  lose their call to action (D-3, D-4); nothing replaces them until P18. A resumed thread with an old
  success result shows a generic card instead of the package card. The EBATT-530 runtime-probe floor
  drops 18 -> 17 inside the 530 probe (D-11).
- **Neutral / open:** `createPackageTools` keeps two unused positional parameters (`_`-prefixed, D-9) for P18
  to drop. A stale docblock at `src/app/design-packages/[packageId]/DesignPackageDetailClient.tsx:8` still
  names the deleted card (that path was do-not-edit). `RA-551L`, the billed live-model leg, was never
  exercised (no `ANTHROPIC_API_KEY` on the worker in any sprint).

## Alternatives Considered

- **Make the tool read `project_contexts`:** rejected; it would revive a second package path next to
  Assemble (ADR-031) and keep the id-namespace divergence of ADR-029 alive.
- **Keep `DesignPackageCard` to render stored results:** rejected (D-10); it keeps the paid placeholder
  upgrade reachable from resumed threads (EBATT-536).
- **Deep link by `?assemble=1`:** rejected (D-1); the page is `force-dynamic`, so a query string costs a
  server round trip and needs `router.replace` to clear.
- **One sprint for prompt, tool, registry and coherence test:** rejected (D-6); 14 files with a prompt
  rewrite, and the prompt would name a missing tool for a sprint if split the other way.

## References

- Spec: `docs/agent-comms/EBATT-551/SPEC.md` (authored at `ebatt-specs/v2-schema-first/EBATT-551.md`)
- Plan: `docs/plans/EBATT-551-implementation-plan.md`
- Audit: `docs/audits/project-context-package-tool-dispatch.md` §3, §7, §8 (left as written; a dated finding)
- Related ADRs: ADR-029 (row H5 resolved), ADR-031 (the replacement)
- Merged PRs: #1218, #1219, #1220, #1221, #1222, #1223
