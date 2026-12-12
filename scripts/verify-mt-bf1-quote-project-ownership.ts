/**
 * EBATT-637 §8.A Runtime Acceptance — the AI quote tool refuses a model-supplied
 * `projectId` the caller does not own, proven over REAL local D1 (the SQLite the
 * Workers preview serves), not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `src/__tests__/quote-tools.test.ts` proves the gate against a
 * mocked D1 binding. Only the real `verifyProjectContextOwnership` SQL against real
 * SQLite shows that the foreign project is refused and that neither the foreign project
 * nor the active one received a row (the anti-fallback property). RA-637d then reads the
 * one legitimate write back through the preview, so the claim "a draft was created" is
 * checked against the surface the user sees.
 *
 * WHY THESE LEGS AND NOT A CHAT CALL. CI binds no `ANTHROPIC_API_KEY`, so
 * `POST /api/v1/ai/chat` answers 503 before any tool is assembled or chosen. RA-637a
 * proves only that the route's module graph loads with the four-argument
 * `createQuoteTools` call; the remaining legs build the REAL factory and call the REAL
 * `generateQuoteRequest.execute` in-process over `localDb()` (the same pattern as
 * RA-542f in scripts/lib/ebatt-542-form-quote-legs.ts).
 *
 * WHAT THIS DOES NOT PROVE. A model choosing the tool argument (no model key in CI — the
 * leg supplies the argument directly; the gate is the same code either way); cross-tenant
 * denial (the fixture has one tenant per user; tenancy is held by the `tenant_id`
 * predicate and by unit case 6); and the `projectRecord` fill when a supplied id equals
 * the active project (held by quote-tools-project-context.test.ts, unchanged).
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-637<x>` / `FAIL  RA-637<x>` with
 * exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Five new
 * legs only raise the floor, so `.github/ra-floor.json` is not edited.
 *
 * NEVER SELF-SKIPS. A failed seed statement prints every leg as FAIL and exits 1
 * (#785). A missing row or an unreachable preview fails that leg; the later legs still
 * run and the exit code is 1. The imports are static, so a module that fails to import
 * aborts the script before any leg prints, with a non-zero exit.
 *
 * FIXTURE. Seeds one `project_contexts` row owned by `FIXTURE.nonOwnerUserId` (the
 * victim's project), delete-then-insert so reruns are idempotent. The owner's project,
 * both users and both sessions come from the shared runtime-acceptance seed
 * (.github/ra-legs/0300-…), which runs first in sorted order. Cleanup deletes the seeded
 * quote rows and the victim project again.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *        npm run preview   # RA-637a/d need it on BASE_URL (default http://localhost:8788)
 *        npm run verify -- mt-bf1-quote-project-ownership
 */
import { isDeepStrictEqual } from "node:util";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { localDb, runSql, sqlText } from "./lib/ebatt-542-local-d1";
import { probeFetch } from "./lib/probe-fetch";
import { createQuoteTools } from "../src/lib/ai/tools/quote-tools";
import type { AIEnv } from "../src/lib/ai/provider";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const LEGS = ["RA-637a", "RA-637b", "RA-637c", "RA-637d", "RA-637e"] as const;
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const VICTIM_PROJECT_ID = "637e0000-0000-4000-8000-0000000000f1";
const TITLE = "EBATT-637 RA";
const OPTS = { toolCallId: "ra637", messages: [] };

type Exec = (input: unknown, options: unknown) => Promise<unknown>;
type QuoteOut = { quote?: { id?: string; projectId?: string | null }; error?: string; projectId?: string };

const env = (): AIEnv => ({ ANTHROPIC_API_KEY: "", DB: localDb() }) as unknown as AIEnv;

function seedSql(): string {
  const victim = sqlText(VICTIM_PROJECT_ID);
  return `
PRAGMA defer_foreign_keys = TRUE;
DELETE FROM quote_requests WHERE title = ${sqlText(TITLE)};
DELETE FROM project_contexts WHERE id = ${victim};
INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type)
VALUES (${victim}, ${sqlText(FIXTURE.tenantId)}, ${sqlText(FIXTURE.nonOwnerUserId)},
        'EBATT-637 foreign project', 'battery');
SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${victim};`.trim();
}

