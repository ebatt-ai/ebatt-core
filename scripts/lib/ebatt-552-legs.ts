/**
 * In-process legs RA-552c/d/e/g, the RA-552f0/f row counter and the `server-only` stub for the
 * EBATT-552 §8.A probe (scripts/verify-ebatt-552-d1-workflow-lane-retired-runtime.ts). Part of the
 * same §8.A artefact; no other caller (precedent scripts/lib/ebatt-551-registry-legs.ts).
 *   - RA-552c/d run the two deliverable tools as the owner on project P against the preview's
 *     LOCAL D1 through the read-only, recording `localEnv` (scripts/lib/ebatt-530-local-d1.ts),
 *     which refuses any mutating statement before it reaches D1.
 *   - RA-552e is the negative control: the same two calls as FIXTURE.nonOwnerUserId.
 *   - RA-552g reads the chat route's raw source and builds the factories the route spreads.
 *
 * SERVER-ONLY STUB. RA-552d reaches `await import('@/lib/logistics/containerizer')` and RA-552g
 * imports the tools barrel; both modules are `import 'server-only'`, which throws outside the
 * react-server condition (plain `npx tsx`). `stubServerOnly()` resolves ONLY the bare specifier
 * `server-only` to an empty module, in this probe process — the probe-side equivalent of the
 * `vi.mock("server-only", () => ({}))` the vitest suites use. It touches nothing in `src/`, the
 * Worker bundle or `guard:worker`; RA-552a proves the bundled route itself loads on workerd.
 * Every module that touches `server-only` is imported dynamically inside a leg, after the stub,
 * so an import failure FAILs that leg instead of crashing the probe with no PASS lines.
 */
import * as nodeModule from "node:module";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { localEnv, newLog, problems, runSql } from "./ebatt-530-local-d1";

/** The empty ES module `server-only` resolves to inside this probe process. */
const EMPTY_MODULE_URL = "data:text/javascript,export {};";
const ROUTE_SOURCE = "src/app/api/v1/ai/chat/route.ts";
/** RA-552g: substrings the route source must not contain (comments included). */
const BANNED_IN_ROUTE = ["body.workflowId", "includeWorkflow", "hasWorkflow"] as const;
/** RA-552g non-vacuity floor: the authed core + project tier builds 40 tools at Sprint 5. */
const MIN_AUTHED_TOOLS = 40;
const REQUIRED_AUTHED_TOOL = "manageDocumentRegister";
const INSTALL_DOCS = ["installation_checklist", "maintenance_schedule"];
/** RA-552b's snapshot is `${manufacturer} ${model}` = "RA" + "RA552 Block". */
const EXPECTED_BATTERY_MODEL = "RA RA552 Block";
/** RA-552b's selectedBattery.quantity. */
const EXPECTED_BATTERIES = 54;
const NOT_FOUND = "Project not found";
/** A stub env: the factories read env only at execute time (RA-551h precedent). */
const STUB_ENV = { DB: {} } as never;

type Json = Record<string, unknown>;
type ResolveHook = (
  specifier: string,
  context: unknown,
  next: (specifier: string, context: unknown) => unknown,
) => unknown;
type RegisterHooks = (hooks: { resolve: ResolveHook }) => unknown;

/**
 * Maps the bare `server-only` specifier to an empty module for the rest of this process.
 * Uses the synchronous in-thread `module.registerHooks` (Node >= 22.15; CI runs Node 22), which
 * chains with tsx's own loader. @types/node 20 does not declare it, hence the narrow cast.
 */
export function stubServerOnly(): void {
  const registerHooks = (nodeModule as unknown as { registerHooks?: RegisterHooks }).registerHooks;
  if (typeof registerHooks !== "function") {
    throw new Error(`node:module registerHooks is unavailable on Node ${process.version} (needs >= 22.15)`);
  }
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "server-only") return { url: EMPTY_MODULE_URL, shortCircuit: true };
      return next(specifier, context);
    },
  });
}

/** RA-552f0/f: rows in the legacy project_workflows table, read from the preview's local D1. */
export function countWorkflows(): number {
  const n = Number(runSql("SELECT COUNT(*) AS n FROM project_workflows")[0]?.n);
  if (!Number.isFinite(n)) throw new Error("COUNT(*) on project_workflows returned no number");
  return n;
}

type DeliverableTools = ReturnType<typeof import("../../src/lib/ai/tools/deliverable-tools").createDeliverableTools>;
type Exec = (input: Json) => Promise<Json>;

/** Runs one deliverable tool's execute against the read-only local D1 as `userId`. */
async function runDeliverable(
  name: keyof DeliverableTools,
  userId: string,
  input: Json,
): Promise<{ out: Json; issues: string[] }> {
  const { createDeliverableTools } = await import("../../src/lib/ai/tools/deliverable-tools");
  const log = newLog();
  const execute = createDeliverableTools(localEnv(log), userId)[name].execute as unknown as Exec;
  const out = await execute(input);
  return { out, issues: problems(log) };
}

