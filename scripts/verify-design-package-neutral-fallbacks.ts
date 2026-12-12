/**
 * EBATT-696 §8.A Runtime Acceptance — design-package adapter neutral fallbacks (#756).
 * Browser-free; runs against a real opennext/workerd preview whose local D1 is
 * migrated (`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`):
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- design-package-neutral-fallbacks
 *
 * `BASE_URL` is read, never assumed: a bare `npm run preview` binds wrangler's default
 * :8787, and CI passes `--port 8788`. Pass whichever port the preview prints in its
 * "Ready on http://localhost:PORT" line.
 *
 * Seed: one operator admin (`users.role = 'admin'`, `tenant_id = 'ebatt'`, verified),
 * one `user_sessions` row (tenant `ebatt`), one `memberships` row
 * (`org_ebatt`, `admin`, `operator`) so the route's operator bypass (`data/route.ts:83`)
 * skips the 402, and two `project_workflows` rows owned by that admin:
 *   LEGACY — `{"requiredCellCapacity":180,"worstCaseKt":0.85,"designMargin":1.15,
 *             "agingFactor":1.25,"cellsInSeries":60}` (no temperatureFactor,
 *             no tempMarginAdjustment).
 *   FULL   — the same plus `"temperatureFactor":1.11,"tempMarginAdjustment":1.05`.
 * All rows go through scripts/lib/local-d1-sqlite.ts `runSqlite` (delete-then-insert,
 * removed in `finally`). `requirements_json` is `'{}'`, so the builder's ambient
 * temperature is the 25 °C the advisory names.
 *
 * Legs (each prints `PASS  RA-696x` / `FAIL  RA-696x`; exit 1 on any FAIL, any 5xx):
 *   RA-696a  operator admin GET /api/v1/design-package/data?workflowId=<LEGACY> → 200,
 *            success true, result.sizingResult.worstCaseKt === 0.85 and neither
 *            `temperatureFactor` nor `tempMarginAdjustment` present (the stored partial
 *            record reaches the client unchanged, so the fallbacks decide the values).
 *   RA-696b  buildComplianceCertProps over that served payload: Kt === 1,
 *            tempMarginAdjustment === 1, ieee485Result.warnings includes the #756
 *            advisory, and both Calculation Record temperature-correction rows
 *            (buildSystemParamsRows IEEE485_KT_BASIS_LABEL; buildAssumptionsRows
 *            'Temperature Correction Factor (§6.3.2)') read '1.0000'.
 *            On the base commit this leg is red: Kt 0.85, tempMarginAdjustment 0.
 *   RA-696c  the same over <FULL> → 200; Kt === 1.11, tempMarginAdjustment === 1.05,
 *            no advisory, both rows '1.1100' (a full record is unchanged, and the 1 in
 *            RA-696b is a fallback rather than a constant).
 *   RA-696d  the same LEGACY path with no cookie, Host ebatt.ai → 401
 *            authentication_error (the route is live, so the 200s are authorisation
 *            decisions).
 *
 * What it does not prove: the React/PDF render inside a browser. #1987 fixed the
 * separate defect that used to make `IEEE485ComplianceCert` throw on this builder's
 * output (`result.worstCaseKt.toFixed(4)` on a result with no such field), and
 * `src/__tests__/design-package/calculation-record-render.test.ts` now renders the real
 * component in node; this browser-free probe still does not. The row builders above are
 * exactly what the component prints at `:102` and `:186` when it renders. The probe also
 * does not prove the content of any stored production record.
 */