function cleanup(): void {
  runSql(`DELETE FROM quote_requests WHERE title = ${sqlText(TITLE)}`);
  runSql(`DELETE FROM project_contexts WHERE id = ${sqlText(VICTIM_PROJECT_ID)}`);
}

function count(sql: string): number {
  const rows = runSql(sql);
  return Number(rows[0]?.n);
}

/** The real factory over real local D1, exactly as the chat route builds it. */
function quoteTool(projectId: string) {
  return createQuoteTools(env(), { userId: FIXTURE.userId, tenantId: FIXTURE.tenantId, actor: null }, projectId).generateQuoteRequest;
}

async function execute(projectId: string | null): Promise<QuoteOut> {
  const input = {
    sourceType: "manual",
    sourceData: { calculationType: "manual" },
    title: TITLE,
    ...(projectId === null ? {} : { projectId }),
  };
  return (await (quoteTool(FIXTURE.projectId).execute as unknown as Exec)(input, OPTS)) as QuoteOut;
}

/** PASS detail for RA-637a, or throws with the reason the route did not answer. */
async function ra637a(): Promise<string> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/ai/chat`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: `ebatt_session=${FIXTURE.sessionId}` },
      body: JSON.stringify({ messages: [{ role: "user", content: "EBATT-637 RA-637a" }], projectId: FIXTURE.projectId }),
    },
    { retries: 0, label: "EBATT-637 RA-637a POST /api/v1/ai/chat" },
  );
  if (res.status === 503 && res.text.includes("AI service not configured")) {
    return "status 503: no ANTHROPIC_API_KEY bound — module graph loaded, route answered";
  }
  if (res.status < 500) return `status ${res.status}: module graph loaded, route answered`;
  throw new Error(`status ${res.status}: ${res.text.slice(0, 300)}`);
}

/** RA-637b: the victim's project id is refused, and the refusal writes NO row anywhere. */
async function ra637b(): Promise<string | null> {
  const out = await execute(VICTIM_PROJECT_ID);
  if (!isDeepStrictEqual(out, { error: "Project not found", projectId: VICTIM_PROJECT_ID })) {
    return `expected the uniform not-found value, got ${JSON.stringify(out).slice(0, 300)}`;
  }
  const byTitle = count(`SELECT COUNT(*) AS n FROM quote_requests WHERE title = ${sqlText(TITLE)}`);
  if (byTitle !== 0) return `a refused call wrote ${byTitle} quote_requests row(s)`;
  const byVictim = count(
    `SELECT COUNT(*) AS n FROM quote_requests WHERE project_id = ${sqlText(VICTIM_PROJECT_ID)}`,
  );
  return byVictim === 0 ? null : `a refused call attached ${byVictim} row(s) to the victim's project (fallback)`;
}

/** RA-637c: the same factory with the owner's own project id creates the draft. */
async function ra637c(): Promise<string> {
  const out = await execute(FIXTURE.projectId);
  const id = out.quote?.id;
  if (!id) throw new Error(`no quote created: ${JSON.stringify(out).slice(0, 300)}`);
  const rows = runSql(
    `SELECT id, project_id, user_id, status FROM quote_requests WHERE title = ${sqlText(TITLE)}`,
  );
  if (rows.length !== 1) throw new Error(`expected 1 row titled ${TITLE}, got ${rows.length}`);
  const row = rows[0];
  if (String(row.id) !== id) throw new Error(`stored id ${String(row.id)} != returned id ${id}`);
  if (String(row.project_id) !== FIXTURE.projectId) throw new Error(`stored project_id ${String(row.project_id)}`);
  if (String(row.user_id) !== FIXTURE.userId) throw new Error(`stored user_id ${String(row.user_id)}`);
  if (String(row.status) !== "draft") throw new Error(`stored status ${String(row.status)}`);
  return id;
}

