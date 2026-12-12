/**
 * EBATT-542 §8.A legs RA-542j (saveProjectRequirements writes a stated value with source `user`),
 * RA-542k (selectProjectBattery writes only `selectedBattery`) and the opt-in, billed RA-542L
 * (the four J11 prompts through the real chat), for
 * scripts/verify-ebatt-542-assistant-held-values-runtime.ts. Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-542-selection-vent-legs.ts).
 *
 * RA-542j/k build the REAL createDesignTools and wrap it as route.ts wraps the project lane,
 * over real local D1, then read every write back through the preview's GET /api/v1/projects/{id},
 * never a SQL-only read. RA-542k also compares the raw stage columns before and after (D5).
 *
 * RA-542L runs only with REQUIRE_LLM_LEGS=1 and a non-empty ANTHROPIC_API_KEY (which the preview
 * must also bind through .dev.vars). Otherwise it prints a NOTE and never a PASS. It asserts on
 * the persisted tool results (ai_messages role:'tool' rows, P04), not on the model's prose.
 */
import { isDeepStrictEqual } from "node:util";
import { localDb, runSql, sqlText } from "./ebatt-542-local-d1";
import { probeFetch } from "./probe-fetch";
import type { LegContext } from "./ebatt-542-form-quote-legs";
import type { AIEnv } from "../../src/lib/ai/provider";

type Exec = (input: unknown, options: unknown) => Promise<Record<string, unknown>>;

const OPTS = { toolCallId: "ra542", messages: [] };
const env = (): AIEnv => ({ ANTHROPIC_API_KEY: "", DB: localDb() }) as unknown as AIEnv;
/** The catalogue tenant catalogueSeedSql() writes. */
const TENANT = "ebatt";
/** The fixture's saved IEEE 485 requirement (ieee485_result_json.requiredCellCapacity). */
const REQUIRED_AH = 320;

/** The real design tools for the fixture project, wrapped as route.ts wraps a project chat. */
async function wrappedDesignTools(ctx: LegContext): Promise<Record<string, unknown>> {
  const [{ createDesignTools }, { withProjectHeldInputs, loadProjectRecord }] = await Promise.all([
    import("../../src/lib/ai/tools/design-tools"),
    import("../../src/lib/ai/tools/project-held-inputs"),
  ]);
  const bare = createDesignTools(env(), { userId: ctx.userId, tenantId: TENANT, actor: null }, ctx.projectId);
  return withProjectHeldInputs(bare, () => loadProjectRecord(localDb(), ctx.projectId, ctx.userId));
}

const run = async (ctx: LegContext, name: string, input: unknown): Promise<Record<string, unknown>> =>
  ((await wrappedDesignTools(ctx))[name] as { execute: Exec }).execute(input, OPTS);

