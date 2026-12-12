/**
 * Tool ownership registry: how a tool added later fails closed (EBATT-530, PRD AC#5).
 *
 * Read by src/__tests__/ai/tools/tool-ownership-census.test.ts, …/tool-ownership-fails-closed.test.ts
 * and scripts/verify-ebatt-530-tool-ownership-registry-runtime.ts. No Worker module imports it.
 *
 * THE RULE. Every id-like input key of every chat tool is classified below. A tool with an OWNED
 * id key is in OWNERSHIP_PROBES, whose probes run against a world where the row exists but belongs
 * to someone else, or in OWNERSHIP_EXEMPT with a justification citing file:line. A tool added later
 * with a projectId and no check is red in CI: "not covered" if nobody listed it, "probe failed" if
 * somebody did.
 *
 * `openFinding` marks a probe that FAILS today because of a recorded defect (EBATT-530 §2.6). The
 * test asserts it still fails, so fixing the defect forces deleting the field in the same PR.
 * Never add one to make a new tool green: that is a programme-level finding for the operator.
 *
 * tool-ownership-fails-closed.test.ts runs every probe below (FC1 unpinned, FC2 pinned, FC4 count);
 * the verify-…-runtime.ts script re-runs the runtime-eligible subset against real local D1 (§8.A).
 */
import { z } from "zod";

/** Id-like key names that always name a row some user owns (EBATT-530 §2.5). */
export const OWNED_ID_KEYS: ReadonlySet<string> = new Set([
  "projectId", "workflowId", "docId", "docIds", "docRegisterId", "parentDocRegisterId",
  "versionId", "partyId", "rfiId", "uploadId", "quoteId", "quoteRequestId", "simulationId", "r2Key",
]);

/** Id-like key names that never name an owned row, with evidence. */
export const UNOWNED_ID_KEYS: Readonly<Record<string, string>> = {
  batteryId: "battery catalog row, tenant reference data (calculation-tools.ts:182, workflow-project-tools.ts:88)",
  regionId: "enum of regional cost presets (cost-analysis-tools.ts:66)",
  deliveryLocationId: "enum over DELIVERY_LOCATION_IDS constants (dc-system-tools.ts:75)",
  topologyId: "hybrid topology number 1-4, not a row (quotes/schemas.ts:189, reached via generateQuoteRequest.sourceData)",
};

/** `id`/`ids`/`key`/`keys` mean different things per tool, so they are classified per TOOL. */
export const UNOWNED_GENERIC_ID_TOOLS: Readonly<Record<string, string>> = {
  getBatteryDetail: "`id` is a battery catalog id (battery-tools.ts:212)",
  compareBatteries: "`ids` are battery catalog ids (battery-tools.ts:242)",
  calculateH2Zones: "`ventilationPorts[].id` is a model-authored port label (calculation-tools.ts:265)",
  requestStructuredInput: "`fields[].id` is a model-authored form-field label (input-tools.ts:26)",
  suggestNextActions: "action `id` is a model-authored label (action-tools.ts:15)",
};

const GENERIC_ID_KEYS: ReadonlySet<string> = new Set(["id", "ids", "key", "keys"]);

/** True for `id`/`ids`/`key`/`keys`, camelCase `…Id(s)`/`…Key(s)` and snake_case `…_id(s)`/`…_key(s)`. */
export function isIdLikeKey(key: string): boolean {
  return GENERIC_ID_KEYS.has(key) || /[a-z0-9](Id|Ids|Key|Keys)$/.test(key) || /_(id|ids|key|keys)$/.test(key);
}

/** One id-like key found by collectIdKeys: its dotted path (arrays as `[]`, records as `*`) and its name. */
export interface IdKey { path: string; key: string }

const LEAF_KINDS = [
  z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodEnum,
  z.ZodLiteral, z.ZodUnknown, z.ZodAny, z.ZodDate, z.ZodNull,
] as const;

/** `items.` → `items[].`: a container marker attaches to the key it follows, without a dot. */
function containerPath(path: string, marker: "[]" | "*"): string {
  return `${path.replace(/\.$/, "")}${marker}.`;
}