import { request } from "node:http";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  buildComplianceCertProps,
  TEMPERATURE_FACTOR_FALLBACK_WARNING,
} from "../src/lib/design-package/compiler";
import {
  buildAssumptionsRows,
  buildSystemParamsRows,
} from "../src/components/tools/IEEE485ComplianceCert";
import { IEEE485_KT_BASIS_LABEL } from "../src/lib/calculations/shared/constants-public";
import type { IEEE485Result } from "../src/lib/calculations/shared/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const BASE = new URL(BASE_URL);
const DATA_PATH = "/api/v1/design-package/data";
const EBATT_HOST = "ebatt.ai";
const SQL_SAFE = /^[A-Za-z0-9@._-]{1,128}$/;
const CLIENT_HEADERS: Readonly<Record<string, string>> = {
  "user-agent": "ebatt-ra-696-probe",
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
  id: "696e0000-0000-4000-8000-000000000001",
  email: "ra696-admin-op@e2e.invalid",
  sessionId: "696e0000-0000-4000-8000-000000000001e2e696opadmincookie",
};
const LEGACY = { workflowId: "696f0000-0000-4000-8000-000000000001" };
const FULL = { workflowId: "696f0000-0000-4000-8000-000000000002" };
const LEGACY_SIZING = {
  requiredCellCapacity: 180,
  worstCaseKt: 0.85,
  designMargin: 1.15,
  agingFactor: 1.25,
  cellsInSeries: 60,
};
const FULL_SIZING = { ...LEGACY_SIZING, temperatureFactor: 1.11, tempMarginAdjustment: 1.05 };

function seed(): void {
  runSqlite(`
DELETE FROM memberships WHERE user_id = ${lit(OP_ADMIN.id)};
DELETE FROM project_workflows WHERE id IN (${[LEGACY.workflowId, FULL.workflowId].map(lit).join(", ")});
DELETE FROM user_sessions WHERE id = ${lit(OP_ADMIN.sessionId)};
DELETE FROM users WHERE id = ${lit(OP_ADMIN.id)};

INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${lit(OP_ADMIN.id)}, ${lit(OP_ADMIN.email)}, 1, 'e2e.invalid', 'business',
   'RA', '696', 'active', 'ebatt', 'admin');

INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${lit(OP_ADMIN.sessionId)}, ${lit(OP_ADMIN.id)}, 'ebatt',
   '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);

INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES (${lit(OP_ADMIN.id)}, 'org_ebatt', 'admin', 'operator');

INSERT INTO project_workflows
  (id, user_id, project_type, requirements_json, sizing_result_json,
   selected_battery_id, selected_battery_source,
   workflow_state, completed_steps)
VALUES
  (${lit(LEGACY.workflowId)}, ${lit(OP_ADMIN.id)}, 'substation', '{}',
   ${jsonLit(LEGACY_SIZING)}, NULL, NULL, 'complete', '[]'),
  (${lit(FULL.workflowId)}, ${lit(OP_ADMIN.id)}, 'substation', '{}',
   ${jsonLit(FULL_SIZING)}, NULL, NULL, 'complete', '[]');
`);
}

