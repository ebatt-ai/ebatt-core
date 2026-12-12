/**
 * EBATT-542 §8.A legs RA-542e (forms drop held fields) and RA-542f (a quote on the chat's
 * project is filled from it), for scripts/verify-ebatt-542-assistant-held-values-runtime.ts.
 * Split out only to keep that probe under the file-length cap; it is part of the same §8.A
 * artefact and has no other caller (precedent scripts/lib/ebatt-542-local-d1.ts).
 *
 * Both legs build the REAL tool factories and wrap them as route.ts wraps the project lane,
 * over real local D1. RA-542f then reads the stored quote back through the preview's
 * GET /api/v1/quotes/{id}, never a SQL-only read, and deletes the row in `finally`.
 */
import { localDb, runSql, sqlText } from "./ebatt-542-local-d1";
import { probeFetch } from "./probe-fetch";
import type { AIEnv } from "../../src/lib/ai/provider";

/** What the legs need from the probe: the preview, the fixture project and its owner. */
export interface LegContext {
  baseUrl: string;
  projectId: string;
  userId: string;
  sessionId: string;
}

type Exec = (input: unknown, options: unknown) => Promise<unknown>;
type FormOut = { fields?: Array<{ id: string }>; heldFromProject?: unknown[] };

const OPTS = { toolCallId: "ra542", messages: [] };
const env = (): AIEnv => ({ ANTHROPIC_API_KEY: "", DB: localDb() }) as unknown as AIEnv;

/** The J11 reply-1 form: seven labels verbatim, ids f1…f7. */
const J11_FORM = {
  mode: "fields", title: "Sizing inputs",
  fields: [
    "Total Continuous Load", "Required Backup Duration", "Momentary Peak Load (optional)",
    "Momentary Duration (if applicable)", "Ambient Temperature", "Design Margin", "Aging Factor (optional)",
  ].map((label, i) => ({ id: `f${i + 1}`, label, type: "number" })),
};
const TEMPLATE_FORM = { mode: "fields", title: "Sizing", template: "ieee485_sizing" };

/** RA-542e: the wrapped form tool drops every held field; the bare tool keeps them (non-vacuity). */
export async function ra542e(ctx: LegContext): Promise<string | null> {
  const [{ createInputTools }, { withProjectHeldInputs, loadProjectRecord }] = await Promise.all([
    import("../../src/lib/ai/tools/input-tools"),
    import("../../src/lib/ai/tools/project-held-inputs"),
  ]);
  const inner = createInputTools(env()).requestStructuredInput;
  const wrapped = withProjectHeldInputs({ requestStructuredInput: inner }, () =>
    loadProjectRecord(localDb(), ctx.projectId, ctx.userId)).requestStructuredInput;
  const run = async (t: unknown, input: unknown): Promise<FormOut> =>
    (await (t as { execute: Exec }).execute(input, OPTS)) as FormOut;

  const [bareJ11, bareTemplate] = [await run(inner, J11_FORM), await run(inner, TEMPLATE_FORM)];
  if (bareJ11.fields?.length !== 7 || bareTemplate.fields?.length !== 11) {
    return `non-vacuity: the bare tool gave ${bareJ11.fields?.length} and ${bareTemplate.fields?.length} fields, expected 7 and 11`;
  }
  const j11 = await run(wrapped, J11_FORM);
  if (j11.fields?.length !== 0 || j11.heldFromProject?.length !== 7) {
    return `J11 form: ${j11.fields?.length} fields left, ${j11.heldFromProject?.length} held (expected 0 and 7): ${JSON.stringify(j11).slice(0, 300)}`;
  }
  const template = await run(wrapped, TEMPLATE_FORM);
  const left = (template.fields ?? []).map((f) => f.id);
  return JSON.stringify(left) === JSON.stringify(["loadType"])
    ? null
    : `template form kept ${JSON.stringify(left)}, expected ["loadType"]`;
}

/** SPEC §8.A RA-542f, with a schema-valid ai_design source (conversationSummary and extractedRequirements are required). */
const RA542F_INPUT = {
  sourceType: "ai_design",
  sourceData: { calculationType: "ai_design", conversationSummary: "EBATT-542 RA-542f", extractedRequirements: {} },
  quantity: 18,
};
const RA542F_STORED: Record<string, unknown> = { systemVoltage: 108, minCapacityAh: 320, cellsPerString: 54, chemistry: "VRLA" };

type QuoteOut = { quote?: { id?: string }; projectRecord?: { ieee485Result?: string; h2VentResult?: string }; error?: string };

/** RA-542f: generateQuoteRequest on the chat's project stores the project's values, read back through the preview. */
export async function ra542f(ctx: LegContext): Promise<string | null> {
  const { createQuoteTools } = await import("../../src/lib/ai/tools/quote-tools");
  const t = createQuoteTools(env(), { userId: ctx.userId, tenantId: "ebatt", actor: null }, ctx.projectId).generateQuoteRequest;
  const schema = t.inputSchema as unknown as { safeParse: (v: unknown) => { success: boolean } };
  if (!schema.safeParse(RA542F_INPUT).success) return "RA-542f input is not valid for generateQuoteRequest's input schema";
  const out = (await (t.execute as unknown as Exec)(RA542F_INPUT, OPTS)) as QuoteOut;
  const id = out.quote?.id;
  if (!id) return `no quote created: ${JSON.stringify(out).slice(0, 300)}`;
  try {
    const pr = out.projectRecord;
    if (pr?.ieee485Result !== "filed" || pr?.h2VentResult !== "filed") return `projectRecord ${JSON.stringify(pr)}`;
    const res = await probeFetch(
      `${ctx.baseUrl}/api/v1/quotes/${id}`,
      { headers: { cookie: `ebatt_session=${ctx.sessionId}` } },
      { retries: 0, label: "EBATT-542 RA-542f GET /api/v1/quotes/{id}" },
    );
    if (res.status < 200 || res.status >= 300) return `GET /api/v1/quotes/${id} status ${res.status}: ${res.text.slice(0, 300)}`;
    const quote = (JSON.parse(res.text) as { result?: { quote?: Record<string, unknown> } }).result?.quote ?? {};
    const wrong = Object.entries(RA542F_STORED).find(([k, v]) => quote[k] !== v);
    return wrong ? `preview quote ${wrong[0]}=${JSON.stringify(quote[wrong[0]])}, expected ${JSON.stringify(wrong[1])}` : null;
  } finally {
    runSql(`DELETE FROM quote_requests WHERE id = ${sqlText(id)}`);
  }
}
