/**
 * The union of every tool the chat route can register (EBATT-530).
 *
 * Mirrors the AUTHED branch of src/app/api/v1/ai/chat/route.ts (its createAllTools call) with EVERY gate open:
 * createAllTools with both tiers, plus each route-level factory. Census C2 diffs ROUTE_FACTORIES
 * against the factories route.ts actually calls, in both directions, so this mirror cannot drift
 * the way a hand-copied list does. wrapToolsWithPerTurnCache (applied in route.ts) is omitted: it rewraps
 * two vendor-match execute bodies, which take no owned id, and leaves keys and schemas alone.
 */
import { createAllTools } from "@/lib/ai/tools";
import { createSaveDeliverableTool } from "@/lib/ai/tools/save-deliverable-tool";
import { createQuoteTools } from "@/lib/ai/tools/quote-tools";
import { createQuoteStatusTools } from "@/lib/ai/tools/quote-status-tools";
import { createComparisonTools } from "@/lib/ai/tools/comparison-tools";
import { createVendorMatchTools } from "@/lib/ai/tools/vendor-match-tools";
import { createUserBatteryTools } from "@/lib/ai/tools/user-battery-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import { createWorkflowResumeTools } from "@/lib/ai/tools/workflow-resume-tools";
import { createPackageTools } from "@/lib/ai/tools/package-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import { createDeliverableTools } from "@/lib/ai/tools/deliverable-tools";
import type { AIEnv } from "@/lib/ai/provider";
import type { ProbeIds } from "@/lib/ai/tools/tool-ownership-registry";
import type { AuthedToolActor } from "@/lib/ai/tools/tool-actor";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { CENSUS_ACTING_ORG } from "./two-world"; // runtime constant; two-world imports only a *type* from here

export const CENSUS_TENANT = "ebatt";
/** Stands in for the route's projectId closure, which EBATT-518 gates before any factory runs. */
export const CENSUS_ROUTE_PROJECT = "530e0000-0000-4000-8000-000000000000";

/** A11: the ActorContext every converted factory receives from this map. */
export const CENSUS_ACTOR: ActorContext = {
  org: { id: CENSUS_ACTING_ORG, slug: "census-mine", kind: "business", name: "Census" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

/** The ToolActor this map hands a converted factory: non-null `actor`, unlike testActor (A11). */
const censusActor = (userId: string): AuthedToolActor => ({ userId, tenantId: CENSUS_TENANT, actor: CENSUS_ACTOR });

export interface ChatTool {
  inputSchema: unknown;
  execute?: (input: unknown, options: { toolCallId: string; messages: unknown[] }) => unknown;
}

type RouteFactory = (env: AIEnv, userId: string) => Record<string, unknown>;

/** Every factory route.ts spreads that createAllTools does not, keyed by the factory's own name. */
export const ROUTE_FACTORIES: Readonly<Record<string, RouteFactory>> = {
  createSaveDeliverableTool: (env, u) => createSaveDeliverableTool(env, censusActor(u)),
  createQuoteTools: (env, u) => createQuoteTools(env, censusActor(u), CENSUS_ROUTE_PROJECT),
  createQuoteStatusTools: (env, u) => createQuoteStatusTools(env, u),
  createComparisonTools: (env, u) => createComparisonTools(env, u),
  createVendorMatchTools: (env) => createVendorMatchTools(env),
  createUserBatteryTools: (env, u) => createUserBatteryTools(env, u),
  createRecommendationTools: (env, u) => createRecommendationTools(env, censusActor(u)),
  createWorkflowResumeTools: (env, u) => createWorkflowResumeTools(env, u),
  createPackageTools: (env, u) => createPackageTools(env, censusActor(u), CENSUS_ROUTE_PROJECT),
  createDesignTools: (env, u) => createDesignTools(env, censusActor(u), CENSUS_ROUTE_PROJECT),
  createDeliverableTools: (env, u) => createDeliverableTools(env, u),
};

/** Throws on a name two factories both register: route.ts's spread would silently keep one. */
export function buildChatToolMap(env: AIEnv, userId: string): Record<string, ChatTool> {
  const map: Record<string, unknown> = {
    ...createAllTools(env, censusActor(userId), { includeProject: true, includeWorkflow: true }),
  };
  for (const [factory, build] of Object.entries(ROUTE_FACTORIES)) {
    for (const [name, t] of Object.entries(build(env, userId))) {
      if (name in map) throw new Error(`${factory} re-registers ${name}; route.ts keeps only the last spread`);
      map[name] = t;
    }
  }
  return map as Record<string, ChatTool>;
}

/**
 * One synthetic, never-seeded id per kind a probe can name (EBATT-530 Sprint 3). Well-formed v4 UUIDs,
 * because generateQuoteRequest.projectId, matchManufacturers.quoteRequestId and getQuoteStatus.quoteId
 * are z.string().uuid(). All distinct, and distinct from CENSUS_ROUTE_PROJECT, so census C11 can tell
 * which id a probe names. §8.A (Sprint 5) passes seeded ids instead.
 */
export const SYNTHETIC_PROBE_IDS: ProbeIds = {
  project_contexts: "530e0000-0000-4000-8000-0000000000a1",
  project_workflows: "530e0000-0000-4000-8000-0000000000a2",
  workflows: "530e0000-0000-4000-8000-0000000000a3",
  doc_register: "530e0000-0000-4000-8000-0000000000a4",
  doc_versions: "530e0000-0000-4000-8000-0000000000a5",
  parties: "530e0000-0000-4000-8000-0000000000a6",
  rfis: "530e0000-0000-4000-8000-0000000000a7",
  quote_requests: "530e0000-0000-4000-8000-0000000000a8",
  project_document_uploads: "530e0000-0000-4000-8000-0000000000a9",
  hybrid_simulations: "530e0000-0000-4000-8000-0000000000aa",
  r2_key: "project-docs/530e0000-0000-4000-8000-0000000000ff/530e0000-0000-4000-8000-0000000000fe.pdf",
};
