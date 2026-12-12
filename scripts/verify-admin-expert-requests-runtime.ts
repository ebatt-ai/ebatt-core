/**
 * EBATT-286 §8.A runtime acceptance — reliable, browser-free gate (GitHub #333).
 *
 * Deterministic disproof of the drawings-500 / live-Worker 500 class (R1) for
 * the read-only admin oversight route: it GETs `/api/v1/admin/expert-requests`
 * against a REAL Workers runtime, same-origin (no cross-origin Origin header →
 * the realistic server path, avoiding the wrangler-route Host/Origin 403
 * (No-Smoke/iwo-dbos-stack#46; `npm run preview:local` avoids it) documented
 * in verify-expert-reply-runtime.ts), and asserts the auth matrix + a real 200
 * with the seeded rows (not a 500/503).
 *
 * Prereqs (see the reply probe's docs for the full procedure):
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-admin-expert-requests-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 tsx scripts/verify-admin-expert-requests-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = first failure prints the offending
 * status + body.
 */
import { FIXTURE } from "./seed-admin-expert-requests-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const PATH = "/api/v1/admin/expert-requests?page=1&pageSize=20";
const ADMIN_COOKIE = `ebatt_session=${FIXTURE.adminSessionId}`;
const USER_COOKIE = `ebatt_session=${FIXTURE.userSessionId}`;

interface AdminExpertRequestView {
  status: string;
  askerEmail: string | null;
}

async function get(
  pathWithQuery: string,
  cookie?: string,
): Promise<{ status: number; body: unknown }> {
  // No Origin header → realistic same-origin server path.
  // #557: bounded. This leg is read-only, but retries stay at the SPEC §4.3
  // default of 0 on purpose — a silent retry would mask the very preview stall
  // this spec exists to surface, and would corrupt the §8.A A4 verdict diff.
  const res = await probeFetch(
    `${BASE_URL}${pathWithQuery}`,
    { headers: cookie ? { cookie } : undefined },
    { label: "§8.A admin expert requests" },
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

function rowsOf(body: unknown): AdminExpertRequestView[] {
  const result = (body as { result?: { requests?: AdminExpertRequestView[] } })?.result;
  return result?.requests ?? [];
}
function totalOf(body: unknown): number {
  return (body as { result?: { pagination?: { total?: number } } })?.result?.pagination?.total ?? 0;
}

async function main(): Promise<void> {
  console.log(`[§8.A] admin expert-requests runtime acceptance against ${BASE_URL}`);

  // 1. Unauthenticated → 401 (auth gate fired, NOT a 500/503).
  const unauth = await get(PATH);
  check("unauth → 401", unauth.status === 401, `got ${unauth.status} ${JSON.stringify(unauth.body)}`);

  // 2. Plain-user session → 403 (requireRole('admin') denies a 'user').
  const forbidden = await get(PATH, USER_COOKIE);
  check(
    "plain-user → 403",
    forbidden.status === 403,
    `got ${forbidden.status} ${JSON.stringify(forbidden.body)}`,
  );

  // 3. Admin session → 200, requests is an array, total >= 2, seeded pending
  //    request's askerEmail present. A 500 here is the live-Worker-500 regression.
  const ok = await get(PATH, ADMIN_COOKIE);
  const rows = rowsOf(ok.body);
  check("admin → 200 (no live-Worker 500)", ok.status === 200, `got ${ok.status} ${JSON.stringify(ok.body)}`);
  check("admin → requests is an array", Array.isArray(rows), JSON.stringify(ok.body));
  check("admin → pagination.total >= 2", totalOf(ok.body) >= 2, `total=${totalOf(ok.body)}`);
  check(
    "admin → seeded askerEmail present",
    rows.some((r) => r.askerEmail === FIXTURE.askerEmail),
    `emails=${JSON.stringify(rows.map((r) => r.askerEmail))}`,
  );

  // 4. Admin session + ?status=pending → 200 and every returned row is pending.
  const filtered = await get(
    "/api/v1/admin/expert-requests?page=1&pageSize=20&status=pending",
    ADMIN_COOKIE,
  );
  const filteredRows = rowsOf(filtered.body);
  check("admin + status=pending → 200", filtered.status === 200, `got ${filtered.status}`);
  check(
    "admin + status=pending → all rows pending",
    filteredRows.length > 0 && filteredRows.every((r) => r.status === "pending"),
    `statuses=${JSON.stringify(filteredRows.map((r) => r.status))}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all admin expert-requests runtime acceptance assertions passed.");
}

void main();
