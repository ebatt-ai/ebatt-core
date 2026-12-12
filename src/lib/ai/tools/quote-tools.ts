/**
 * AI tool definitions for quote request creation (EBATT-040 Sprint 3).
 * Factory pattern: createQuoteTools(env, ctx, activeProjectId) — the ToolActor carries
 * userId and tenantId, injected via closure because tool execute functions run inside
 * streamText without request context. A supplied `projectId` is verified against `project_contexts` under
 * `tenantId` before any write (EBATT-637).
 *
 * No caching: each invocation creates a new draft quote. Caching would return stale IDs.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import type { AuthedToolActor } from "./tool-actor";
import {
  sourceDataSchema,
  QUOTE_SOURCE_TYPES,
  DELIVERY_REGIONS,
  QUOTE_URGENCIES,
  QUOTE_CHEMISTRIES,
} from "@/lib/quotes/schemas";
import type { CreateQuoteRequest, SourceData } from "@/lib/quotes/schemas";
import { createQuoteRequest, getQuoteRequestById } from "@/lib/quotes/queries";
import { matchManufacturersForQuote } from "@/lib/quotes/matching";
import type { MatchCriteria, MatchManufacturersOutput } from "@/lib/quotes/matching";
import { finiteNumber, type ProjectRecord } from "../project-record";
import { loadProjectRecord } from "./project-held-inputs";
import { verifyProjectContextOwnership } from "@/lib/doc-register/ownership";
import { buildProjectNotFoundResult } from "./auth-required";
import { checkSizingPremises, SIZING_PREMISES_REFUSAL } from "@/lib/quotes/sizing-premises";

const generateQuoteRequestInputSchema = z.object({
  sourceType: z
    .enum(QUOTE_SOURCE_TYPES)
    .describe(
      "Origin of the quote data: ieee485_calculator, h2_venting_calculator, ai_design, or manual",
    ),
  sourceData: sourceDataSchema.describe(
    "Calculator output or design data, discriminated by calculationType field",
  ),
  title: z
    .string()
    .optional()
    .describe(
      "Human-readable quote title. Auto-generated from source data if omitted.",
    ),
  deliveryRegion: z
    .enum(DELIVERY_REGIONS)
    .optional()
    .describe("Target delivery region for logistics planning"),
  deliveryCountry: z
    .string()
    .optional()
    .describe("Specific delivery country"),
  quantity: z
    .number()
    .int()
    
    .optional()
    .describe("Number of battery systems requested (default 1)"),
  urgency: z
    .enum(QUOTE_URGENCIES)
    .optional()
    .describe("Quote urgency: urgent, standard, or flexible"),
  additionalRequirements: z
    .string()
    .optional()
    .describe("Free-text requirements or special instructions from the user"),
  projectId: z
    .string()
    .uuid()
    .nullable()
    .optional()
    .describe(
      "Optional project_contexts.id to attach this quote to. When present, the draft quote is surfaced on /projects/{id}; when omitted/null, it remains on /quotes. If the chat session has an active project, it is injected automatically — the model does not need to provide this unless the user asks to attach a quote to a different project.",
    ),
});

/** Generate a default title from source data when user doesn't provide one. */
function generateTitle(sourceType: string, sourceData: SourceData): string {
  switch (sourceData.calculationType) {
    case "ieee485": {
      const voltage = sourceData.systemVoltage
        ? `${sourceData.systemVoltage}V`
        : "";
      const chem = sourceData.chemistry ?? "";
      return `IEEE 485 Battery Quote${voltage ? ` — ${voltage}` : ""}${chem ? ` ${chem}` : ""} System`;
    }
    case "h2_venting": {
      const chem = sourceData.batteryChemistry ?? "";
      return `H2 Venting Quote${chem ? ` — ${chem}` : ""} Battery Room`;
    }
    case "ai_design":
      return "AI Design Session — Battery Quote Request";
    case "manual":
    default:
      return `Battery Quote Request — ${sourceType}`;
  }
}

