/**
 * EBATT-391 §8.A runtime acceptance (Sprint 2) — browser-free gate for #618.
 *
 * Proves on a real Workers runtime that GET /api/v1/hybrid/simulations/{id}
 * withholds lead-capture PII (contactEmail/Name/Company/Phone) from a caller
 * who is not the authenticated owner, while still serving the engineering
 * payload that the anonymous calculator flow depends on.
 *
 * Node `fetch` sends NO Origin header, so this probe is immune to the
 * wrangler-route Host/Origin simulation that 403s in-browser same-origin
 * requests (auth-middleware.ts only runs the CORS check when Origin is
 * present). That is why the gate can be browser-free and still meaningful.
 *
 * SEEDING, and why it is not done over HTTP: the spec's original §8.A attached
 * the PII via POST /api/v1/hybrid/simulations/{id}/contact. That route calls
 * captureLeadAsync + sendHybridResultEmail + sendHybridAdminEmail, and — worse
 * for a gate — if the attach silently fails the columns stay NULL and R3 below
 * passes while proving nothing. This probe writes the PII straight into local
 * D1 with `wrangler d1 execute --local` and then asserts a POSITIVE CONTROL
 * (R2) that the row genuinely holds it before R3 asserts the withholding.
 *
 * Prereqs:
 *   npm ci
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc  # incl. 0025
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-ebatt-391-runtime.ts
 *
 * NOTE: `npm run preview:local` runs a full `npx opennextjs-cloudflare build`
 * first (scripts/preview-local.mjs). Run it in the FOREGROUND under a bounded
 * timeout — that build is the step that false-halted EBATT-269 with
 * DBOSMaxStepRetriesExceeded (#333). If it does not finish in budget, report
 * `partial` naming R2/R3 as unexecuted; do NOT retry and do NOT halt.
 *
 * NEVER run this against production: R1 creates a real D1 row and a real R2
 * object, and R2's seed writes lead PII. The production-safe post-deploy check
 * is read-only — see the two GETs in EBATT-391 plan §5.4.
 *
 * Exit 0 = every executed assertion passed; exit 1 = at least one failed (each
 * failure prints the status + a body slice). If the D1 steps fail, the probe
 * falls back to R1/R4/R5 only and exits 1 naming R2/R3 as unexecuted — it never
 * reports a silent pass for the assertion that matters.
 */

// Force module scope (no shared global with sibling scripts/ files).
export {};

import { execFileSync } from "node:child_process";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const LIST_PATH = "/api/v1/hybrid/simulations";

const SEED_PII = {
  email: "lead@example.com",
  name: "A Lead",
  company: "LeadCo",
  phone: "+64 21 000 000",
} as const;

/** Satisfies createSimulationSchema (src/lib/hybrid-calculator/schemas.ts) —
 *  Generator-Only topology. Literal per the probe convention: no src/ imports,
 *  so the probe cannot be made to pass by a change to app code. */
const VALID_POST_BODY = {
  topology: 1,
  controlMode: 1,
  latitude: -33.8,
  load: {
    summerLoad: Array(24).fill(40),
    winterLoad: Array(24).fill(35),
    summerSigma: 0.1,
    winterSigma: 0.1,
    hemisphere: "south",
  },
  generator: {
    nGen: 1,
    pGen: 60,
    lMin: 0.4,
    eFuel: 0.27,
    chgEff: 0.95,
    cFuel: 1.5,
  },
} as const;

interface ProbeResponse {
  status: number;
  body: unknown;
}

async function request(path: string, init?: RequestInit): Promise<ProbeResponse> {
  const res = await probeFetch(`${BASE_URL}${path}`, init ?? {});
  let body: unknown = null;
  try {
    body = JSON.parse(res.text);
  } catch {
    /* a non-JSON body is itself an assertion failure surface below */
  }
  return { status: res.status, body };
}

/** `result` is TOP-LEVEL, not nested under `data`: src/lib/api/response.ts
 *  `apiSuccess` emits `{ success, result, metadata }`. The detail exit nests
 *  the row under `simulation`; the ?download=true exit spreads it flat. */
