/**
 * EBATT-530 §8.A runtime acceptance: the tool ownership registry on REAL local D1.
 *
 * WHAT THIS PROVES, stated so a green tick is read as no more than it is.
 *   - RA-530a: `POST /api/v1/ai/chat` on the real preview answers < 500, or the no-key 503, so
 *     the chat route's module graph still loads. No Worker module imports any file this spec adds.
 *   - RA-530b/c: the seeded owner reaches the fixture rows through the same tools on real D1
 *     (searchProjectDocuments on the project_contexts arm; getProjectFact on the project_workflows
 *     arm, value 2400 as RA-512d asserts). The rows the non-owner legs are denied exist.
 *   - RA-530:<tool>[.<action>] ×18: every runtime-eligible OWNERSHIP_PROBES entry, run as the
 *     same-tenant non-owner, returns the same value for the owner's ids as for never-seeded ids
 *     (each supplied id redacted to its kind, because a not-found value echoes the caller's own
 *     input, auth-required.ts:73). No mutating statement was executed, no R2 write or egress
 *     occurred, at least one statement ran, and no statement errored on real SQLite.
 *
 * WHAT THIS DOES NOT PROVE.
 *   - The 20 probes that are not runtime-eligible. `workflow-tools`, `workflow-project-tools`,
 *     `workflow-optional-tools` and `comparison-tools` import `server-only` transitively (e.g.
 *     workflow-tools.ts → workflow/orchestrator.ts → workflow/phase-executors.ts →
 *     calculations/server/engine-h2-venting.ts); `project-document-tools` and
 *     `user-battery-tools` have no seeded upload row. Those are held by vitest FC1 only.
 *   - The two pinned findings F2–F3. They are held by FC2 only.
 *   - `readExpertAdvice` beyond its first statement: it is runtime-eligible since EBATT-700, but
 *     FIXTURE.docId is a FLOOR document, not EXPERT_ADVICE, so both runs return
 *     `expert_advice_not_found` at the first statement — the leg proves only the fail-closed early return.
 *   - A tool reached through the chat route or by model choice. CI binds no ANTHROPIC_API_KEY,
 *     so the chat route answers 503 before tool assembly (the EBATT-497 and EBATT-508 bound).
 *
 * READ-ONLY. Every mutating statement is refused in every execution method (first/all/raw/run/
 * batch) before it reaches D1, and R2 writes and fetch throw, so a failing tool cannot change the
 * shared fixture for later legs. `wrangler d1 execute --command` accepts no bind parameters, so
 * captured params are inlined left to right; the `?`-count throw in `inline()` is load-bearing.
 *
 * NEVER SELF-SKIPS (#785). A broken fixture or a crash emits every leg as FAIL and exits 1.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run preview   # only for RA-530a
 *   npm run verify -- ebatt-530-tool-ownership-registry-runtime
 */
import { OWNERSHIP_PROBES, type ProbeIds } from "../src/lib/ai/tools/tool-ownership-registry";
import { createDocRegisterTools } from "../src/lib/ai/tools/doc-register-tools";
import { createProjectContextTools } from "../src/lib/ai/tools/project-context-tools";
import { createSaveDeliverableTool } from "../src/lib/ai/tools/save-deliverable-tool";
import { createCommsTools } from "../src/lib/ai/tools/comms-tools";
import { createPackageTools } from "../src/lib/ai/tools/package-tools";
import { createDeliverableTools } from "../src/lib/ai/tools/deliverable-tools";
import { createQuoteTools } from "../src/lib/ai/tools/quote-tools";
import { createQuoteStatusTools } from "../src/lib/ai/tools/quote-status-tools";
import { createExpertAdviceTools } from "../src/lib/ai/tools/expert-advice-tools";
import type { AIEnv } from "../src/lib/ai/provider";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { probeFetch } from "./lib/probe-fetch";
import {
  canonical, errorText, literal, localEnv, newLog, problems, redact, runSql, type Log,
} from "./lib/ebatt-530-local-d1";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
const CHAT_BODY = { ebatt530: "module-graph liveness probe, no model call" };
/** The fact value RA-512d asserts for FIXTURE.pkKey on the project_workflows arm. */
const OWNER_FACT_VALUE = 2400;
/** The runtime-eligible count in SPEC §8.A, 18 since EBATT-700 made readExpertAdvice runtime-eligible. A floor: a new probe on these factories adds a leg. */
const MIN_RUNTIME_PROBES = 18;
const PREVIEW_CHARS = 160;
const SEEDED_TABLES = new Set(["project_contexts", "project_workflows", "quote_requests", "doc_register"]);