/** Extract chemistry from source data based on source type. */
function extractChemistry(
  sourceData: SourceData,
): (typeof QUOTE_CHEMISTRIES)[number] | null {
  switch (sourceData.calculationType) {
    case "ieee485": {
      const chem = sourceData.chemistry?.toUpperCase();
      if (chem === "VRLA" || chem === "VLA" || chem === "NICD") return chem === "NICD" ? "NiCd" : chem as "VRLA" | "VLA";
      if (chem === "LIFEPO4" || chem === "LITHIUM") return "LiFePO4";
      return null;
    }
    case "h2_venting": {
      const chem = sourceData.batteryChemistry?.toUpperCase();
      if (chem === "VRLA" || chem === "VLA") return chem as "VRLA" | "VLA";
      if (chem === "LIFEPO4" || chem === "LITHIUM") return "LiFePO4";
      if (chem === "NICD") return "NiCd";
      return null;
    }
    case "ai_design": {
      const reqs = sourceData.extractedRequirements;
      if (reqs && typeof reqs === "object" && "chemistry" in reqs) {
        const chem = String(reqs.chemistry).toUpperCase();
        if (chem === "VRLA" || chem === "VLA") return chem as "VRLA" | "VLA";
        if (chem === "LIFEPO4" || chem === "LITHIUM") return "LiFePO4";
        if (chem === "NICD") return "NiCd";
      }
      return null;
    }
    default:
      return null;
  }
}

const matchManufacturersInputSchema = z.object({
  quoteRequestId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "ID of an existing quote request to extract matching criteria from. If provided, criteria fields below override the quote's values.",
    ),
  chemistry: z
    .string()
    .optional()
    .describe("Battery chemistry to match (e.g. VRLA, LiFePO4, NiCd, VLA)"),
  systemVoltage: z
    .number()
    .int()
    
    .optional()
    .describe("System voltage in volts (e.g. 48, 110, 125)"),
  minCapacityAh: z
    .number()
    
    .optional()
    .describe("Minimum required capacity in amp-hours"),
  deliveryRegion: z
    .enum(DELIVERY_REGIONS)
    .optional()
    .describe("Target delivery region"),
  quantity: z
    .number()
    .int()
    
    .optional()
    .describe("Number of battery systems needed"),
});

/** Build CreateQuoteRequest from tool input.
 *  Precedence for project attachment: input.projectId ?? activeProjectId ?? null.
 *  A non-null input.projectId is ownership-verified first (EBATT-637); a refusal
 *  returns before this builder runs, so nothing is written.
 */
function buildQuoteRequestData(
  input: z.infer<typeof generateQuoteRequestInputSchema>,
  activeProjectId: string | null,
): CreateQuoteRequest {
  const { sourceType, sourceData, title, additionalRequirements, ...rest } =
    input;

  const chemistry = extractChemistry(sourceData);
  const generatedTitle = title ?? generateTitle(sourceType, sourceData);

  const data: CreateQuoteRequest = {
    title: generatedTitle,
    sourceType,
    sourceDataJson: JSON.stringify(sourceData),
    chemistry: chemistry,
    quantity: rest.quantity ?? 1,
    urgency: rest.urgency ?? "standard",
    requirementsText: additionalRequirements ?? null,
    deliveryRegion: rest.deliveryRegion ?? null,
    deliveryCountry: rest.deliveryCountry ?? null,
    projectId: input.projectId ?? activeProjectId ?? null,
  };

  // Extract fields specific to source type
  if (sourceData.calculationType === "ieee485") {
    data.systemVoltage = sourceData.systemVoltage ?? null;
    data.minCapacityAh = sourceData.requiredCapacityAh ?? null;
    data.cellsPerString = sourceData.cellsPerString ?? null;
    data.applicationType = sourceData.applicationType ?? null;
  } else if (sourceData.calculationType === "h2_venting") {
    data.designConstraintsJson = JSON.stringify({
      roomVolume: sourceData.roomVolume,
      chargingCurrent: sourceData.chargingCurrent,
      ventilationRequirement: sourceData.ventilationRequirement,
      safetyDistance: sourceData.safetyDistance,
    });
  } else if (sourceData.calculationType === "ai_design") {
    if (!data.requirementsText && sourceData.conversationSummary) {
      data.requirementsText = sourceData.conversationSummary;
    }
  }

  return data;
}