/** The `_def` keys effectInner reads: zod 3 and zod 4 name them differently. */
interface EffectDef { typeName?: unknown; type?: unknown; schema?: unknown; in?: unknown; out?: unknown }

/**
 * The schema a refine/transform/preprocess wrapper hides, or undefined when `schema` is not one.
 * zod 3 wraps all three in ZodEffects (`_def.schema`). zod 4 keeps a refine on the schema itself and
 * wraps a transform or a preprocess in a pipe: `.transform()` is in=schema, out=transform;
 * `z.preprocess()` is in=transform, out=schema.
 */
export function effectInner(schema: unknown): unknown {
  const def = (schema as { _def?: EffectDef } | null)?._def;
  if (def?.typeName === "ZodEffects") return def.schema;
  if (def?.type !== "pipe") return undefined;
  const source = (def.in as { _def?: EffectDef } | undefined)?._def;
  return source?.type === "transform" ? def.out : def.in;
}

/**
 * Every id-like key in a zod schema, at any depth. THROWS on a node kind it does not know, so a new
 * wrapper cannot hide a key (declaredKeys in design-life-not-model-callable.test.ts returns [] there;
 * that is safe for its purpose and unsafe for this one).
 */
export function collectIdKeys(schema: unknown, path = ""): IdKey[] {
  if (schema instanceof z.ZodObject) {
    return Object.entries(schema.shape as Record<string, unknown>).flatMap(([key, child]) => [
      ...(isIdLikeKey(key) ? [{ path: `${path}${key}`, key }] : []),
      ...collectIdKeys(child, `${path}${key}.`),
    ]);
  }
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) return collectIdKeys(schema.unwrap(), path);
  if (schema instanceof z.ZodDefault) return collectIdKeys(schema._def.innerType, path);
  const inner = effectInner(schema);
  if (inner !== undefined) return collectIdKeys(inner, path);
  if (schema instanceof z.ZodArray) return collectIdKeys(schema.element, containerPath(path, "[]"));
  if (schema instanceof z.ZodRecord) return collectIdKeys(schema._def.valueType, containerPath(path, "*"));
  if (schema instanceof z.ZodUnion || schema instanceof z.ZodDiscriminatedUnion) {
    return (schema.options as unknown[]).flatMap((option) => collectIdKeys(option, path));
  }
  if (LEAF_KINDS.some((Kind) => schema instanceof Kind)) return [];
  const kind = (schema as { constructor?: { name?: string } } | null)?.constructor?.name ?? typeof schema;
  throw new Error(`collectIdKeys: unhandled zod node ${kind} at "${path}" — extend the walker, never skip the tool`);
}

/** The subset of collectIdKeys whose key name is in OWNED_ID_KEYS. */
export function ownedIdKeys(schema: unknown): IdKey[] {
  return collectIdKeys(schema).filter((k) => OWNED_ID_KEYS.has(k.key));
}

type ToolLike = { inputSchema: unknown };

/** `tool.path` for every id-like key nothing above classifies. Generic keys are covered by an owned key's probe. */
export function unclassifiedIdKeys(tools: Readonly<Record<string, ToolLike>>): string[] {
  return Object.entries(tools).flatMap(([name, t]) => {
    const keys = collectIdKeys(t.inputSchema);
    const hasOwned = keys.some((k) => OWNED_ID_KEYS.has(k.key));
    return keys
      .filter((k) =>
        GENERIC_ID_KEYS.has(k.key)
          ? !hasOwned && !(name in UNOWNED_GENERIC_ID_TOOLS)
          : !OWNED_ID_KEYS.has(k.key) && !(k.key in UNOWNED_ID_KEYS),
      )
      .map((k) => `${name}.${k.path}`);
  });
}

// ---- Sprint 3 additions --------------------------------------------------------------------

/** The table whose ownership row decides access (EBATT-530 §2.4; P14's divergence, per tool). */
export type OwnershipTable =
  | "project_contexts" | "project_workflows" | "workflows" | "doc_register"
  | "quote_requests" | "project_document_uploads" | "hybrid_simulations";

