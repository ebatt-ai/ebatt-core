/**
 * Server-side AI tool manifest (MT-P1B-S5, EBATT-683; ADR-045 rule 3, ADR-051 rule 4).
 * Every tool the chat route can register is listed exactly once: in BASE_TOOLS (every site) or in
 * GATED_TOOLS (sites whose owner org holds one of the listed capabilities). A name in neither is
 * never exposed (fail closed); tool-manifest.test.ts diffs both lists against buildChatToolMap.
 * Org tools (gated on the ACTING org): none yet; every chat tool today is a site tool (SPEC §2.2).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { CAPABILITIES, type Capability } from "@/lib/orgs/types";
import { parseSiteSettings } from "@/lib/tenant/site-settings";

/** Tools every site exposes. Sorted; tool-manifest.test.ts pins the order and the count. */
export const BASE_TOOLS: readonly string[] = [
  "advancedBatterySearch", "analyzeProjectSpec", "analyzeRoom", "applyExtractedLoads",
  "askClarifyingQuestions", "assembleBundle", "assessDesignRisk", "calculateH2Zones",
  "calculateIEEE485", "calculateShippingLogistics", "calculateVentilation", "checkActiveWorkflow",
  "compareBatteries", "compareQuoteResponses", "configureDcSystem", "createTransmittal",
  "designSubstationBattery", "designVentilationSystem", "executeWorkflow3d", "executeWorkflowFloorPlan",
  "executeWorkflowLogistics", "executeWorkflowRfq", "executeWorkflowRisk", "executeWorkflowSizing",
  "executeWorkflowSld", "executeWorkflowSpatial", "extractUserBatteryData", "generateContainerLoadingPlan",
  "generateDeliverables", "generateDrawingSet", "generateInstallationDocs", "generateProjectPackage",
  "generateQuoteRequest", "generateSpatialLayout", "getBatteryDetail", "getDischargeRate",
  "getInstallerAvailability", "getProjectFact", "getProjectSummary", "getQuoteStatus",
  "getSubstationLoadProfile", "initiateBatteryDesign", "interpretProjectDocument", "listManufacturers",
  "listProjectDocuments", "listProjectFacts", "listUserBatteries", "manageDocumentRegister",
  "manageRFI", "matchManufacturers", "normalizeBatteryTerm", "optimizeArrangement",
  "optimizeLayout", "optimizeMechanicalLayout", "optimizeRackLayout", "placeVentPorts",
  "readExpertAdvice", "recommendAtlasManufacturer", "recommendBatteries", "recommendProjectBatteries",
  "requestPhaseApproval", "requestStructuredInput", "retryDocumentExtraction", "runIEEE485Calculation",
  "runProjectWorkflow", "runVentilationDesign", "saveDeliverableToRegister", "saveProjectRequirements",
  "searchBatteries", "searchBatteryOptions", "searchLocalVendorProducts", "searchProjectDocuments",
  "selectProjectBattery", "setSectorPreset", "submitLoadProfile", "suggestNextActions",
  "suggestProjectTemplate", "updateWorkflowProgress", "validateBatteryData", "validateClearances",
];

/** Tools a site exposes only when its owner org holds one of the capabilities (active grant). */
export const GATED_TOOLS: Readonly<Record<string, readonly Capability[]>> = {
  // 01-TENANT-ARCHETYPES.md:25, C4 Installer/EPC: "Hybrid calculator → proposal".
  estimateSystemCost: ["C4"],
};

/** How a site's tools are decided (SPEC §2.2). */
export type SiteToolAccess =
  (
    | { kind: "operator" }
    | { kind: "org"; capabilities: Capability[] }
    | { kind: "closed" }
  ) & { vendorDiscovery?: boolean };

/** EBATT-896 (BS_S3, PRD C-4): tools that name or rank vendors; a siteVendorOnly site drops them. */
export const VENDOR_DISCOVERY_TOOLS: readonly string[] = [
  "listManufacturers", "matchManufacturers", "recommendAtlasManufacturer", "searchLocalVendorProducts",
];