function simulationOf(body: unknown): Record<string, unknown> | null {
  const sim = (body as { result?: { simulation?: unknown } })?.result?.simulation;
  return sim && typeof sim === "object" ? (sim as Record<string, unknown>) : null;
}

function createdIdOf(body: unknown): string | null {
  const id = (body as { result?: { id?: unknown } })?.result?.id;
  return typeof id === "string" ? id : null;
}

const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

function slice(r: ProbeResponse): string {
  return `got ${r.status} ${JSON.stringify(r.body)?.slice(0, 400)}`;
}

/** Run a statement against the LOCAL D1 and return stdout, or null if wrangler
 *  is unavailable / the local DB is missing. Never throws: an unusable local D1
 *  is handled as fallback FB-3 (skip R2/R3), not as a probe crash. */
function d1(sql: string): string | null {
  try {
    return execFileSync(
      "npx",
      [
        "wrangler",
        "d1",
        "execute",
        "DB",
        "--local",
        "--config",
        "wrangler.jsonc",
        "--command",
        sql,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
  } catch (err: unknown) {
    console.log(
      `      (local D1 unavailable: ${err instanceof Error ? err.message.slice(0, 200) : String(err)})`,
    );
    return null;
  }
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-391 #618 lead-PII withholding runtime acceptance against ${BASE_URL}`,
  );

  // R1: anonymous create — the row this probe will read back.
  const created = await request(LIST_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(VALID_POST_BODY),
  });
  const simId = createdIdOf(created.body);
  check(
    "R1: POST /api/v1/hybrid/simulations with NO credentials → 200 + a simulation id",
    created.status === 200 && simId !== null,
    slice(created),
  );

  if (!simId) {
    console.error(
      "\n[§8.A] FAILED: no simulation was created, so every later assertion would be meaningless. R2-R4 skipped.",
    );
    process.exit(1);
  }

  // Seed the PII directly (see the header for why not via the contact route).
  const idLiteral = simId.replace(/'/g, "''");
  d1(
    `UPDATE hybrid_simulations SET contact_email='${SEED_PII.email}', ` +
      `contact_name='${SEED_PII.name}', contact_company='${SEED_PII.company}', ` +
      `contact_phone='${SEED_PII.phone}' WHERE id='${idLiteral}'`,
  );

  // R2 (POSITIVE CONTROL): without this the withholding assertion is vacuous —
  // all-null columns satisfy R3 whether or not the fix exists.
  const readBack = d1(
    `SELECT contact_email FROM hybrid_simulations WHERE id='${idLiteral}'`,
  );
  const piiSeeded = readBack !== null && readBack.includes(SEED_PII.email);
  check(
    "R2 (positive control): the D1 row genuinely holds contact_email before the GET",
    piiSeeded,
    `local D1 read-back did not contain ${SEED_PII.email}: ${String(readBack).slice(0, 300)}`,
  );

  // R3 (LOAD-BEARING): the #618 assertion.
  const detail = await request(`${LIST_PATH}/${encodeURIComponent(simId)}`);
  const sim = simulationOf(detail.body);
  if (piiSeeded) {
    check(
      "R3: GET the same id with NO credentials → 200 and all four contact fields null (#618)",
      detail.status === 200 &&
        sim !== null &&
        sim.contactEmail === null &&
        sim.contactName === null &&
        sim.contactCompany === null &&
        sim.contactPhone === null,
      slice(detail),
    );
  } else {
    check(
      "R3: NOT EXECUTED — the PII seed could not be verified, so this assertion would pass vacuously (fallback FB-3)",
      false,
      "run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` and re-run; do not report R3 as covered",
    );
  }

  // R4: no over-blocking — the engineering payload is still public.
  check(
    "R4: the same response still carries the engineering payload (id, topology, status)",
    detail.status === 200 &&
      sim !== null &&
      sim.id === simId &&
      typeof sim.topology === "number" &&
      typeof sim.status === "string",
    slice(detail),
  );

  // R5: the corrected "PUBLIC" docstring on the list route is true.
  const list = await request(LIST_PATH);
  check(
    "R5: GET /api/v1/hybrid/simulations with NO credentials → 200, not 401",
    list.status === 200,
    slice(list),
  );

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] all EBATT-391 #618 runtime acceptance assertions passed.",
  );
}

void main();