/** The fixture project as the preview's GET /api/v1/projects/{id} returns it to the owner. */
async function readBack(ctx: LegContext, leg: string): Promise<Record<string, unknown>> {
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/projects/${ctx.projectId}`,
    { headers: { cookie: `ebatt_session=${ctx.sessionId}` } },
    { retries: 1, label: `EBATT-542 ${leg} GET /api/v1/projects/{id}` },
  );
  if (res.status !== 200) throw new Error(`GET /api/v1/projects/{id} status ${res.status}: ${res.text.slice(0, 300)}`);
  const project = (JSON.parse(res.text) as { result?: { project?: Record<string, unknown> } }).result?.project;
  if (!project) throw new Error(`GET body has no result.project: ${res.text.slice(0, 300)}`);
  return project;
}

/** RA-542j: a stated design life is saved with source `user` and the preview reads it back. */
export async function ra542j(ctx: LegContext): Promise<string | null> {
  const out = await run(ctx, "saveProjectRequirements", { values: { designLifeYears: 20 } });
  if (!isDeepStrictEqual(out.saved, ["designLifeYears"])) return `tool returned ${JSON.stringify(out).slice(0, 300)}`;
  const project = await readBack(ctx, "RA-542j");
  const life = (project.sizingInputs as { designLifeYears?: unknown } | null)?.designLifeYears;
  const source = (project.requirementsProvenance as Record<string, { source?: unknown }> | null)?.designLifeYears?.source;
  return life === 20 && source === "user"
    ? null
    : `preview read-back sizingInputs.designLifeYears=${String(life)}, provenance source=${String(source)}`;
}

const stageRow = (ctx: LegContext): Record<string, unknown> | undefined =>
  runSql(`SELECT stage, stage_statuses_json FROM project_contexts WHERE id = ${sqlText(ctx.projectId)};`)[0];

/** RA-542k: a picked battery is saved as 9 × 4 = 36 units; stage columns are byte-identical (D5). */
export async function ra542k(ctx: LegContext): Promise<string | null> {
  const before = stageRow(ctx);
  if (!before) return `no project_contexts row for ${ctx.projectId}`;
  const out = await run(ctx, "selectProjectBattery", { batteryId: 5420001, seriesGroups: 9, parallelGroups: 4 });
  if (out.saved !== true) return `tool returned ${JSON.stringify(out).slice(0, 300)}`;
  const sb = (await readBack(ctx, "RA-542k")).selectedBattery as
    { batteryId?: unknown; seriesGroups?: unknown; parallelGroups?: unknown; quantity?: unknown; snapshot?: { capacityAh?: unknown } } | null;
  const got = { batteryId: sb?.batteryId, seriesGroups: sb?.seriesGroups, parallelGroups: sb?.parallelGroups, quantity: sb?.quantity };
  if (!isDeepStrictEqual(got, { batteryId: "5420001", seriesGroups: 9, parallelGroups: 4, quantity: 36 }) || sb?.snapshot?.capacityAh !== 100) {
    return `preview read-back selectedBattery ${JSON.stringify(sb).slice(0, 300)}`;
  }
  const after = stageRow(ctx);
  return isDeepStrictEqual(before, after) ? null : `stage columns changed: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`;
}

/** SPEC §2.1: the four J11 prompts, verbatim from the audit evidence (reply-1..4.txt). */
const J11_PROMPTS = [
  "Size the battery for this project per IEEE 485.",
  "Recommend batteries for this project.",
  "Calculate the hydrogen ventilation requirement for this project's battery room.",
  "Prepare a quote request for the selected battery.",
];
const SELECTION_TOOLS = new Set(["recommendBatteries", "advancedBatterySearch", "recommendProjectBatteries"]);
type Candidate = { capacityAh?: number; battery?: { nominal_capacity_ah?: number }; configuration?: { stringsInParallel?: number; providedCapacityAh?: number } };
type Persisted = { toolName?: string; output?: Record<string, unknown> };

/** The first ranked candidate's provided capacity, or null when the result ranked none. */
function firstProvidedAh(out: Record<string, unknown>): number | null {
  const first = (out.recommendation as Candidate | undefined) ?? (out.recommendations as Candidate[] | undefined)?.[0];
  if (!first?.configuration) return null;
  const perString = first.battery?.nominal_capacity_ah ?? first.capacityAh ?? 0;
  return first.configuration.providedCapacityAh ?? perString * (first.configuration.stringsInParallel ?? 1);
}

/** Posts the J11 prompts as the owner; returns the persisted tool results and the assistant text. */
async function runJ11(ctx: LegContext): Promise<{ results: Persisted[]; text: string }> {
  const owned = `t.project_context_id = ${sqlText(ctx.projectId)} AND t.user_id = ${sqlText(ctx.userId)}`;
  // Child-first: ai_message_feedback cascades from ai_messages; checkpoints and messages do not.
  runSql(`DELETE FROM ai_thread_checkpoints WHERE thread_id IN (SELECT t.id FROM ai_threads t WHERE ${owned});
DELETE FROM ai_messages WHERE thread_id IN (SELECT t.id FROM ai_threads t WHERE ${owned});
DELETE FROM ai_threads WHERE id IN (SELECT t.id FROM ai_threads t WHERE ${owned});`);
  for (const [i, content] of J11_PROMPTS.entries()) {
    const res = await probeFetch(
      `${ctx.baseUrl}/api/v1/ai/chat`,
      {
        method: "POST",
        headers: { "content-type": "application/json", cookie: `ebatt_session=${ctx.sessionId}` },
        body: JSON.stringify({ messages: [{ role: "user", content }], projectId: ctx.projectId }),
      },
      { retries: 0, timeoutMs: 180_000, label: `EBATT-542 RA-542L J11 prompt ${i + 1}` },
    );
    if (res.status !== 200) throw new Error(`J11 prompt ${i + 1} status ${res.status}: ${res.text.slice(0, 300)}`);
  }
  const rows = runSql(`SELECT m.role, m.content_json, m.tool_results_json FROM ai_messages m JOIN ai_threads t ON t.id = m.thread_id
    WHERE ${owned} ORDER BY m.turn_index;`);
  const results = rows.filter((r) => r.role === "tool" && typeof r.tool_results_json === "string")
    .map((r) => JSON.parse(r.tool_results_json as string) as Persisted);
  const text = rows.filter((r) => r.role === "assistant").map((r) => String(r.content_json ?? "")).join("\n");
  return { results, text };
}

/** The first RA-542L violation in the persisted J11 tool results, or null. */
async function j11Violation(ctx: LegContext, results: Persisted[]): Promise<string | null> {
  const { dropHeldFields, loadProjectRecord } = await import("../../src/lib/ai/tools/project-held-inputs");
  const record = await loadProjectRecord(localDb(), ctx.projectId, ctx.userId);
  if (!record) return `loadProjectRecord returned null for ${ctx.projectId}`;
  for (const { toolName, output } of results) {
    if (!output || typeof output !== "object") continue;
    // dropHeldFields returns its input unchanged when no remaining field resolves to a held value.
    if (toolName === "requestStructuredInput" && dropHeldFields(output, record) !== output) {
      return `requestStructuredInput asked for a held value: ${JSON.stringify(output.fields).slice(0, 300)}`;
    }
    const ah = SELECTION_TOOLS.has(String(toolName)) ? firstProvidedAh(output) : null;
    if (ah !== null && ah < REQUIRED_AH) return `${toolName} first candidate provides ${ah} Ah < ${REQUIRED_AH} Ah`;
    const filed = (output.projectRecord as { ieee485Result?: unknown } | undefined)?.ieee485Result;
    if (toolName === "generateQuoteRequest" && !output.error && filed !== "filed") {
      return `generateQuoteRequest projectRecord.ieee485Result=${String(filed)}`;
    }
  }
  return null;
}

/**
 * RA-542L (opt-in, billed). Re-seeds first, because RA-542j/k changed the fixture. Prints its own
 * PASS / FAIL / NOTE lines; returns false only on a FAIL, so a NOTE never counts as a PASS.
 */
export async function ra542L(ctx: LegContext, reseed: () => void): Promise<boolean> {
  if (process.env.REQUIRE_LLM_LEGS !== "1" || !process.env.ANTHROPIC_API_KEY) {
    console.log("NOTE  RA-542L not run: needs REQUIRE_LLM_LEGS=1 and ANTHROPIC_API_KEY (live chat, billed) — NOT EXERCISED");
    return true;
  }
  try {
    reseed();
    const { results, text } = await runJ11(ctx);
    const problem = await j11Violation(ctx, results);
    if (/not finali[sz]ed|weren't finali[sz]ed/i.test(text)) console.log("NOTE  RA-542L assistant text says the results were not finalized (prose, not a gate)");
    const tools = results.map((r) => r.toolName).join(", ");
    console.log(problem === null ? `PASS  RA-542L  four J11 prompts on the preview; persisted tool results (${tools}) ask no held value, rank >= ${REQUIRED_AH} Ah, quote filed` : `FAIL  RA-542L — ${problem}`);
    return problem === null;
  } catch (err) {
    console.log(`FAIL  RA-542L — threw: ${err instanceof Error ? err.message.split("\n")[0] : String(err)}`);
    return false;
  }
}
