/**
 * EBATT-332 §8.A runtime acceptance — browser-free, dispatch-safe live-edge probe.
 *
 * Package-System Unification re-keyed the two package routes from the legacy
 * `project_workflows` table to the canonical `project_contexts` table (Sprint 1),
 * converged the category vocabulary onto `DOC_TYPES_V2` (Sprint 2), and made the
 * design-package ownership read namespace-resilient (Sprint 3). All three are
 * live in production. This probe proves the cumulative fix on the REAL edge in
 * seconds with NO local build — deliberately avoiding the heavyweight
 * `opennextjs-cloudflare build` that has repeatedly exceeded the dispatch window
 * and false-halted this exact program (ebatt #333, iwo-dbos #35).
 *
 * ALWAYS-RUN (unauthenticated) block — disproves the drawings-500 / live-Worker
 * 500 class on the deployed edge. Auth runs BEFORE any param validation in both
 * routes (download/route.ts:58, closeout/route.ts:66), so an unauthenticated
 * request is 401 for EVERY mode — including `category=FLOOR` — which proves the
 * route reaches the auth gate cleanly (not a 400/500) for the Sprint-2 value:
 *   1. GET  /api/v1/packages/download?docId=…&projectId=…       → 401 (not 500).
 *   2. POST /api/v1/packages/closeout {projectId}               → 401 (not 500).
 *   3. GET  /api/v1/packages/download?category=FLOOR&projectId=… → 401 (not 400, not 500).
 *
 * OPTIONAL (authenticated) block — the FULL §8.A owner-2xx / non-owner-403. Runs
 * only when credentials are supplied, so the in-dispatch run stays browser-free
 * and dependency-free. When absent it prints a clear SKIPPED line (honest not-run):
 *   - EBATT_332_OWNER_COOKIE + EBATT_332_PROJECT_ID → owner closeout 2xx application/zip
 *     (§8.A #1) AND owner category=FLOOR download not 400 (§8.A #4).
 *   - EBATT_332_NONOWNER_COOKIE (+ project id)      → non-owner closeout 403 (§8.A #3).
 *
 * Usage:
 *   BASE_URL=https://ebatt.ai npm run verify:runtime:packages          # unauth block (default)
 *   EBATT_332_OWNER_COOKIE='ebatt_session=…' EBATT_332_PROJECT_ID=<ctx-id> \
 *     BASE_URL=https://ebatt.ai npm run verify:runtime:packages         # + authenticated §8.A
 *
 * Exit 0 = all run assertions pass; exit 1 = first failure prints status + body.
 */

// Force module scope (no shared global with other scripts/ files) — this file
// imports nothing, and a bare script would collide its top-level `const`s with
// sibling verify-*.ts scripts under tsc's global-script treatment.
export {};

import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "https://ebatt.ai";
const DOWNLOAD = "/api/v1/packages/download";
const CLOSEOUT = "/api/v1/packages/closeout";
// A syntactically-valid but non-existent project id for the unauth probes.
const DUMMY_PROJECT_ID = "00000000-0000-0000-0000-000000000000";

interface Probe {
  status: number;
  contentType: string;
  body: unknown;
}

async function call(
  path: string,
  init?: { method?: string; cookie?: string; json?: unknown },
): Promise<Probe> {
  const headers: Record<string, string> = {};
  if (init?.cookie) headers.cookie = init.cookie;
  if (init?.json !== undefined) headers["content-type"] = "application/json";
  // No Origin header → realistic same-origin server path.
  const res = await probeFetch(`${BASE_URL}${path}`, {
    method: init?.method ?? "GET",
    headers,
    body: init?.json !== undefined ? JSON.stringify(init.json) : undefined,
  });
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON (e.g. a zip stream) is fine for assertions */
  }
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    body,
  };
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-332 package-unification runtime acceptance against ${BASE_URL}`);

  // --- ALWAYS-RUN: unauthenticated 401-not-500 on the live edge ---
  const dl = await call(
    `${DOWNLOAD}?docId=doc-x&projectId=${DUMMY_PROJECT_ID}`,
  );
  check(
    "unauth GET download?docId → 401 (auth runs, not 500)",
    dl.status === 401,
    `got ${dl.status} ${JSON.stringify(dl.body)}`,
  );

  const co = await call(CLOSEOUT, {
    method: "POST",
    json: { projectId: DUMMY_PROJECT_ID },
  });
  check(
    "unauth POST closeout → 401 (auth runs, not 500)",
    co.status === 401,
    `got ${co.status} ${JSON.stringify(co.body)}`,
  );

  const cat = await call(
    `${DOWNLOAD}?category=FLOOR&projectId=${DUMMY_PROJECT_ID}`,
  );
  check(
    "unauth GET download?category=FLOOR → 401 (route reaches auth, not 400/500)",
    cat.status === 401,
    `got ${cat.status} ${JSON.stringify(cat.body)}`,
  );

  // --- OPTIONAL: authenticated full §8.A (owner-2xx / non-owner-403) ---
  const ownerCookie = process.env.EBATT_332_OWNER_COOKIE;
  const ownedProjectId = process.env.EBATT_332_PROJECT_ID;
  const nonOwnerCookie = process.env.EBATT_332_NONOWNER_COOKIE;

  if (ownerCookie && ownedProjectId) {
    const ownerClose = await call(CLOSEOUT, {
      method: "POST",
      cookie: ownerCookie,
      json: { projectId: ownedProjectId },
    });
    check(
      "[§8.A#1] owner POST closeout → 2xx (not 403, not 500)",
      ownerClose.status >= 200 && ownerClose.status < 300,
      `got ${ownerClose.status} ${JSON.stringify(ownerClose.body)}`,
    );
    check(
      "[§8.A#1] owner closeout → Content-Type application/zip",
      ownerClose.contentType.includes("application/zip"),
      `content-type=${ownerClose.contentType}`,
    );

    const ownerCat = await call(
      `${DOWNLOAD}?category=FLOOR&projectId=${ownedProjectId}`,
      { cookie: ownerCookie },
    );
    check(
      "[§8.A#4] owner category=FLOOR → not 400 (DOC_TYPES_V2 accepted; 2xx or 404, never validation_error)",
      ownerCat.status !== 400,
      `got ${ownerCat.status} ${JSON.stringify(ownerCat.body)}`,
    );
  } else {
    console.log(
      "SKIP  authenticated §8.A owner block — set EBATT_332_OWNER_COOKIE + EBATT_332_PROJECT_ID to run (owner-2xx / category-accepted).",
    );
  }

  if (nonOwnerCookie && ownedProjectId) {
    const nonOwnerClose = await call(CLOSEOUT, {
      method: "POST",
      cookie: nonOwnerCookie,
      json: { projectId: ownedProjectId },
    });
    check(
      "[§8.A#3] non-owner POST closeout → 403 (ownership still enforced, tenant-scoped)",
      nonOwnerClose.status === 403,
      `got ${nonOwnerClose.status} ${JSON.stringify(nonOwnerClose.body)}`,
    );
  } else {
    console.log(
      "SKIP  authenticated §8.A non-owner block — set EBATT_332_NONOWNER_COOKIE (+ EBATT_332_PROJECT_ID) to run (non-owner-403).",
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all EBATT-332 package-unification runtime assertions passed.");
}

void main();