/** EBATT-542: what the RFQ may say about the project's calculations (claim ↔ effect). */
export interface QuoteProjectRecord {
  ieee485Result: "filed" | "not filed";
  h2VentResult: "filed" | "not filed";
  filledFromProject: string[];
}

const QUOTE_CHEMISTRY_VALUES: ReadonlySet<string> = new Set(["VRLA", "VLA", "LiFePO4", "NiCd"]);

/** Fills RFQ fields the source data left empty from the active project's record. Mutates `data`. */
export function fillQuoteFromProject(data: CreateQuoteRequest, r: ProjectRecord): QuoteProjectRecord {
  const filled: string[] = [];
  const set = <K extends keyof CreateQuoteRequest>(key: K, value: CreateQuoteRequest[K] | null): void => {
    if (data[key] == null && value != null) {
      data[key] = value;
      filled.push(key);
    }
  };
  const voltage = finiteNumber(r.values.systemVoltageV);
  const cells = r.ieee485?.cellsInSeries ?? null;
  const chemistry = r.values.chemistryPreference;
  set("systemVoltage", voltage != null && Number.isInteger(voltage) && voltage > 0 ? voltage : null);
  set("minCapacityAh", r.ieee485?.requiredCellCapacityAh ?? null);
  set("cellsPerString", cells != null && Number.isInteger(cells) && cells > 0 ? cells : null);
  set("chemistry", typeof chemistry === "string" && QUOTE_CHEMISTRY_VALUES.has(chemistry)
    ? (chemistry as CreateQuoteRequest["chemistry"]) : null);
  set("applicationType", typeof r.values.application === "string" ? r.values.application : null);
  return {
    ieee485Result: r.ieee485 ? "filed" : "not filed",
    h2VentResult: r.h2Vent ? "filed" : "not filed",
    filledFromProject: filled,
  };
}

/**
 * Create quote engine tools with injected env bindings and userId.
 * userId is passed via closure because tool execute functions run inside
 * streamText() without access to the request context.
 *
 * NOTE: Not registered in createAllTools() — merged separately in the
 * chat route handler where userId is available from auth.
 */