const show = (value: unknown): string => JSON.stringify(value);

/** RA-552c: generateInstallationDocs as the owner, from project_contexts only. */
export async function installLeg(P: string, ownerId: string): Promise<[boolean, string]> {
  const { out, issues } = await runDeliverable("generateInstallationDocs", ownerId, { projectId: P });
  const ok = out.projectId === P && isDeepStrictEqual(out.documentsReady, INSTALL_DOCS)
    && out.batteryModel === EXPECTED_BATTERY_MODEL && out.targetDocType === "INSTALL" && issues.length === 0;
  return [ok, `projectId match ${out.projectId === P}; documentsReady ${show(out.documentsReady)}; batteryModel `
    + `${show(out.batteryModel)}; targetDocType ${show(out.targetDocType)}; error ${show(out.error)}; problems ${show(issues)}`];
}

/** RA-552d: generateContainerLoadingPlan as the owner (reaches the server-only containerizer). */
export async function containerLeg(P: string, ownerId: string): Promise<[boolean, string]> {
  const { out, issues } = await runDeliverable("generateContainerLoadingPlan", ownerId, { projectId: P, palletType: "EUR" });
  const containers = Number(out.containersRequired);
  const ok = out.projectId === P && out.totalBatteriesLoaded === EXPECTED_BATTERIES && containers >= 1
    && out.targetDocType === "CONTAINER" && issues.length === 0;
  return [ok, `projectId match ${out.projectId === P}; totalBatteriesLoaded ${show(out.totalBatteriesLoaded)}; `
    + `containersRequired ${show(out.containersRequired)}; targetDocType ${show(out.targetDocType)}; `
    + `error ${show(out.error)}; problems ${show(issues)}`];
}

/** RA-552e: the same two calls as a same-tenant non-owner each answer the one not-found value. */
export async function nonOwnerLeg(P: string, nonOwnerId: string): Promise<[boolean, string]> {
  const expected = { error: NOT_FOUND, projectId: P };
  const install = await runDeliverable("generateInstallationDocs", nonOwnerId, { projectId: P });
  const container = await runDeliverable("generateContainerLoadingPlan", nonOwnerId, { projectId: P, palletType: "EUR" });
  const ok = isDeepStrictEqual(install.out, expected) && isDeepStrictEqual(container.out, expected)
    && install.issues.length === 0 && container.issues.length === 0;
  const redact = (o: Json): string => show(o).split(P).join("<P>");
  return [ok, `install ${redact(install.out)}; container ${redact(container.out)}; `
    + `problems ${show([...install.issues, ...container.issues])}`];
}

/** RA-552g: route source + the factories it spreads carry no workflow lane. */
export async function registryLeg(): Promise<[boolean, string]> {
  const source = readFileSync(resolve(process.cwd(), ROUTE_SOURCE), "utf8");
  const banned = BANNED_IN_ROUTE.filter((s) => source.includes(s));

  const { createAllTools, WORKFLOW_TIER_TOOL_NAMES } = await import("../../src/lib/ai/tools");
  const { createDeliverableTools } = await import("../../src/lib/ai/tools/deliverable-tools");
  const { collectIdKeys } = await import("../../src/lib/ai/tools/tool-ownership-registry");
  const authed = createAllTools(STUB_ENV, { userId: "u", tenantId: "ebatt", actor: null }, { includeProject: true });
  const anon = createAllTools(STUB_ENV, { userId: "", tenantId: "ebatt", actor: null }, { includeProject: false });
  const deliverable = createDeliverableTools(STUB_ENV, "u");

  const tier = new Set<string>(WORKFLOW_TIER_TOOL_NAMES);
  const tierInMaps = [...Object.keys(authed), ...Object.keys(anon)].filter((n) => tier.has(n));
  const maps: Array<Record<string, { inputSchema?: unknown }>> = [authed, anon, deliverable];
  const withWorkflowId = maps.flatMap((m) => Object.entries(m))
    .filter(([, t]) => collectIdKeys(t.inputSchema).some((k) => k.key === "workflowId"))
    .map(([name]) => name);
  const keysOf = (name: keyof typeof deliverable): string[] => collectIdKeys(deliverable[name].inputSchema).map((k) => k.key);
  const controls = {
    authedCount: Object.keys(authed).length >= MIN_AUTHED_TOOLS,
    hasManageDocumentRegister: REQUIRED_AUTHED_TOOL in authed,
    installTakesProjectId: keysOf("generateInstallationDocs").includes("projectId"),
    containerTakesProjectId: keysOf("generateContainerLoadingPlan").includes("projectId"),
  };
  const ok = banned.length === 0 && tierInMaps.length === 0 && withWorkflowId.length === 0
    && Object.values(controls).every(Boolean);
  return [ok, `route banned substrings ${show(banned)}; workflow-tier tools in maps ${show(tierInMaps)}; `
    + `tools with a workflowId key ${show(withWorkflowId)}; authed ${Object.keys(authed).length} tools, `
    + `anon ${Object.keys(anon).length}; controls ${show(controls)}`];
}