const CLOSED: SiteToolAccess = { kind: "closed" };
const OPERATOR: SiteToolAccess = { kind: "operator" };
/** A failed read cannot prove the site is not siteVendorOnly, so it withholds the vendor tools (EBATT-896). */
const CLOSED_UNREAD: SiteToolAccess = { kind: "closed", vendorDiscovery: false };

/** True when `name` is in the manifest and `access` allows it. */
export function isToolEnabled(name: string, access: SiteToolAccess): boolean {
  if (access.vendorDiscovery === false && VENDOR_DISCOVERY_TOOLS.includes(name)) return false;
  if (BASE_TOOLS.includes(name)) return true;
  // Own-property check: `constructor`/`__proto__` must not resolve through the prototype (A7).
  const caps = Object.prototype.hasOwnProperty.call(GATED_TOOLS, name) ? GATED_TOOLS[name] : undefined;
  if (!caps) return false;
  if (access.kind === "operator") return true;
  return access.kind === "org" && caps.some((c) => access.capabilities.includes(c));
}

/** Every manifest name `access` enables, sorted. GET /api/v1/ai/tools returns exactly this. */
export function enabledToolNames(access: SiteToolAccess): string[] {
  return [...BASE_TOOLS, ...Object.keys(GATED_TOOLS)].filter((n) => isToolEnabled(n, access)).sort();
}

/**
 * The subset of an assembled tool set that `access` enables. The chat route applies it after lane assembly.
 * Typed as `T` (plan fallback 1): `Record<string, T[keyof T]>` is not assignable to the AI SDK's
 * `ToolSet`. Callers must treat every key as possibly absent; the chat route only spreads and
 * iterates the result.
 */
export function filterToolsForSite<T extends Record<string, unknown>>(tools: T, access: SiteToolAccess): T {
  return Object.fromEntries(Object.entries(tools).filter(([n]) => isToolEnabled(n, access))) as T;
}

interface SiteRow {
  owner_org_id: string | null;
  kind: string | null;
  capabilities: string | null;
  product_name?: string | null;
  site_settings?: string | null;
}

// One read on the tenants primary key. The organisations LEFT JOIN drops a suspended owner (kind NULL).
const SITE_ACCESS_SQL = `SELECT t.owner_org_id, o.kind, t.product_name, t.site_settings,
       (SELECT group_concat(g.capability) FROM capability_grants g
         WHERE g.org_id = o.id AND g.status = 'active') AS capabilities
  FROM tenants t
  LEFT JOIN organisations o ON o.id = t.owner_org_id AND o.status = 'active'
 WHERE t.id = ?1`;

/**
 * The site's tool access (SPEC §2.2 table, as amended by A8). Errors propagate.
 * No row → closed; no owner org → operator (Ruling 2); kind `operator` → operator;
 * kind `business` → org; anything else (suspended, `personal`, unknown, dangling FK) → closed.
 * A siteVendorOnly site carries `vendorDiscovery: false` (EBATT-896).
 */
export async function loadSiteToolAccess(db: D1Database, tenantId: string): Promise<SiteToolAccess> {
  const row = await db.prepare(SITE_ACCESS_SQL).bind(tenantId).first<SiteRow>();
  if (!row) return CLOSED;
  const access: SiteToolAccess = row.owner_org_id === null || row.kind === "operator"
    ? OPERATOR
    : row.kind !== "business"
      ? CLOSED
      : { kind: "org", capabilities: CAPABILITIES.filter((c) => (row.capabilities ?? "").split(",").includes(c)) };
  return parseSiteSettings(tenantId, row.product_name, row.site_settings).siteVendorOnly
    ? { ...access, vendorDiscovery: false }
    : access;
}

/** The chat route's variant: a D1 failure logs and exposes base tools less the four vendor tools (CLOSED_UNREAD); the chat keeps working. */
export async function siteToolAccessOrClosed(db: D1Database, tenantId: string, requestId: string): Promise<SiteToolAccess> {
  try {
    return await loadSiteToolAccess(db, tenantId);
  } catch (error) {
    console.error(JSON.stringify({
      event: "site_tool_access_failed", requestId, tenantId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return CLOSED_UNREAD;
  }
}