/** One well-formed, never-seeded id per kind (RA-512's `…000000000512` convention). */
const MISSING: ProbeIds = {
  project_contexts: "339e0000-0000-4000-8000-000000000530",
  project_workflows: "339e0000-0000-4000-8000-000000000531",
  workflows: "339e0000-0000-4000-8000-000000000532",
  doc_register: "339e0000-0000-4000-8000-000000000533",
  doc_versions: "339e0000-0000-4000-8000-000000000534",
  parties: "339e0000-0000-4000-8000-000000000535",
  rfis: "339e0000-0000-4000-8000-000000000536",
  quote_requests: "339e0000-0000-4000-8000-000000000537",
  project_document_uploads: "339e0000-0000-4000-8000-000000000538",
  hybrid_simulations: "339e0000-0000-4000-8000-000000000539",
  r2_key: "project-docs/339e0000-0000-4000-8000-000000000530/missing.pdf",
};
const OWNER: ProbeIds = {
  ...MISSING,
  project_contexts: FIXTURE.projectId,
  project_workflows: FIXTURE.workflowProjectId,
  quote_requests: FIXTURE.quoteRequestId,
  doc_register: FIXTURE.docId,
  doc_versions: FIXTURE.docVersionId,
  parties: String(FIXTURE.transmittalManufacturerId),
};

interface RuntimeTool {
  inputSchema: { parse: (input: unknown) => unknown };
  execute: (input: unknown, options: { toolCallId: string; messages: unknown[] }) => Promise<unknown>;
}
type Factory = (env: AIEnv, userId: string) => Record<string, unknown>;

/** Same argument shapes as createAllTools and chat-tool-map ROUTE_FACTORIES. The closure project is
 *  a never-seeded id: the route gates it (EBATT-518), so a non-owner never holds the owner's. */
const RUNTIME_FACTORIES: Readonly<Record<string, Factory>> = {
  createDocRegisterTools: (env, u) => createDocRegisterTools(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }),
  createProjectContextTools: (env, u) => createProjectContextTools(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }),
  createSaveDeliverableTool: (env, u) => createSaveDeliverableTool(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }),
  createCommsTools: (env, u) => createCommsTools(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }),
  createPackageTools: (env, u) => createPackageTools(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }, MISSING.project_contexts),
  createDeliverableTools: (env, u) => createDeliverableTools(env, u),
  createQuoteTools: (env, u) => createQuoteTools(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }, MISSING.project_contexts),
  createQuoteStatusTools: (env, u) => createQuoteStatusTools(env, u),
  createExpertAdviceTools: (env, u) => createExpertAdviceTools(env, { userId: u, tenantId: FIXTURE.tenantId, actor: null }),
};

function toolsFor(env: AIEnv, userId: string): Record<string, RuntimeTool> {
  return Object.assign({}, ...Object.values(RUNTIME_FACTORIES).map((f) => f(env, userId)));
}

// Builds tools only (no execute), to learn which names the nine factories register.
const RUNTIME_NAMES = new Set(Object.keys(toolsFor({} as unknown as AIEnv, "names-only")));
const eligible = Object.entries(OWNERSHIP_PROBES).flatMap(([name, entry]) =>
  entry.probes.flatMap((probe, i) => {
    if (probe.openFinding || !SEEDED_TABLES.has(entry.resolvesIn) || !RUNTIME_NAMES.has(name)) return [];
    const action = probe.input(MISSING).action;
    const tag = typeof action === "string" ? `.${action}` : entry.probes.length > 1 ? `#${i}` : "";
    return [{ name, probe, leg: `RA-530:${name}${tag} non-owner gets the not-found value on real D1` }];
  }),
);

const LEG_A = "RA-530a chat route module graph still loads";
const LEG_B = "RA-530b owner control: searchProjectDocuments reaches the project_contexts fixture";
const LEG_C = "RA-530c owner control: getProjectFact reaches the project_workflows fixture";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, ...eligible.map((e) => e.leg)];

const failures: string[] = [];

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

async function leg(name: string, body: () => Promise<{ ok: boolean; detail: string }>): Promise<void> {
  try {
    const { ok, detail } = await body();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `threw: ${errorText(err)}`);
  }
}

/** Executes one tool with fetch replaced by a recorder that throws; a throw is a result. */
async function runTool(name: string, userId: string, input: unknown, log: Log): Promise<unknown> {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: unknown): Promise<never> => {
    log.egress.push(String(url).slice(0, PREVIEW_CHARS));
    throw new Error("egress blocked by the EBATT-530 probe");
  }) as typeof fetch;
  try {
    const t = toolsFor(localEnv(log), userId)[name];
    return await t.execute(t.inputSchema.parse(input), { toolCallId: "ra-530", messages: [] });
  } catch (err) {
    return { threw: errorText(err) };
  } finally {
    globalThis.fetch = realFetch;
  }
}

// --- Legs --------------------------------------------------------------------------------------

async function chatLiveness(): Promise<void> {
  await leg(LEG_A, async () => {
    const res = await probeFetch(
      `${BASE_URL}${CHAT_PATH}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(CHAT_BODY) },
      { label: "§8.A EBATT-530 RA-530a chat route module-graph liveness POST", retries: 0 },
    );
    const unconfigured = res.status === 503 && res.text.includes("AI service not configured");
    return {
      ok: res.status > 0 && (res.status < 500 || unconfigured),
      detail: `got ${res.status} ${res.text.slice(0, PREVIEW_CHARS)}. A 5xx other than the no-key 503 means the chat route's tool registry failed to import`,
    };
  });
}