/** One id per kind a probe can name. vitest passes synthetic UUIDs; §8.A passes seeded ones. */
export interface ProbeIds {
  project_contexts: string; project_workflows: string; workflows: string;
  doc_register: string; doc_versions: string; parties: string; rfis: string;
  quote_requests: string; project_document_uploads: string; hybrid_simulations: string;
  r2_key: string;
}

export interface OwnershipProbe {
  /** Must parse against the tool's own inputSchema (census C11). */
  input: (ids: ProbeIds) => Record<string, unknown>;
  /** Present ONLY while a recorded defect makes this probe fail. Must cite file:line (C13). */
  openFinding?: string;
}

export interface ProbedTool {
  resolvesIn: OwnershipTable;
  probes: readonly OwnershipProbe[];
}

const one = (resolvesIn: OwnershipTable, input: OwnershipProbe["input"]): ProbedTool => ({
  resolvesIn,
  probes: [{ input }],
});
const byWorkflowId = (t: "project_workflows" | "workflows"): ProbedTool => one(t, (i) => ({ workflowId: i[t] }));

export const OWNERSHIP_PROBES: Readonly<Record<string, ProbedTool>> = {
  // --- project_contexts: verifyProjectContextOwnership (comms tools via src/lib/comms/project-gate.ts, EBATT-781) ---
  manageDocumentRegister: {
    resolvesIn: "project_contexts",
    probes: [
      { input: (i) => ({ projectId: i.project_contexts, action: "list" }) },
      { input: (i) => ({ projectId: i.project_contexts, action: "transition", docId: i.doc_register, targetStatus: "S1" }) },
      { input: (i) => ({ projectId: i.project_contexts, action: "verify_chain" }) },
    ],
  },
  searchProjectDocuments: one("project_contexts", (i) => ({ projectId: i.project_contexts })),
  saveDeliverableToRegister: one("project_contexts", (i) => ({
    projectId: i.project_contexts, pdfBase64: "JVBERi0xLjQK", docType: "FLOOR",
  })),
  generateInstallationDocs: one("project_contexts", (i) => ({ projectId: i.project_contexts })),
  generateContainerLoadingPlan: one("project_contexts", (i) => ({ projectId: i.project_contexts })),
  generateQuoteRequest: {
    resolvesIn: "project_contexts",
    probes: [{
      input: (i) => ({ sourceType: "manual", sourceData: { calculationType: "manual" }, projectId: i.project_contexts }),
    }],
  },
  createTransmittal: one("project_contexts", (i) => ({
    projectId: i.project_contexts, subject: "EBATT-530 probe", purposeCode: "IFI",
    items: [{ versionId: i.doc_versions, requiredAction: "INFORMATION" }],
    recipients: [{ partyId: i.parties, deliveryMethod: "PORTAL" }],
  })),
  manageRFI: {
    resolvesIn: "project_contexts",
    probes: [
      { input: (i) => ({ projectId: i.project_contexts, action: "create", title: "EBATT-530 probe",
          links: [{ versionId: i.doc_versions, linkType: "REFERENCE" }] }) },
      { input: (i) => ({ projectId: i.project_contexts, action: "list" }) },
      { input: (i) => ({ projectId: i.project_contexts, action: "transition", rfiId: i.rfis, newStatus: "CLOSED" }) },
    ],
  },
  // --- project_workflows ---
  getProjectFact: one("project_workflows", (i) => ({ projectId: i.project_workflows, key: "sizing.required_capacity_ah" })),
  listProjectFacts: one("project_workflows", (i) => ({ projectId: i.project_workflows })),
  getProjectSummary: one("project_workflows", (i) => ({ projectId: i.project_workflows })),
  executeWorkflowSizing: byWorkflowId("project_workflows"),
  executeWorkflowSpatial: byWorkflowId("project_workflows"),
  executeWorkflowFloorPlan: byWorkflowId("project_workflows"),
  executeWorkflowSld: byWorkflowId("project_workflows"),
  executeWorkflow3d: byWorkflowId("project_workflows"),
  executeWorkflowRfq: byWorkflowId("project_workflows"),
  executeWorkflowRisk: byWorkflowId("project_workflows"),
  executeWorkflowLogistics: one("project_workflows", (i) => ({
    workflowId: i.project_workflows, originCountry: "China", destinationCountry: "New Zealand",
  })),
  updateWorkflowProgress: one("project_workflows", (i) => ({ workflowId: i.project_workflows, step: "sizing", status: "complete" })),
  // --- workflows (0006): denyWorkflow → verifyWorkflowProjectOwnership ---
  submitLoadProfile: one("workflows", (i) => ({
    workflowId: i.workflows, ambientTemperatureC: 25, designAutonomyMinutes: 60,
    loads: [{ name: "EBATT-530 probe", powerWatts: 100, durationMinutes: 60, priority: 1 }],
  })),
  runIEEE485Calculation: byWorkflowId("workflows"),
  searchBatteryOptions: byWorkflowId("workflows"),
  generateSpatialLayout: one("workflows", (i) => ({ workflowId: i.workflows, roomLength: 5, roomWidth: 4, roomHeight: 3 })),
  calculateVentilation: byWorkflowId("workflows"),
  requestPhaseApproval: byWorkflowId("workflows"),
  generateDeliverables: byWorkflowId("workflows"),
  // --- secondary ids resolved to an owner ---
  readExpertAdvice: one("doc_register", (i) => ({ docRegisterId: i.doc_register })),
  matchManufacturers: one("quote_requests", (i) => ({ quoteRequestId: i.quote_requests })),
  getQuoteStatus: one("quote_requests", (i) => ({ quoteId: i.quote_requests })),
  compareQuoteResponses: one("quote_requests", (i) => ({ quoteId: i.quote_requests })),
  interpretProjectDocument: one("project_document_uploads", (i) => ({ uploadId: i.project_document_uploads })),
  retryDocumentExtraction: one("project_document_uploads", (i) => ({ uploadId: i.project_document_uploads })),
  extractUserBatteryData: {
    resolvesIn: "project_document_uploads",
    probes: [
      { input: (i) => ({ uploadId: i.project_document_uploads }) },
      { input: (i) => ({ r2Key: i.r2_key }) },
    ],
  },
  estimateSystemCost: {
    resolvesIn: "hybrid_simulations",
    probes: [{
      input: (i) => ({ simulationId: i.hybrid_simulations }),
      openFinding:
        "F2 (EBATT-530 §2.6): 'You do not own this simulation.' vs 'Simulation not found…' is an AC#2 " +
        "oracle, and `if (userId && …)` skips the check without a userId (cost-analysis-tools.ts:96, :102, :104)",
    }],
  },
};