/** RA-637d: the owner reads the created draft back through the preview. */
async function ra637d(id: string): Promise<string | null> {
  const res = await probeFetch(
    `${BASE_URL}/api/v1/quotes/${id}`,
    { headers: { cookie: `ebatt_session=${FIXTURE.sessionId}` } },
    { retries: 0, label: "EBATT-637 RA-637d GET /api/v1/quotes/{id}" },
  );
  if (res.status < 200 || res.status >= 300) return `GET /api/v1/quotes/${id} status ${res.status}: ${res.text.slice(0, 300)}`;
  const body = JSON.parse(res.text) as { success?: boolean; result?: { quote?: { projectId?: string | null } } };
  if (body.success !== true) return `success=${String(body.success)}: ${res.text.slice(0, 300)}`;
  const projectId = body.result?.quote?.projectId;
  return projectId === FIXTURE.projectId
    ? null
    : `preview quote.projectId=${JSON.stringify(projectId)}, expected ${FIXTURE.projectId}`;
}

/**
 * RA-637e: read the victim's project DIRECTLY from local D1. Operator amendment 2 —
 * `GET /api/v1/quotes?projectId=…` filters on the caller's user_id, so a wrongly
 * attached row (carrying the attacker's user_id) can never appear in the victim's list
 * and that endpoint cannot detect the defect. The table is `quote_requests`
 * (plan §1.2 #1), not the non-existent `quotes`.
 */
async function ra637e(): Promise<string | null> {
  const n = count(`SELECT COUNT(*) AS n FROM quote_requests WHERE project_id = ${sqlText(VICTIM_PROJECT_ID)}`);
  return n === 0 ? null : `the victim's project holds ${n} quote_requests row(s)`;
}

function failAll(reason: string): never {
  for (const leg of LEGS) console.log(`FAIL  ${leg} — ${reason}`);
  process.exit(1);
}

const reasonOf = (err: unknown): string => (err instanceof Error ? err.message.split("\n")[0] : String(err));

/** Runs one leg; a throw or a mismatch prints FAIL. True when the leg passed. */
async function runLeg(leg: (typeof LEGS)[number], pass: () => string, run: () => Promise<string | null>): Promise<boolean> {
  let problem: string | null;
  try {
    problem = await run();
  } catch (err) {
    problem = `threw: ${reasonOf(err)}`;
  }
  console.log(problem === null ? `PASS  ${leg}  ${pass()}` : `FAIL  ${leg} — ${problem}`);
  return problem === null;
}

async function main(): Promise<void> {
  try {
    cleanup();
    const seeded = runSql(seedSql());
    if (Number(seeded[0]?.n) !== 1) failAll(`seed did not leave exactly one fixture row (${JSON.stringify(seeded)})`);
  } catch (err) {
    failAll(`seed failed: ${reasonOf(err)}`);
  }
  let quoteId = "";
  let ra637aDetail = "";
  let results: boolean[] = [];
  try {
    results = [
      await runLeg("RA-637a", () => `POST /api/v1/ai/chat on the preview answered (${ra637aDetail}); four-argument createQuoteTools module graph loaded`, async () => {
        ra637aDetail = await ra637a();
        return null;
      }),
      await runLeg("RA-637b", () => "real generateQuoteRequest over real local D1 refused the victim's project: uniform not-found value, 0 rows written (no fallback to the active project)", ra637b),
      await runLeg("RA-637c", () => "real generateQuoteRequest on the owner's project created exactly one draft attached to it", async () => {
        quoteId = await ra637c();
        return null;
      }),
      await runLeg("RA-637d", () => "GET /api/v1/quotes/{id} on the preview returned the created draft with projectId = the owner's project", () => ra637d(quoteId)),
      await runLeg("RA-637e", () => "direct local-D1 read: the victim's project holds 0 quote_requests rows", ra637e),
    ];
  } finally {
    cleanup();
  }
  process.exit(results.every(Boolean) ? 0 : 1);
}

void main();