async function ownerControls(): Promise<void> {
  await leg(LEG_B, async () => {
    const log = newLog();
    const r = (await runTool("searchProjectDocuments", FIXTURE.userId, { projectId: FIXTURE.projectId }, log)) as {
      matchCount?: number; documents?: Array<{ docNumber?: string }>;
    };
    const has = r.documents?.some((d) => d.docNumber === FIXTURE.docNumber) ?? false;
    const bad = problems(log);
    return {
      ok: (r.matchCount ?? 0) >= 1 && has && bad.length === 0,
      detail: `matchCount=${r.matchCount} has ${FIXTURE.docNumber}=${has} problems=[${bad.join(" | ")}] result=${canonical(r).slice(0, PREVIEW_CHARS)}`,
    };
  });
  await leg(LEG_C, async () => {
    const log = newLog();
    const input = { projectId: FIXTURE.workflowProjectId, key: FIXTURE.pkKey };
    const r = (await runTool("getProjectFact", FIXTURE.userId, input, log)) as { found?: boolean; value?: unknown };
    const bad = problems(log);
    return {
      ok: r.found === true && r.value === OWNER_FACT_VALUE && bad.length === 0,
      detail: `found=${r.found} value=${String(r.value)} (want ${OWNER_FACT_VALUE}) problems=[${bad.join(" | ")}]`,
    };
  });
}

async function nonOwnerLegs(): Promise<void> {
  for (const e of eligible) {
    await leg(e.leg, async () => {
      const ownerLog = newLog();
      const missingLog = newLog();
      const owner = redact(canonical(await runTool(e.name, FIXTURE.nonOwnerUserId, e.probe.input(OWNER), ownerLog)), OWNER);
      const missing = redact(canonical(await runTool(e.name, FIXTURE.nonOwnerUserId, e.probe.input(MISSING), missingLog)), MISSING);
      const bad = [...problems(ownerLog), ...problems(missingLog)];
      return {
        ok: owner === missing && bad.length === 0 && ownerLog.statements.length >= 1,
        detail:
          `owner-ids=${owner.slice(0, PREVIEW_CHARS)} missing-ids=${missing.slice(0, PREVIEW_CHARS)} ` +
          `statements=${ownerLog.statements.length}/${missingLog.statements.length} problems=[${bad.join(" | ")}]`,
      };
    });
  }
}

// --- Preflight and main ------------------------------------------------------------------------

/** Raw SQL, no production predicate. Returns null when intact, else why every leg fails. */
function preflight(): string | null {
  if (eligible.length < MIN_RUNTIME_PROBES) {
    return `only ${eligible.length} runtime-eligible probes, expected ≥ ${MIN_RUNTIME_PROBES}`;
  }
  const owned: Array<[string, string, string, string]> = [
    ["project_contexts", FIXTURE.projectId, "user_id", FIXTURE.userId],
    ["project_workflows", FIXTURE.workflowProjectId, "user_id", FIXTURE.userId],
    ["quote_requests", FIXTURE.quoteRequestId, "user_id", FIXTURE.userId],
    // doc_register.user_id is the row creator (SPEC §2.3); ownership is the project's.
    ["doc_register", FIXTURE.docId, "project_id", FIXTURE.projectId],
  ];
  for (const [table, id, col, want] of owned) {
    const rows = runSql(`SELECT ${col} AS v FROM ${table} WHERE id = ${literal(id)}`);
    if (rows.length !== 1 || rows[0].v !== want) return `${table} fixture ${id} missing or ${col} ≠ ${want}`;
  }
  const users = runSql(
    `SELECT id, tenant_id FROM users WHERE id IN (${literal(FIXTURE.userId)}, ${literal(FIXTURE.nonOwnerUserId)})`,
  );
  for (const id of [FIXTURE.userId, FIXTURE.nonOwnerUserId]) {
    if (users.find((r) => r.id === id)?.tenant_id !== FIXTURE.tenantId) {
      return `users fixture ${id} missing or not in tenant ${FIXTURE.tenantId}`;
    }
  }
  return null;
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-530 tool ownership registry on local D1: ${eligible.length} runtime probes`);
  let broken: string | null;
  try {
    broken = preflight();
  } catch (err) {
    broken = `local D1 is unreachable (${errorText(err)})`;
  }
  if (broken !== null) {
    const detail = `${broken}. Apply migrations --local and run scripts/seed-runtime-acceptance-e2e.ts. Never skips (#785).`;
    for (const name of ALL_LEGS) check(name, false, detail);
  } else {
    await chatLiveness();
    await ownerControls();
    await nonOwnerLegs();
  }
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} of ${ALL_LEGS.length} leg(s).`);
    process.exit(1);
  }
  console.log(`\nAll ${ALL_LEGS.length} §8.A legs passed.`);
  process.exit(0);
}

void main().catch((err) => {
  // A crash must still emit legs: ra-floor-guard reads `FAIL  RA-` lines.
  for (const name of ALL_LEGS) check(name, false, `probe crashed: ${errorText(err)}`);
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