/** Tools with an owned id that are NOT probed. Each reason must cite file:line (census C13). */
export const OWNERSHIP_EXEMPT: Readonly<Record<string, string>> = {
  generateProjectPackage:
    "reads and writes nothing; it formats a URL (package-tools.ts:118). Its handlers gate on " +
    "verifyProjectContextOwnership before any read: packages/download/route.ts:79, :114, :159 and " +
    "packages/closeout/route.ts:86",
};

/** Owned-id tools with neither entry; entries naming no such tool; tools in both. */
export function coverageGaps(tools: Readonly<Record<string, ToolLike>>): {
  uncovered: string[]; stale: string[]; doubled: string[];
} {
  const owning = new Set(Object.entries(tools).filter(([, t]) => ownedIdKeys(t.inputSchema).length > 0).map(([n]) => n));
  const listed = [...Object.keys(OWNERSHIP_PROBES), ...Object.keys(OWNERSHIP_EXEMPT)];
  return {
    uncovered: [...owning].filter((n) => !(n in OWNERSHIP_PROBES) && !(n in OWNERSHIP_EXEMPT)),
    stale: listed.filter((n) => !owning.has(n)),
    doubled: Object.keys(OWNERSHIP_PROBES).filter((n) => n in OWNERSHIP_EXEMPT),
  };
}
