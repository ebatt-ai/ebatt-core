/**
 * EBATT-772 §8.A Runtime Acceptance — GET /api/v1/quotes/[id] returns `result.workflowId`, the
 * caller's own project_workflows row that created the RFQ, or null (walkthrough Q2). The quote page
 * mounts WorkflowProgressBar only for that id. Browser-free, same-origin, against a Workers preview
 * whose local D1 is migrated and carries the shared EBATT-340 identity (leg 0300):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run preview -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-772-quote-project
 * Legs: RA-772a the shared project-linked RFQ -> 200, quote.projectId is the project, workflowId
 * present and null; RA-772b this probe's workflow RFQ -> workflowId is its workflow (the falsifier);
 * RA-772c an RFQ whose only workflow belongs to the non-owner -> workflowId null (user_id scope);
 * RA-772d the state route serves the owner's workflow -> 200, success true.
 * Local-only: a non-local BASE_URL is one FAIL before any seed. A FAIL prints status and field
 * values, never a response body. `FIXTURE_772`, `seed` and `cleanup` are exported for
 * e2e/ebatt-772-quote-project.runtime.spec.ts; `main()` runs only when this file is invoked directly.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";

/** This probe's own rows; namespace 772e… is read by no other leg. */
export const FIXTURE_772 = {
  wfRfqId: "772e0000-0000-4000-8000-000000000001",
  workflowId: "772e0000-0000-4000-8000-000000000002",
  foreignRfqId: "772e0000-0000-4000-8000-000000000003",
  foreignWorkflowId: "772e0000-0000-4000-8000-000000000004",
} as const;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RFQ_IDS = `${sqlLit(FIXTURE_772.wfRfqId)}, ${sqlLit(FIXTURE_772.foreignRfqId)}`;
const WORKFLOW_IDS = `${sqlLit(FIXTURE_772.workflowId)}, ${sqlLit(FIXTURE_772.foreignWorkflowId)}`;

type Json = Record<string, unknown>;
interface Resp { status: number; json: Json | null }

/** Deletes only this probe's rows, children before parents. */
export function cleanup(): void {
  runSqlite(`DELETE FROM quote_request_manufacturers WHERE quote_request_id IN (${RFQ_IDS});
DELETE FROM rfq_invitations WHERE rfq_id IN (${RFQ_IDS});
DELETE FROM project_workflows WHERE id IN (${WORKFLOW_IDS});
DELETE FROM quote_requests WHERE id IN (${RFQ_IDS});`);
}

/**
 * Seeds two project_id-NULL RFQs owned by FIXTURE.userId: one created by the owner's workflow,
 * one whose only workflow belongs to the non-owner. Both tables are STRICT, so created_at and
 * updated_at are omitted (they default to unixepoch()).
 */
export function seed(): void {
  cleanup();
  const owner = sqlLit(FIXTURE.userId);
  runSqlite(`INSERT INTO quote_requests (id, user_id, title, source_type, status) VALUES
  (${sqlLit(FIXTURE_772.wfRfqId)}, ${owner}, 'EBATT-772 workflow RFQ', 'ai_design', 'draft'),
  (${sqlLit(FIXTURE_772.foreignRfqId)}, ${owner}, 'EBATT-772 foreign-workflow RFQ', 'ai_design', 'draft');
INSERT INTO project_workflows (id, user_id, quote_request_id, workflow_state, completed_steps) VALUES
  (${sqlLit(FIXTURE_772.workflowId)}, ${owner}, ${sqlLit(FIXTURE_772.wfRfqId)}, 'executing', ${sqlLit('[{"step":"rfq","status":"complete"}]')});
INSERT INTO project_workflows (id, user_id, quote_request_id) VALUES
  (${sqlLit(FIXTURE_772.foreignWorkflowId)}, ${sqlLit(FIXTURE.nonOwnerUserId)}, ${sqlLit(FIXTURE_772.foreignRfqId)});`);
}

const parseJson = (text: string): Json | null => {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" ? (value as Json) : null;
  } catch {
    return null;
  }
};

const resultOf = (r: Resp): Json | null => {
  const result = r.json?.result;
  return result !== null && typeof result === "object" ? (result as Json) : null;
};

function makeGet(baseUrl: string, timeoutMs: number): (path: string) => Promise<Resp> {
  const cookie = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
  return async (path) => {
    const response = await probeFetch(
      `${baseUrl}${path}`,
      { method: "GET", headers: { cookie } },
      { timeoutMs, label: `EBATT-772 GET ${path}` },
    );
    return { status: response.status, json: parseJson(response.text) };
  };
}

/** One quote GET whose `result.workflowId` must be present and equal `expected`. */
async function workflowIdLeg(
  get: (path: string) => Promise<Resp>,
  rfqId: string,
  expected: string | null,
  expectedProjectId?: string,
): Promise<LegVerdict> {
  const r = await get(`/api/v1/quotes/${rfqId}`);
  const result = resultOf(r);
  if (r.status !== 200 || !result) return `GET quote ${rfqId}: HTTP ${r.status}, result=${result ? "object" : "absent"}`;
  if (expectedProjectId !== undefined) {
    const projectId = ((result.quote ?? {}) as Json).projectId;
    if (projectId !== expectedProjectId) return `quote.projectId=${String(projectId)}, expected ${expectedProjectId}`;
  }
  if (!("workflowId" in result)) return "result.workflowId key absent";
  return result.workflowId === expected ? null : `workflowId=${String(result.workflowId)}, expected ${String(expected)}`;
}

async function main(): Promise<void> {
  const baseUrl = process.env.BASE_URL ?? "http://localhost:8788";
  const timeoutMs = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
  const probe = createProbe("EBATT-772");
  const host = new URL(baseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("772-setup", `refusing non-local target ${host}: this probe seeds local D1`);
    probe.finish();
    return;
  }
  const get = makeGet(baseUrl, timeoutMs);
  let seeded = false;
  try {
    seed();
    seeded = true;
    await probe.leg("772a", () => workflowIdLeg(get, FIXTURE.quoteRequestId, null, FIXTURE.projectId));
    await probe.leg("772b", () => workflowIdLeg(get, FIXTURE_772.wfRfqId, FIXTURE_772.workflowId));
    await probe.leg("772c", () => workflowIdLeg(get, FIXTURE_772.foreignRfqId, null));
    await probe.leg("772d", async () => {
      const r = await get(`/api/v1/project-workflow/${FIXTURE_772.workflowId}/state?step=sizing`);
      return r.status === 200 && r.json?.success === true ? null : `state: HTTP ${r.status}, success=${String(r.json?.success)}`;
    });
  } catch (error) {
    probe.fail("772-setup", errorText(error));
  } finally {
    if (seeded) cleanup();
  }
  probe.finish();
}

if (process.argv[1] && /verify-ebatt-772-quote-project(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-772 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
