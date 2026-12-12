/**
 * EBATT-661 §8.A Runtime Acceptance — the logistics PDF summary reads what the step
 * stored (ebatt-bugfix-2026-11e item BF11E_1). Browser-free; runs against a real
 * opennext/workerd preview whose local D1 is migrated (`npx wrangler d1 migrations apply
 * DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- bf11e-logistics-input
 *
 * `BASE_URL` is read, never assumed: a bare `npm run preview` binds wrangler's default
 * :8787, and CI passes `--port 8788`. Pass whichever port the preview prints in its
 * "Ready on http://localhost:PORT" line.
 *
 * Seed: one operator admin (`users.role = 'admin'`, `tenant_id = 'ebatt'`, verified),
 * one `user_sessions` row (tenant `ebatt`), one `memberships` row
 * (`org_ebatt`, `admin`, `operator`), a second user with no session, and three
 * `project_workflows` rows — new-shape (`input_params.calculationInput` present), legacy
 * (no `calculationInput`, `containerization.totalBatteriesLoaded: 40`) and foreign (owned
 * by the second user). All rows go through scripts/lib/local-d1-sqlite.ts `runSqlite`
 * (delete-then-insert, removed in `finally`). Every session's tenant is `ebatt`,
 * matching the request Host `ebatt.ai`.
 *
 * Legs (each prints `PASS  RA-661x` / `FAIL  RA-661x`; exit 1 on any FAIL, any 5xx):
 *   RA-661a  operator admin GET /api/v1/design-package/data?workflowId=<new> → 200,
 *            result.steps[0].input_params.calculationInput deep-equals the seeded input
 *            and input_params.destinationCountry === 'NZ'.
 *   RA-661b  same session, <legacy> → 200, input_params has no `calculationInput` key
 *            and containerization.totalBatteriesLoaded === 40.
 *   RA-661c  no cookie, same path → 401 authentication_error (the route is live, so the
 *            200s above are authorisation decisions, not a missing route).
 *   RA-661d  operator admin requests <foreign> → 404 validation_error "Workflow not
 *            found" (the 200s are row-scoped; the route is not echoing a fixture).
 *   RA-661e  the pure reader `buildLogisticsInputSummary` run over the `input_params`
 *            the preview returned for the new-shape row: chemistry LiFePO4, quantity 40,
 *            transport sea, weight 62.5, dimensions 600/400/300, origin CN, destination NZ.
 *   RA-661f  the same reader over the preview's legacy payload: quantity 40; chemistry,
 *            weight, dimensions, transport and origin all undefined (on main it returns
 *            VRLA / 1 / sea / 0, so this leg is red before the fix).
 *
 * SCOPE. The writer `executeLogisticsStep` is reachable only through the AI tool
 * `executeWorkflowLogistics` (`src/lib/ai/tools/workflow-optional-tools.ts:30-47`), which
 * `createAllTools` registers only with `includeWorkflow: true`; that defaults to false
 * (`src/lib/ai/tools/index.ts:139-142`) and no production caller sets it, so there is no
 * HTTP write path to exercise. The reader's other consumers are client-only:
 * `compilePackageBlob` is dynamically imported from `DesignPackageDetailClient.tsx:83` and
 * `compiler.tsx:1-9` requires `{ ssr: false }` because `@react-pdf/renderer` needs a
 * browser; `compileAndFilePackage` has no caller. Therefore this probe proves the
 * stored → route → reader path; the PDF rows are proved by the real render tests
 * (T6/T7), not by a browser leg.
 *
 * What it does not prove: the production writer (no live registration), the React/PDF
 * render inside a browser session, and the content of any already-stored row outside
 * these fixtures.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { buildLogisticsInputSummary } from "../src/lib/design-package/logistics-input-summary";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const DATA_PATH = "/api/v1/design-package/data";
const EBATT_HOST = "ebatt.ai";
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-661-probe",
  "x-forwarded-for": "127.0.0.1",
};
const HTTP_UNKNOWN = 0;
const DETAIL_MAX_CHARS = 400;

/** Scalar values only (`SQL_SAFE`); JSON payloads go through `jsonLit()`. */
function lit(value: string): string {
  if (!SQL_SAFE.test(value)) {
    throw new Error(`refusing to interpolate into SQL: ${JSON.stringify(value)}`);
  }
  return `'${value}'`;
}

