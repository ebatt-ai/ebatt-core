/**
 * EBATT-296 §8.A runtime acceptance — reliable, browser-free gate.
 *
 * The Playwright spec (`e2e/design-studio/candidate-cards.runtime.spec.ts`)
 * drives a real browser for the cards-render + camera-preserving-switch
 * fidelity, but under a plain `npm run preview` the in-browser optimize POST is
 * 403'd by the wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46):
 * the production `routes` binding in wrangler.jsonc makes `wrangler dev` present
 * Host/Origin as `http://ebatt.ai`, defeating auth-middleware.ts:91-104's
 * `http://localhost:` escape hatch — it does NOT occur in production, and the
 * routes-stripped `npm run preview:local` avoids it for browser-driven runs
 * (see scripts/verify-design-studio-runtime.ts header). Requests with NO Origin
 * header (this script's Node fetch) are explicitly allowed either way, so this
 * probe is the always-deterministic §8.A verdict.
 *
 * This script is the deterministic disproof of the live-Worker-500 class for
 * the `selectedCandidateIndex` persistence chain that the comparison-cards UX
 * writes back on every candidate switch. It exercises the owner-scoped
 * `GET`/`PATCH /api/v1/projects/[id]` route against a REAL Workers runtime with
 * the seeded session cookie and asserts the PATCH→GET round-trip through D1 +
 * migration 0060 + the hydrate chain (Sprint 1), the strict Zod `.int().min(0)`
 * boundary, and the owner gate — never a 500/503.
 *
 * Prereqs:
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run preview            # or any Workers runtime on $BASE_URL
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-candidate-cards-runtime.ts
 *
 * Exit 0 = all assertions pass; exit 1 = a failure (prints the offending
 * status + body; the project_patch_error log line is in the preview output).
 */
import { FIXTURE } from "./seed-design-studio-e2e";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const URL_PATH = `/api/v1/projects/${FIXTURE.projectId}`;
const COOKIE = `ebatt_session=${FIXTURE.sessionId}`;

interface ProbeResponse {
  status: number;
  body: unknown;
}

/** GET/PATCH the owner-scoped project row. Cookie optional (owner-gate probe). */
async function request(
  method: "GET" | "PATCH",
  payload?: unknown,
  cookie?: string,
): Promise<ProbeResponse> {
  // #557: bounded, non-retrying — the PATCH leg mutates the project row (SPEC §4.3).
  const res = await probeFetch(
    `${BASE_URL}${URL_PATH}`,
    {
      method,
      headers: {
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
      },
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    },
    { label: `§8.A candidate cards ${method}` },
  );
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body };
}

/** apiSuccess envelope: { success, result: { project }, metadata }. */
function selectedIndexOf(body: unknown): unknown {
  return (
    body as { result?: { project?: { selectedCandidateIndex?: unknown } } }
  )?.result?.project?.selectedCandidateIndex;
}
function errorTypeOf(body: unknown): unknown {
  return (body as { error?: { type?: unknown } })?.error?.type;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-296 candidate-cards runtime acceptance against ${BASE_URL}`);

  // Case A: PATCH {selectedCandidateIndex: 1} with the owner cookie → 2xx and
  // the response echoes the persisted value. A 500 here is the live-Worker-500
  // class on the persist path — the point of this gate.
  const patchSet = await request("PATCH", { selectedCandidateIndex: 1 }, COOKIE);
  check(
    "A: PATCH {selectedCandidateIndex:1} → 2xx, project.selectedCandidateIndex === 1",
    patchSet.status >= 200 &&
      patchSet.status < 300 &&
      selectedIndexOf(patchSet.body) === 1,
    `got ${patchSet.status} ${JSON.stringify(patchSet.body)?.slice(0, 400)}`,
  );

  // Case B: GET with the owner cookie → 2xx and the round-tripped value proves
  // migration 0060 + the hydrate.ts chain live on a real Worker.
  const get = await request("GET", undefined, COOKIE);
  check(
    "B: GET → 2xx, round-tripped project.selectedCandidateIndex === 1",
    get.status >= 200 &&
      get.status < 300 &&
      selectedIndexOf(get.body) === 1,
    `got ${get.status} ${JSON.stringify(get.body)?.slice(0, 400)}`,
  );

  // Case C: the strict Zod boundary (§2.2). A negative and a non-integer both
  // fail `.int().min(0)` → 400 validation_error, never a 500.
  const negative = await request("PATCH", { selectedCandidateIndex: -1 }, COOKIE);
  check(
    "C1: PATCH {selectedCandidateIndex:-1} → 400 validation_error",
    negative.status === 400 && errorTypeOf(negative.body) === "validation_error",
    `got ${negative.status} ${JSON.stringify(negative.body)?.slice(0, 400)}`,
  );
  const fractional = await request("PATCH", { selectedCandidateIndex: 1.5 }, COOKIE);
  check(
    "C2: PATCH {selectedCandidateIndex:1.5} → 400 validation_error",
    fractional.status === 400 &&
      errorTypeOf(fractional.body) === "validation_error",
    `got ${fractional.status} ${JSON.stringify(fractional.body)?.slice(0, 400)}`,
  );

  // Case D: no cookie → 401 authentication_error (owner gate, NOT a 500).
  const unauth = await request("PATCH", { selectedCandidateIndex: 1 });
  check(
    "D: unauthenticated PATCH → 401 authentication_error (not 500)",
    unauth.status === 401 && errorTypeOf(unauth.body) === "authentication_error",
    `got ${unauth.status} ${JSON.stringify(unauth.body)?.slice(0, 400)}`,
  );

  // Cleanup/idempotency: restore the NULL baseline so reruns start clean (the
  // seed also resets it). `.nullable()` accepts explicit null → 2xx.
  const clear = await request("PATCH", { selectedCandidateIndex: null }, COOKIE);
  check(
    "E: PATCH {selectedCandidateIndex:null} → 2xx (restore NULL baseline)",
    clear.status >= 200 &&
      clear.status < 300 &&
      selectedIndexOf(clear.body) === null,
    `got ${clear.status} ${JSON.stringify(clear.body)?.slice(0, 400)}`,
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] all candidate-cards runtime acceptance assertions passed.");
}

void main();
