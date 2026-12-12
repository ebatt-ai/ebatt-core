/**
 * EBATT-566 §8.A Runtime Acceptance (#1291) — internal surfaces gated server-side.
 *
 * Browser-free, GET-only, no writes. Runs against a real opennext/workerd
 * preview (`npm run preview`, BASE_URL defaults to http://localhost:8788):
 *
 *   npm run verify -- ebatt-566-internal-surface-gate-runtime
 *
 * Legs:
 *   RA-566a  GET /dev/ui with no cookie answers a real 404 in a production build.
 *   RA-566b  GET /admin-13 and /admin-atlas-7 with no cookie → 3xx to
 *            /auth/login?returnTo=<page>.
 *   RA-566c  Both pages with a never-seeded cookie (the getSession() → null
 *            branch) → the same login redirects.
 *   RA-566d  Both pages with a role-'user' session → 404.
 *   RA-566e  Both pages with a role-'admin' session → /admin-13 200 (title
 *            present), /admin-atlas-7 404.
 *   RA-566f  Both pages with a role-'super_admin' session → 200 each, title
 *            present (control: the gate does not lock out the owner).
 *   RA-566g  GET /dev/ui with the super_admin session → 404 (the dev gate is
 *            build-based, not role-based).
 *
 * Seed dependency: consumes, never re-seeds, the sessions seeded earlier in the
 * RA job — role 'user' from leg 0120 (scripts/seed-admin-expert-requests-e2e.ts),
 * roles 'admin' and 'super_admin' from leg 0140
 * (scripts/seed-admin-role-update-e2e.ts). Run those two seeds first locally.
 *
 * The expected statuses are a real 3xx and a real 404 (spec §2.3: the root
 * layout no longer wraps `{children}` in `<Suspense>`, so `redirect()` /
 * `notFound()` decide the status before any byte streams). A 200 carrying a
 * meta-refresh or the not-found UI is a FAIL to report — it is NOT accepted.
 * Every request uses `redirect: "manual"` and no retries; a transport error
 * fails that leg only. The probe never self-skips.
 *
 * What it does not prove: that `/dev/ui` still renders under `npm run dev`
 * (unit-proxied by src/__tests__/app/dev-ui-page-gate.test.ts), the client-side
 * tab bar, or that `returnTo` is honoured after a browser sign-in.
 */
import { probeFetch } from "./lib/probe-fetch";
import type { ProbeResponse } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE as EXPERT_REQ } from "./seed-admin-expert-requests-e2e";
import { FIXTURE as ROLE_UPDATE } from "./seed-admin-role-update-e2e";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";

/** Never seeded anywhere — exercises the getSession() → null branch. */
const UNKNOWN_SESSION = "566e0000-0000-4000-8000-000000000000e2e566unknowncookie";

interface Surface {
  path: string;
  login: string;
  title: string;
}

const ADMIN_13: Surface = {
  path: "/admin-13",
  login: "/auth/login?returnTo=%2Fadmin-13",
  title: "Admin Dashboard | eBatt.ai",
};
const ADMIN_ATLAS_7: Surface = {
  path: "/admin-atlas-7",
  login: "/auth/login?returnTo=%2Fadmin-atlas-7",
  title: "Atlas Review | eBatt.ai",
};
const SURFACES: Surface[] = [ADMIN_13, ADMIN_ATLAS_7];

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** One GET; a redirect is reported, never followed; never retried. */
async function get(path: string, session?: string): Promise<ProbeResponse> {
  return probeFetch(
    `${BASE_URL}${path}`,
    {
      redirect: "manual",
      headers: session ? { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}` } : undefined,
    },
    { label: `EBATT-566 GET ${path}` },
  );
}

/** Real 3xx whose Location resolves to `target` (pathname + search). */
function redirectsTo(r: ProbeResponse, target: string): boolean {
  const loc = r.headers.get("location");
  if (r.status < 300 || r.status > 399 || !loc) return false;
  const url = new URL(loc, BASE_URL);
  return url.pathname + url.search === target;
}

/** A 200 that is not a redirect and whose body carries the page title. */
function servesTitle(r: ProbeResponse, title: string): boolean {
  return r.status === 200 && !r.headers.get("location") && r.text.includes(title);
}

function summary(path: string, r: ProbeResponse): string {
  return `${path} status=${r.status} location=${r.headers.get("location") ?? "-"}`;
}

async function leg(name: string, run: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await run();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `transport error — ${String(err)}`);
  }
}

/** GETs every admin surface with `session` and ANDs `pass` over the responses. */
async function everySurface(
  session: string | undefined,
  pass: (s: Surface, r: ProbeResponse) => boolean,
): Promise<[boolean, string]> {
  let ok = true;
  const details: string[] = [];
  for (const s of SURFACES) {
    const r = await get(s.path, session);
    ok = pass(s, r) && ok;
    details.push(summary(s.path, r));
  }
  return [ok, details.join("; ")];
}

async function main(): Promise<void> {
  console.log(`EBATT-566 §8.A internal-surface gate probe against ${BASE_URL}`);

  await leg("RA-566a /dev/ui answers 404 in a production build", async () => {
    const r = await get("/dev/ui");
    return [r.status === 404, `status=${r.status} location=${r.headers.get("location") ?? "-"}`];
  });

  await leg("RA-566b signed-out admin pages redirect to login", () =>
    everySurface(undefined, (s, r) => redirectsTo(r, s.login)),
  );

  await leg("RA-566c unresolvable session cookie redirects to login", () =>
    everySurface(UNKNOWN_SESSION, (s, r) => redirectsTo(r, s.login)),
  );

  await leg("RA-566d role 'user' gets 404 on both admin pages", () =>
    everySurface(EXPERT_REQ.userSessionId, (_s, r) => r.status === 404),
  );

  await leg("RA-566e role 'admin' gets /admin-13 (200) and 404 on /admin-atlas-7", () =>
    everySurface(ROLE_UPDATE.adminSessionId, (s, r) =>
      s === ADMIN_13 ? servesTitle(r, s.title) : r.status === 404,
    ),
  );

  await leg("RA-566f role 'super_admin' gets 200 on both admin pages (control)", () =>
    everySurface(ROLE_UPDATE.superAdminSessionId, (s, r) => servesTitle(r, s.title)),
  );

  await leg("RA-566g /dev/ui answers 404 even for a super_admin session", async () => {
    const r = await get("/dev/ui", ROLE_UPDATE.superAdminSessionId);
    return [r.status === 404, summary("/dev/ui", r)];
  });

  if (failures.length > 0) {
    console.error(`EBATT-566 §8.A: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-566 §8.A: all legs passed (RA-566a–g)");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