/**
 * A JSON text literal. `lit()` accepts only `[A-Za-z0-9@._-]`, which JSON is not, so
 * this quoting helper exists separately and refuses anything that could break out of
 * the single-quoted SQL string.
 */
function jsonLit(value: unknown): string {
  const json = JSON.stringify(value);
  if (/[';]/.test(json)) {
    throw new Error(`refusing to interpolate JSON into SQL: ${json.slice(0, 80)}`);
  }
  return `'${json}'`;
}

const OP_ADMIN = {
  id: "661e0000-0000-4000-8000-000000000001",
  email: "ra661-admin-op@e2e.invalid",
  sessionId: "661e0000-0000-4000-8000-000000000001e2e661opadmincookie",
  workflowId: "661f0000-0000-4000-8000-000000000001",
};
const OTHER_USER = {
  id: "661e0000-0000-4000-8000-000000000002",
  email: "ra661-other@e2e.invalid",
  workflowId: "661f0000-0000-4000-8000-000000000002",
};
const FOREIGN = {
  workflowId: "661f0000-0000-4000-8000-000000000003",
};
const LEGACY_WORKFLOW_ID = "661f0000-0000-4000-8000-000000000004";

/** The seeded new-shape `input_params` (stored by the fixed executor's shape). */
const HAZMAT = {
  unNumber: "UN3480",
  properShippingName: "Lithium ion batteries",
  hazardClass: "9",
  packingGroup: null,
  requiredLabels: ["Class 9 Lithium Battery"],
  requiredDocuments: ["Dangerous Goods Declaration"],
  transportRestrictions: { sea: "IMDG", road: "ADR", air: "IATA" },
  specialProvisions: ["SP188"],
};
const CONTAINERIZATION = {
  containerType: "40ft_hc",
  batteriesPerPallet: 24,
  stackingLevels: 3,
  palletsRequired: 2,
  containersRequired: 1,
  totalBatteriesLoaded: 40,
  volumeUtilizationPercent: 12.5,
  weightUtilizationPercent: 30,
  palletsPerContainer: 10,
  wastedCapacity: 4,
};
const CALCULATION_INPUT = {
  chemistry: "LiFePO4",
  batteryWeightKg: 62.5,
  batteryDimensions: { lengthMm: 600, widthMm: 400, heightMm: 300 },
  quantity: 40,
  palletType: "EUR",
  transportMode: "sea",
  originCountry: "CN",
  destinationCountry: "NZ",
};
const NEW_INPUT_PARAMS = {
  hazmat: HAZMAT,
  containerization: CONTAINERIZATION,
  destinationCountry: "NZ",
  calculationInput: CALCULATION_INPUT,
};
const LEGACY_INPUT_PARAMS = {
  hazmat: HAZMAT,
  containerization: CONTAINERIZATION,
  destinationCountry: "NZ",
};

function completedSteps(inputParams: Record<string, unknown>): unknown[] {
  return [{ step: "logistics", status: "complete", input_params: inputParams }];
}

function sqlList(): string {
  return [OP_ADMIN.id, OTHER_USER.id].map((id) => lit(id)).join(", ");
}

function seed(): void {
  runSqlite(`
DELETE FROM memberships WHERE user_id IN (${sqlList()});
DELETE FROM project_workflows WHERE id IN (${[OP_ADMIN.workflowId, OTHER_USER.workflowId, FOREIGN.workflowId, LEGACY_WORKFLOW_ID].map(lit).join(", ")});
DELETE FROM user_sessions WHERE id = ${lit(OP_ADMIN.sessionId)};
DELETE FROM users WHERE id IN (${sqlList()});

INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(OP_ADMIN.id)}, ${lit(OP_ADMIN.email)}, 1, 'e2e.invalid', 'business',
   'RA', '661', 'active', 'ebatt', 'admin'),
  (${lit(OTHER_USER.id)}, ${lit(OTHER_USER.email)}, 1, 'e2e.invalid', 'business',
   'RA', '661', 'active', 'ebatt', 'user');

INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(OP_ADMIN.sessionId)}, ${lit(OP_ADMIN.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);

INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(OP_ADMIN.id)}, 'org_ebatt', 'admin', 'operator');

INSERT INTO project_workflows
  (id, user_id, project_type, requirements_json,
   selected_battery_id, selected_battery_source,
   workflow_state, completed_steps)
VALUES
  (${lit(OP_ADMIN.workflowId)}, ${lit(OP_ADMIN.id)}, 'substation', '{}',
   NULL, NULL, 'complete', ${jsonLit(completedSteps(NEW_INPUT_PARAMS))}),
  (${lit(LEGACY_WORKFLOW_ID)}, ${lit(OP_ADMIN.id)}, 'substation', '{}',
   NULL, NULL, 'complete', ${jsonLit(completedSteps(LEGACY_INPUT_PARAMS))}),
  (${lit(FOREIGN.workflowId)}, ${lit(OTHER_USER.id)}, 'substation', '{}',
   NULL, NULL, 'complete', ${jsonLit(completedSteps(LEGACY_INPUT_PARAMS))});
`);
}

function cleanup(): void {
  runSqlite(`
DELETE FROM memberships WHERE user_id IN (${sqlList()});
DELETE FROM project_workflows WHERE id IN (${[OP_ADMIN.workflowId, OTHER_USER.workflowId, FOREIGN.workflowId, LEGACY_WORKFLOW_ID].map(lit).join(", ")});
DELETE FROM user_sessions WHERE id = ${lit(OP_ADMIN.sessionId)};
DELETE FROM users WHERE id IN (${sqlList()});
`);
}

/**
 * Abort with a named failure rather than letting every leg misreport when the preview
 * is not migrated or not answering. The reachability check is hostless, so an
 * unauthenticated design-package read must be 401.
 */
async function preflight(): Promise<void> {
  const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${lit(EBATT_HOST)}`);
  if (tenant.length !== 1) {
    throw new Error(
      `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`,
    );
  }
  const operatorOrg = runSqlite(
    `SELECT id FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`,
  );
  if (operatorOrg.length !== 1) {
    throw new Error(
      "local D1 has no operator organisation org_ebatt — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first",
    );
  }
  const res = await probeFetch(`${BASE_URL}${DATA_PATH}`, {},
    { timeoutMs: TIMEOUT_MS, label: "EBATT-661 preview reachability (hostless)" });
  if (res.status !== 401) {
    throw new Error(
      `GET ${BASE_URL}${DATA_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`,
    );
  }
}

interface HostResponse {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  json: Record<string, unknown> | null;
  raw: string;
}
interface CallOptions {
  cookie?: string;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null; // non-JSON: legs report raw
  }
}

/** A request with an explicit Host header (node:http; fetch cannot set Host). */
function call(path: string, host: string, opts: CallOptions = {}): Promise<HostResponse> {
  const headers: Record<string, string> = {
    ...CLIENT_HEADERS,
    host,
    connection: "close",
    "accept-encoding": "identity",
  };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method: "GET", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({
            status: res.statusCode ?? HTTP_UNKNOWN,
            headers: res.headers,
            json: parseJson(raw),
            raw,
          });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(
        new Error(`EBATT-661 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`),
      ),
    );
    req.on("error", reject);
    req.end();
  });
}

const clip = (v: unknown): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return s.length > DETAIL_MAX_CHARS ? `${s.slice(0, DETAIL_MAX_CHARS)}…` : s;
};
const failures: string[] = [];
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`);
  if (!ok) failures.push(name);
}

const errorBody = (r: HostResponse): Record<string, unknown> =>
  (r.json?.error ?? {}) as Record<string, unknown>;
const resultBody = (r: HostResponse): Record<string, unknown> =>
  (r.json?.result ?? {}) as Record<string, unknown>;

function summary(r: HostResponse): string {
  return `${r.status} ${clip(r.raw)}`;
}

/** The single stored logistics step's `input_params`, or null. */
function logisticsParams(r: HostResponse): Record<string, unknown> | null {
  const steps = resultBody(r).steps;
  if (!Array.isArray(steps) || steps.length !== 1) return null;
  const entry = steps[0] as Record<string, unknown>;
  if (entry.step !== "logistics" || entry.status !== "complete") return null;
  const params = entry.input_params;
  return typeof params === "object" && params !== null && !Array.isArray(params)
    ? (params as Record<string, unknown>)
    : null;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const aKeys = Object.keys(a as Record<string, unknown>).sort();
  const bKeys = Object.keys(b as Record<string, unknown>).sort();
  if (aKeys.length !== bKeys.length || aKeys.some((k, i) => k !== bKeys[i])) return false;
  return aKeys.every((k) =>
    deepEqual(
      (a as Record<string, unknown>)[k],
      (b as Record<string, unknown>)[k],
    ),
  );
}

async function legs(): Promise<void> {
  const base = `${DATA_PATH}?workflowId=`;

  const a = await call(`${base}${OP_ADMIN.workflowId}`, EBATT_HOST, {
    cookie: OP_ADMIN.sessionId,
  });
  const b = await call(`${base}${LEGACY_WORKFLOW_ID}`, EBATT_HOST, {
    cookie: OP_ADMIN.sessionId,
  });
  const c = await call(`${base}${OP_ADMIN.workflowId}`, EBATT_HOST);
  const d = await call(`${base}${FOREIGN.workflowId}`, EBATT_HOST, {
    cookie: OP_ADMIN.sessionId,
  });

  const aParams = logisticsParams(a);
  check(
    "RA-661a",
    a.status === 200 &&
      a.json?.success === true &&
      aParams !== null &&
      deepEqual(aParams.calculationInput, CALCULATION_INPUT) &&
      aParams.destinationCountry === "NZ",
    `new-shape workflow: ${summary(a)}`,
  );

  const bParams = logisticsParams(b);
  const bContainer = (bParams?.containerization ?? {}) as Record<string, unknown>;
  check(
    "RA-661b",
    b.status === 200 &&
      b.json?.success === true &&
      bParams !== null &&
      !("calculationInput" in bParams) &&
      bContainer.totalBatteriesLoaded === 40,
    `legacy workflow: ${summary(b)}`,
  );

  check(
    "RA-661c",
    c.status === 401 &&
      c.json?.success === false &&
      errorBody(c).type === "authentication_error",
    `no cookie: ${summary(c)}` +
      (c.status === 401 ? "" : "; the 200 legs above are not evidence without a live route"),
  );

  check(
    "RA-661d",
    d.status === 404 &&
      d.json?.success === false &&
      errorBody(d).type === "validation_error" &&
      errorBody(d).message === "Workflow not found",
    `foreign workflow: ${summary(d)}` +
      (d.status === 404 ? "" : "; the 200 legs above are not row-scoped"),
  );

  const newSummary = aParams ? buildLogisticsInputSummary(aParams) : null;
  check(
    "RA-661e",
    newSummary !== null &&
      newSummary.chemistry === "LiFePO4" &&
      newSummary.quantity === 40 &&
      newSummary.transportMode === "sea" &&
      newSummary.batteryWeightKg === 62.5 &&
      deepEqual(newSummary.batteryDimensions, { lengthMm: 600, widthMm: 400, heightMm: 300 }) &&
      newSummary.originCountry === "CN" &&
      newSummary.destinationCountry === "NZ",
    `reader over preview payload: ${clip(newSummary)}`,
  );

  const legacySummary = bParams ? buildLogisticsInputSummary(bParams) : null;
  check(
    "RA-661f",
    legacySummary !== null &&
      legacySummary.quantity === 40 &&
      legacySummary.chemistry === undefined &&
      legacySummary.batteryWeightKg === undefined &&
      legacySummary.batteryDimensions === undefined &&
      legacySummary.transportMode === undefined &&
      legacySummary.originCountry === undefined,
    `reader over legacy preview payload: ${clip(legacySummary)}` +
      (legacySummary !== null && legacySummary.chemistry !== undefined
        ? "; the reader still invents a value for a legacy step"
        : ""),
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(
      `EBATT-661 seeded three workflows (new-shape, legacy, foreign) + one operator admin + one other user; BASE_URL=${BASE_URL}`,
    );
    await legs();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-661: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-661: all legs passed");
}

main().catch((err: unknown) => {
  console.error(
    `FAIL  EBATT-661 probe aborted: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
