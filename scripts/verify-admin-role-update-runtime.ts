/**
 * EBATT-288 §8.A runtime acceptance — reliable, browser-free gate (GitHub #333).
 *
 * Deterministic disproof of the drawings-500 / live-Worker 500 class for the
 * admin role-update route after widening `updateRoleSchema` to admit 'expert':
 * it drives `PUT /api/v1/admin/users/{id}/role` against a REAL Workers runtime,
 * same-origin (no cross-origin Origin header → the realistic server path,
 * avoiding the wrangler-route Host/Origin 403 (No-Smoke/iwo-dbos-stack#46;
 * `npm run preview:local` avoids it) documented in
 * verify-expert-reply-runtime.ts), and asserts:
 *   - unauthenticated            → 401 (auth gate fired, NOT a 500/503)
 *   - admin (non-super_admin)    → 403 (gate still denies; the new enum value
 *                                  does not widen the auth boundary)
 *   - super_admin {role:expert}  → 200 (NOT 400 from a stale enum, NOT a
 *                                  live-Worker 500) and the response role=expert
 *   - follow-up GET as super_admin shows the target's persisted role === 'expert'
 *
 * Prereqs:
 *   wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   tsx scripts/seed-admin-role-update-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 tsx scripts/verify-admin-role-update-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = first failure prints the offending
 * status + body.
 */
import { FIXTURE } from "./seed-admin-role-update-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ROLE_PATH = `/api/v1/admin/users/${FIXTURE.targetId}/role`;
const DETAIL_PATH = `/api/v1/admin/users/${FIXTURE.targetId}`;
const SUPER_ADMIN_COOKIE = `ebatt_session=${FIXTURE.superAdminSessionId}`;
const ADMIN_COOKIE = `ebatt_session=${FIXTURE.adminSessionId}`;

async function req(
  method: string,
  path: string,
  cookie?: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  // No Origin header → realistic same-origin server path.
  const headers: Record<string, string> = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  // #557: bounded, non-retrying — the PUT legs mutate users.role, so this
  // helper is NOT idempotent for every caller (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    },
    { label: `§8.A admin role update ${method} ${path}` },
  );
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(res.text);
  } catch {
    /* non-JSON body is fine for assertions */
  }
  return { status: res.status, body: parsed };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function roleOf(body: unknown): string | undefined {
  return (body as { result?: { user?: { role?: string } } })?.result?.user?.role;
}

async function main(): Promise<void> {
  console.log(`[§8.A] admin role-update runtime acceptance against ${BASE_URL}`);

  // 1. Unauthenticated PUT → 401 (auth gate fired, NOT a 500/503).
  const unauth = await req("PUT", ROLE_PATH, undefined, { role: "expert" });
  check("unauth PUT → 401", unauth.status === 401, `got ${unauth.status} ${JSON.stringify(unauth.body)}`);

  // 2. Admin (non-super_admin) PUT → 403. Done BEFORE the mutation so it cannot
  //    depend on probe ordering; the gate denies before any DB write.
  const forbidden = await req("PUT", ROLE_PATH, ADMIN_COOKIE, { role: "expert" });
  check(
    "admin PUT {role:expert} → 403",
    forbidden.status === 403,
    `got ${forbidden.status} ${JSON.stringify(forbidden.body)}`,
  );

  // 3. Super_admin PUT {role:expert} → 200 + response role=expert. A 400 here
  //    would mean the widened enum did not ship; a 500 is the live-Worker-500
  //    regression.
  const ok = await req("PUT", ROLE_PATH, SUPER_ADMIN_COOKIE, { role: "expert" });
  check("super_admin PUT {role:expert} → 200", ok.status === 200, `got ${ok.status} ${JSON.stringify(ok.body)}`);
  check("super_admin PUT → response role=expert", roleOf(ok.body) === "expert", `role=${roleOf(ok.body)}`);

  // 4. Follow-up GET as super_admin shows the target's PERSISTED role === expert.
  const detail = await req("GET", DETAIL_PATH, SUPER_ADMIN_COOKIE);
  check("super_admin GET target → 200", detail.status === 200, `got ${detail.status} ${JSON.stringify(detail.body)}`);
  check(
    "super_admin GET target → persisted role=expert",
    roleOf(detail.body) === "expert",
    `role=${roleOf(detail.body)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all admin role-update runtime acceptance assertions passed.");
}

void main();
