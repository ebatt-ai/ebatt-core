# ADR-033: Chat tools take the project id only; the workflow tier is retired from every chat lane

- **Status:** Accepted
- **Date:** 2026-10-01
- **Spec:** EBATT-552 — Finish D1: no workflow ids in chat tools, no new `project_workflows` rows (program `zero-reentry-2026-09`, item P18; issue #961 referenced by the spec as source, not closed)
- **Deciders:** spec author (decisions A-E), Planner/Builder per sprint, recorded by the Docs agent

## Context

PRD decision D1 says `project_contexts` is the only project id and `project_workflows` is read-only legacy.
Before this spec the chat route still read `body.workflowId` and, for an owned id, registered 18 workflow-tier
tools, prepended a `project_workflows` header and swapped in a workflow-phase system prompt. One of those
tools, `runProjectWorkflow`, was the only chat-reachable caller of `INSERT INTO project_workflows`. Two tools on
the project gate, `generateInstallationDocs` and `generateContainerLoadingPlan`, took a `workflowId` or fell back
to the caller's most recent workflow, so in a project chat they built documents from a legacy row unrelated to
the open project. The production transport sent `projectId` only, so no browser session reached the tier; the
exposure was any authenticated non-browser caller holding an owned `project_workflows` id.

## Decision

We re-key both deliverable tools to a required `projectId` (decision A) read through
`getProjectContext(db, projectId, userId)`; `generateContainerLoadingPlan` computes the load from the project's
selected battery snapshot (decision B). We move the two workflow-tool factories behind `createAllTools`'
`includeWorkflow` flag and flip its default to `false` (C), then stop the route reading `body.workflowId` at all
(D): an ignored id opens nothing, keys nothing and is echoed nowhere. We delete `WORKFLOW_PHASE_PROMPT_SEGMENT`
and `BATTERY_ASSISTANT_PROMPT_WITH_WORKFLOW_PHASES`. `checkActiveWorkflow` stays as a legacy reader (E).
We do not delete the retired tool modules in this spec; the boundary is "no chat lane can register a tool that
takes a workflow id or inserts a `project_workflows` row".

Six sprints, each deployed on its own: 1 and 2 re-key the deliverable tools, 3 rewrites the base prompt,
4 gates the tier behind the default-off flag, 5 closes the lane and adds the spec-level runtime probe, 6 deletes
the prompt segment and its readers.

## Consequences

- **Positive:** chat tools that accept a workflow id go from 18 to 0 in any lane; no chat path inserts a
  `project_workflows` row; the route reads one id; install docs and the container plan now describe the open
  project.
- **Negative:** a non-browser caller that sent an owned `workflowId` loses the workflow tier silently (no 404,
  by decision D). The modules, `includeWorkflow` (still 20 occurrences in `src/` at close), 16 ownership probes
  and their tests remain as dead-but-registered-in-tests code. The EBATT-518 `gateChatLanes` workflow branch is
  still exercised by RA-518e/f/g/j.
- **Neutral / open:** (1) the spec §9.2 operator log check (`ai_tools_registered` with `hasWorkflow:true`,
  `chat_lane_refused` with `lane:"workflowId"`) was never recorded in any deployer handoff and cannot be run
  from the repo. (2) Five project-tier tools (`getProjectFact`, `listProjectFacts`, `getProjectSummary`,
  `createTransmittal`, `manageRFI`) still take an id that resolves in the `project_workflows` namespace; RFIs and
  transmittals carry FKs to it, so this needs its own data-migration item (see ADR-029). (3) Proposed follow-up
  P20, "delete the retired workflow tier", spec §9.4, about 3-4 sprints.

## Alternatives Considered

- **Close over the route's gated `projectId` instead of a tool input (A).** Rejected: `saveDeliverableToRegister`
  already takes `projectId` as input and the model already holds the id from the `ACTIVE PROJECT CONTEXT`
  preamble; the factory signature and four call sites stay unchanged.
- **Stateless container tool taking dimensions from the model, or withdrawing it (B).** Rejected: the selected
  battery snapshot already carries `dimensionsMm`, `weightKg` and `quantity`.
- **Delete the tier modules in the same sprint the route stops spreading them (C).** Rejected: about 20 file
  changes, 8-9 sprints, over the 6-sprint limit.
- **Keep reading `workflowId` so the gate can still 404 an unowned id (D).** Rejected: nothing is opened, so
  there is nothing to refuse. This matches how client-sent `stageStatuses` are handled.

## References

- Spec: `docs/agent-comms/EBATT-552/SPEC.md`
- Plan: `docs/plans/EBATT-552-implementation-plan.md`
- PRs: #1225, #1226, #1227, #1228, #1229, #1230
- Related ADRs: ADR-029 (project id namespaces), ADR-032 (withdraw `compileDesignPackage`)
- Runtime probe: `scripts/verify-ebatt-552-d1-workflow-lane-retired-runtime.ts`, leg `.github/ra-legs/1270-ebatt-552-d1-workflow-lane-retired-runtime.sh`
