/**
 * EBATT-287 §8.A runtime acceptance — reliable, browser-free gate (GitHub #333).
 *
 * Deterministic disproof of the drawings-500 / live-Worker 500 class for the
 * WIDENED /expert-queue gate: it drives `GET /api/v1/expert-queue` (and a claim)
 * against a REAL Workers runtime, same-origin (no cross-origin Origin header →
 * the realistic server path, avoiding the wrangler-route Host/Origin 403
 * (No-Smoke/iwo-dbos-stack#46; `npm run preview:local` avoids it) documented
 * in verify-expert-reply-runtime.ts), and asserts the allowlist on the deployed
 * edge:
 *
 *   1. Unauthenticated GET                → 401 (auth chain runs, NOT 500).
 *   2. Plain-user GET                     → 403 expert_role_required (NOT 500).
 *      ^ the hierarchy-vs-allowlist trap detector — a regression that admitted
 *        `user` (expert and user both sit at ROLE_HIERARCHY level 0) would pass
 *        the mocked unit suite and only surface here.
 *   3. Super_admin GET                    → 200, pending + inProgressByMe arrays,
 *                                            seeded pending request visible (NOT
 *                                            403, NOT 500 — the core acceptance).
 *   4. Super_admin claim of the pending   → passes the gate: 200/409/404, NEVER
 *      request                              403, NEVER 500 (FK to users(id) holds
 *                                            for a super_admin id).
 *
 * Probe 5 (super_admin ANSWER/reply) is asserted by unit case 17 in
 * queue-routes.test.ts plus the existing EBATT-269 reply runtime gate
 * (verify-expert-reply-runtime.ts) — this spec only widened that route's gate, so
 * its multipart/R2/doc_register runtime surface is already covered there. Per
 * §8.A's downgrade clause the minimum live assertion is probes 1 + 3 (here: 1 +
 * 2); 3 and 4 are added because the seed makes them browser-free.
 *
 * Prereqs (see the reply probe's docs for the full procedure):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-expert-queue-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 tsx scripts/verify-expert-queue-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = first failure prints the offending
 * status + body.
 */
import { FIXTURE } from "./seed-expert-queue-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LIST_PATH = "/api/v1/expert-queue";
const CLAIM_PATH = `/api/v1/expert-queue/${FIXTURE.pendingRequestId}/claim`;
const OWNER_COOKIE = `ebatt_session=${FIXTURE.ownerSessionId}`;
const USER_COOKIE = `ebatt_session=${FIXTURE.userSessionId}`;

interface QueueEntry {
  request?: { id?: string };
}

async function call(
  path: string,
  init?: { method?: string; cookie?: string },
): Promise<{ status: number; body: unknown }> {
  // No Origin header → realistic same-origin server path.
  // #557: bounded, non-retrying — the claim leg mutates (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: init?.method ?? "GET",
      headers: init?.cookie ? { cookie: init.cookie } : undefined,
    },
    { label: `§8.A expert queue ${init?.method ?? "GET"} ${path}` },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is fine for assertions */
  }
  return { status: res.status, body };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function errorMessage(body: unknown): string | undefined {
  return (body as { error?: { message?: string } })?.error?.message;
}
function pendingOf(body: unknown): QueueEntry[] {
  return (body as { result?: { pending?: QueueEntry[] } })?.result?.pending ?? [];
}
function inProgressOf(body: unknown): QueueEntry[] {
  return (body as { result?: { inProgressByMe?: QueueEntry[] } })?.result?.inProgressByMe ?? [];
}

async function main(): Promise<void> {
  console.log(`[§8.A] expert-queue widened-gate runtime acceptance against ${BASE_URL}`);

  // 1. Unauthenticated → 401 (auth chain runs on the edge, NOT a 500/503).
  const unauth = await call(LIST_PATH);
  check("unauth GET → 401", unauth.status === 401, `got ${unauth.status} ${JSON.stringify(unauth.body)}`);

  // 2. Plain-user → 403 expert_role_required (the hierarchy-vs-allowlist trap).
  const forbidden = await call(LIST_PATH, { cookie: USER_COOKIE });
  check(
    "plain-user GET → 403",
    forbidden.status === 403,
    `got ${forbidden.status} ${JSON.stringify(forbidden.body)}`,
  );
  check(
    "plain-user GET → expert_role_required",
    errorMessage(forbidden.body) === "expert_role_required",
    `message=${JSON.stringify(errorMessage(forbidden.body))}`,
  );

  // 3. Super_admin → 200, pending + inProgressByMe arrays, seeded request visible.
  const owner = await call(LIST_PATH, { cookie: OWNER_COOKIE });
  const pending = pendingOf(owner.body);
  check("super_admin GET → 200 (no live-Worker 500)", owner.status === 200, `got ${owner.status} ${JSON.stringify(owner.body)}`);
  check("super_admin GET → pending is an array", Array.isArray(pending), JSON.stringify(owner.body));
  check(
    "super_admin GET → inProgressByMe is an array",
    Array.isArray(inProgressOf(owner.body)),
    JSON.stringify(owner.body),
  );
  check(
    "super_admin GET → seeded pending request visible",
    pending.some((e) => e.request?.id === FIXTURE.pendingRequestId),
    `ids=${JSON.stringify(pending.map((e) => e.request?.id))}`,
  );

  // 4. Super_admin claim → passes the gate: NEVER 403, NEVER 500. 200 (claimed),
  //    409 (already in-progress from a prior run) and 404 are all gate-passed.
  const claim = await call(CLAIM_PATH, { method: "POST", cookie: OWNER_COOKIE });
  check(
    "super_admin claim → not 403 (gate passed)",
    claim.status !== 403,
    `got ${claim.status} ${JSON.stringify(claim.body)}`,
  );
  check(
    "super_admin claim → not 500 (FK to users(id) holds)",
    claim.status !== 500,
    `got ${claim.status} ${JSON.stringify(claim.body)}`,
  );
  check(
    "super_admin claim → 200/409/404 (reachable)",
    [200, 409, 404].includes(claim.status),
    `got ${claim.status} ${JSON.stringify(claim.body)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all expert-queue widened-gate runtime acceptance assertions passed.");
}

void main();