function cleanup(): void {
  runSqlite(`
DELETE FROM memberships WHERE user_id = ${lit(OP_ADMIN.id)};
DELETE FROM project_workflows WHERE id IN (${[LEGACY.workflowId, FULL.workflowId].map(lit).join(", ")});
DELETE FROM user_sessions WHERE id = ${lit(OP_ADMIN.sessionId)};
DELETE FROM users WHERE id = ${lit(OP_ADMIN.id)};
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
    { timeoutMs: TIMEOUT_MS, label: "EBATT-696 preview reachability (hostless)" });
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
        new Error(`EBATT-696 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`),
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface CertRows {
  kt: string | number | undefined;
  temp: string | number | undefined;
}

/** The two temperature-correction rows the component prints (`:102`, `:186`). */
function certRows(
  props: ReturnType<typeof buildComplianceCertProps>,
): CertRows {
  const result = props.ieee485Result as unknown as IEEE485Result;
  const calcs = props.calculations as unknown as Parameters<typeof buildSystemParamsRows>[1];
  const systemRows = buildSystemParamsRows(props.batterySpecs, calcs, result);
  const assumptionRows = buildAssumptionsRows(props.batterySpecs, calcs, result);
  return {
    kt: systemRows.find((row) => row.parameter === IEEE485_KT_BASIS_LABEL)?.value,
    temp: assumptionRows.find(
      (row) => row.parameter === 'Temperature Correction Factor (§6.3.2)',
    )?.value,
  };
}

interface Built {
  kt: number;
  tempMarginAdjustment: number;
  hasAdvisory: boolean;
  rows: CertRows;
}

/** Run the compiler + row builders over a route payload; null when the payload is unusable. */
function buildFrom(r: HostResponse): Built | null {
  const body = resultBody(r);
  const sizing = body.sizingResult;
  if (!isRecord(sizing)) return null;
  const requirements = isRecord(body.requirements) ? body.requirements : null;
  const props = buildComplianceCertProps(sizing, requirements);
  return {
    kt: props.calculations.temperatureFactors.Kt,
    tempMarginAdjustment: props.calculations.capacityFactors.tempMarginAdjustment,
    hasAdvisory: props.ieee485Result.warnings.includes(
      TEMPERATURE_FACTOR_FALLBACK_WARNING,
    ),
    rows: certRows(props),
  };
}

async function legs(): Promise<void> {
  const base = `${DATA_PATH}?workflowId=`;

  const legacyResponse = await call(`${base}${LEGACY.workflowId}`, EBATT_HOST, {
    cookie: OP_ADMIN.sessionId,
  });
  const fullResponse = await call(`${base}${FULL.workflowId}`, EBATT_HOST, {
    cookie: OP_ADMIN.sessionId,
  });
  const noCookieResponse = await call(`${base}${LEGACY.workflowId}`, EBATT_HOST);

  // RA-696a — the stored partial record reaches the client unchanged.
  const legacySizing = resultBody(legacyResponse).sizingResult;
  const legacyOk =
    isRecord(legacySizing) &&
    legacySizing.worstCaseKt === 0.85 &&
    !("temperatureFactor" in legacySizing) &&
    !("tempMarginAdjustment" in legacySizing);
  check(
    "RA-696a",
    legacyResponse.status === 200 && legacyResponse.json?.success === true && legacyOk,
    `legacy workflow served unchanged: ${summary(legacyResponse)}`,
  );

  // RA-696b — builder over the preview's own payload: neutral fallbacks + advisory + rows.
  const legacy = buildFrom(legacyResponse);
  check(
    "RA-696b",
    legacy !== null &&
      legacy.kt === 1 &&
      legacy.tempMarginAdjustment === 1 &&
      legacy.hasAdvisory &&
      legacy.rows.kt === "1.0000" &&
      legacy.rows.temp === "1.0000",
    legacy === null
      ? `legacy payload unusable: ${summary(legacyResponse)}`
      : `Kt=${legacy.kt} tempMarginAdjustment=${legacy.tempMarginAdjustment} advisory=${legacy.hasAdvisory} rows=${legacy.rows.kt}/${legacy.rows.temp}`,
  );

  // RA-696c — a full record is unchanged and carries no advisory.
  const full = buildFrom(fullResponse);
  check(
    "RA-696c",
    fullResponse.status === 200 &&
      fullResponse.json?.success === true &&
      full !== null &&
      full.kt === 1.11 &&
      full.tempMarginAdjustment === 1.05 &&
      !full.hasAdvisory &&
      full.rows.kt === "1.1100" &&
      full.rows.temp === "1.1100",
    full === null
      ? `full payload unusable: ${summary(fullResponse)}`
      : `Kt=${full.kt} tempMarginAdjustment=${full.tempMarginAdjustment} advisory=${full.hasAdvisory} rows=${full.rows.kt}/${full.rows.temp}`,
  );

  // RA-696d — the route is live; the 200s are authorisation decisions.
  check(
    "RA-696d",
    noCookieResponse.status === 401 &&
      noCookieResponse.json?.success === false &&
      errorBody(noCookieResponse).type === "authentication_error",
    `no cookie: ${summary(noCookieResponse)}` +
      (noCookieResponse.status === 401
        ? ""
        : "; the 200 legs above are not evidence without a live route"),
  );
}

async function main(): Promise<void> {
  await preflight();
  seed();
  try {
    console.log(
      `EBATT-696 seeded two workflows (legacy, full) + one operator admin; BASE_URL=${BASE_URL}`,
    );
    await legs();
  } finally {
    cleanup();
  }
  if (failures.length > 0) {
    console.error(`EBATT-696: ${failures.length} leg(s) failed: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log("EBATT-696: all legs passed");
}

main().catch((err: unknown) => {
  console.error(
    `FAIL  EBATT-696 probe aborted: ${err instanceof Error ? err.message : String(err)}`,
  );
  process.exit(1);
});