export function createQuoteTools(
  env: AIEnv,
  ctx: AuthedToolActor,
  activeProjectId: string | null = null,
) {
  const { userId, tenantId } = ctx;
  return {
    generateQuoteRequest: tool({
      description:
        "Create a structured quote request (RFQ) to send to battery manufacturers. This is a purchasing/procurement action — a draft RFQ the user can review and send to one or more manufacturers. " +
        "Do NOT use this tool when the user wants to save one document to the project ('save as deliverable', 'attach to project', 'save to my project') — use `saveDeliverableToRegister` for that — or asks for the whole project package ('compile design package', 'download the package'), which the user assembles on the project page with Assemble project package. Neither is an RFQ; do NOT conflate them. " +
        "When calculationType is 'ieee485', loadProfile (the load steps: id, type 'dc' or 'ac', power in kW or kVA, startTime, endTime, duration in minutes), durationMinutes, endVoltagePerCell and temperatureC are REQUIRED; also fill designLifeYears and applicationType when known. sourceType 'ieee485_calculator' or 'dcsc_configurator' is refused without those premises; when they are not known, use sourceType and calculationType 'ai_design' or 'manual'. A DC System Configurator RFQ cannot be created from chat. " +
        "In a project chat, fields the project holds (system voltage, the saved IEEE 485 required capacity and cells, chemistry, application) are filled from the saved project when the source data omits them; the result's `projectRecord` says whether the IEEE 485 and H2 venting results are filed — describe the project's calculations only from it.",
      inputSchema: generateQuoteRequestInputSchema,
      execute: async (
        input,
      ): Promise<
        | { quote: Record<string, unknown>; message: string; projectRecord?: QuoteProjectRecord }
        | { error: string }
      > => {
        try {
          // EBATT-766: a sizing source type carries its premises, whatever calculationType says.
          const premises = checkSizingPremises(input.sourceType, input.sourceData);
          if (!premises.ok) {
            return {
              error: `${SIZING_PREMISES_REFUSAL} for a ${input.sourceType} RFQ: ${premises.fields.join(", ")}. Use sourceType ai_design or manual when the sizing premises are not known.`,
            };
          }
          // EBATT-637 (EBATT-530 F1): `projectId` is a caller-supplied id even though the
          // model fills it. Verify it BEFORE any write. A refused id must NOT fall back to
          // activeProjectId — that would silently re-target the write at another row,
          // which is the same defect. `null` means "not supplied": the schema is
          // .nullable().optional() (:62-70) and `??` already treats it as absent.
          if (
            input.projectId != null &&
            !(await verifyProjectContextOwnership(env.DB, tenantId, input.projectId, userId))
          ) {
            return buildProjectNotFoundResult(input.projectId);
          }
          const quoteData = buildQuoteRequestData(input, activeProjectId);
          // EBATT-542: only the chat's own (gated) project is read; another projectId is left as is.
          let projectRecord: QuoteProjectRecord | undefined;
          if (activeProjectId && quoteData.projectId === activeProjectId) {
            const record = await loadProjectRecord(env.DB, activeProjectId, userId);
            if (record) projectRecord = fillQuoteFromProject(quoteData, record);
          }
          const quote = await createQuoteRequest(env.DB, userId, quoteData);

          // EBATT-637: the message and the returned id name the project the row actually
          // carries; the stored value is the single source, not a re-derived expression.
          const resolvedProjectId = quoteData.projectId;
          const message = resolvedProjectId
            ? `Draft quote "${quote.title}" created and attached to project. View at /projects/${resolvedProjectId}.`
            : `Draft quote "${quote.title}" created successfully. You can review and submit it to manufacturers at /quotes.`;

          return {
            quote: {
              id: quote.id,
              title: quote.title,
              sourceType: quote.sourceType,
              chemistry: quote.chemistry,
              systemVoltage: quote.systemVoltage,
              minCapacityAh: quote.minCapacityAh,
              quantity: quote.quantity,
              cellsPerString: quote.cellsPerString,
              urgency: quote.urgency,
              deliveryRegion: quote.deliveryRegion,
              status: quote.status,
              createdAt: quote.createdAt,
              projectId: resolvedProjectId,
            },
            message,
            ...(projectRecord ? { projectRecord } : {}),
          };
        } catch (err) {
          return {
            error: `Failed to create quote request: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      },
    }),

    matchManufacturers: tool({
      description:
        "Find manufacturers that match the requirements of a quote request. Uses deterministic filtering on chemistry, capacity, region, and voltage. Can accept a quoteRequestId to load criteria from an existing quote, or use provided criteria directly.",
      inputSchema: matchManufacturersInputSchema,
      execute: async (
        input,
      ): Promise<MatchManufacturersOutput | { error: string }> => {
        try {
          const criteria: MatchCriteria = {};

          if (input.quoteRequestId) {
            const quote = await getQuoteRequestById(env.DB, input.quoteRequestId, userId);
            if (!quote) {
              return { error: "Quote request not found or not owned by you" };
            }
            if (quote.chemistry && quote.chemistry !== "any") criteria.chemistry = quote.chemistry;
            if (quote.systemVoltage) criteria.systemVoltage = quote.systemVoltage;
            if (quote.minCapacityAh) criteria.minCapacityAh = quote.minCapacityAh;
            if (quote.deliveryRegion) criteria.deliveryRegion = quote.deliveryRegion;
            if (quote.quantity) criteria.quantity = quote.quantity;
          }
          // Explicit criteria override quote-derived values
          if (input.chemistry) criteria.chemistry = input.chemistry;
          if (input.systemVoltage) criteria.systemVoltage = input.systemVoltage;
          if (input.minCapacityAh) criteria.minCapacityAh = input.minCapacityAh;
          if (input.deliveryRegion) criteria.deliveryRegion = input.deliveryRegion;
          if (input.quantity) criteria.quantity = input.quantity;

          return await matchManufacturersForQuote(env.DB, criteria);
        } catch (err) {
          return {
            error: `Failed to match manufacturers: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      },
    }),
  };
}
