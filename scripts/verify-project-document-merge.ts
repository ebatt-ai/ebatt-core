/**
 * EBATT-981 §8.A Runtime Acceptance (Sprint 2 of 2, final) — a second document's merge result
 * attributes the existing value to "previous extraction", keeps one copy of each normalised
 * standard, drops carried conflicts whose sources are equal after normalising, shows no
 * conflict for a re-upload of the same document, and lists each skipped load entry with the
 * check that failed. Browser-free, same-origin, local-D1 backed. No Anthropic key and no model
 * call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- project-document-merge
 *   npx tsx scripts/verify-project-document-merge.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra981 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them
 * in a finally gated on a `seeded` flag. It refuses a non-local BASE_URL before any SQL. Every
 * dry-run request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded
 * session resolves to the ebatt tenant.
 *
 * Legs (each prints `PASS  RA-981…` / `FAIL  RA-981…`; exit 1 on any FAIL):
 *   RA-981seed     operator, session, personal org, org_ebatt membership and both uploads read
 *                  back; a POST without a cookie answers 401 and carries no result.
 *   RA-981merge    upload A alone is not a merge; B merges with a "previous extraction" source and
 *                  one normalised standard, and drops the stale equal-after-normalising conflict.
 *   RA-981same     re-uploading A into a context holding A's own params shows no conflicts.
 *   RA-981skip     the merged upload-B preview lists each skipped entry with the check that failed.
 *   RA-981z        cleanup leaves none of the probe's ra981 rows; tenants and org_ebatt survive.
 */
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const DRY_RUN_PATH = "/api/v1/admin/ai/tool-dry-run";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-981");
let seeded = false;
let mergedResult: Record<string, unknown> | null = null;

const OP = {
  id: "ra981-op",
  email: "ra981-op@e2e.invalid",
  sessionId: "ra981-op-session",
  orgId: "org_u_ra981-op",
};
const UPLOAD_A = "ra981-up-a";
const UPLOAD_B = "ra981-up-b";
const UPLOADS = [UPLOAD_A, UPLOAD_B];

const EXTRACTED_A = JSON.stringify({
  systemVoltage: 108,
  backupDuration: 8,
  totalContinuousLoad: 23.15,
  complianceStandards: ["IEEE 485-2020"],
  loadSummary: "Standing load, continuous, 2500W, 8h",
});
const EXTRACTED_B = JSON.stringify({
  systemVoltage: 110,
  backupDuration: 8,
  complianceStandards: ["IEEE 485"],
  loadSummary:
    "Standing load, continuous, 2500W, 8h; CT, continuous, 5A; UPS, continuous, 5kVA, 60min",
});
const STALE_CONFLICT = {
  field: "complianceStandards",
  sources: [
    { value: ["IEEE 485"], source: "old-a.pdf", uploadId: UPLOAD_A },
    { value: ["IEEE 485-2020"], source: "old-b.pdf", uploadId: UPLOAD_B },
  ],
};

const uploadIds = (): string => UPLOADS.map(sqlLit).join(", ");

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname) ? null : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

/** The shared local-D1 rows the probe depends on; then, unless seed-only, the preview answers 401. */
async function preflightProblem(): Promise<string | null> {
  try {
    if (runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`).length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (runSqlite(`SELECT id FROM organisations WHERE id = ${sqlLit("org_ebatt")} AND kind = ${sqlLit("operator")}`).length !== 1) {
      return "local D1 has no operator organisation org_ebatt — run the local migrations first";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (SEED_ONLY) return null;
  const res = await probeFetch(
    `${BASE_URL}${DRY_RUN_PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-981 preview reachability (hostless)" },
  );
  return res.status === 401 ? null : `POST ${BASE_URL}${DRY_RUN_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM project_document_uploads WHERE id IN (${uploadIds()});
DELETE FROM memberships WHERE user_id = ${sqlLit(OP.id)};
DELETE FROM user_sessions WHERE id = ${sqlLit(OP.sessionId)};
DELETE FROM organisations WHERE id = ${sqlLit(OP.orgId)};
DELETE FROM users WHERE id = ${sqlLit(OP.id)};`);
}

function uploadRow(id: string, extracted: string): string {
  return `INSERT INTO project_document_uploads
  (id, user_id, org_id, filename, file_type, r2_key, file_size_bytes, status, project_type,
   extracted_params, extraction_confidence)
VALUES
  (${sqlLit(id)}, ${sqlLit(OP.id)}, ${sqlLit(OP.orgId)}, ${sqlLit(`${id}.docx`)}, 'docx',
   ${sqlLit(`ra981/${id}.docx`)}, ${sqlInt(1)}, 'review', 'substation', ${sqlLit(extracted)}, 0.9);`;
}

/** Delete-then-insert the one operator, session, personal org, membership and two uploads. */
function seed(): void {
  cleanup();
  const user = `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP.id)}, ${sqlLit(OP.email)}, 1, 'e2e.invalid', 'business', 'RA', '981', 'active', ${sqlLit("ebatt")}, 'admin');`;
  const org = `INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(OP.orgId)}, ${sqlLit("u-ra981-op")}, 'personal', 'Personal workspace', ${sqlLit(OP.id)});`;
  const membership = `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(OP.id)}, ${sqlLit("org_ebatt")}, 'admin', 'all', 1, 'operator');`;
  const session = `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(OP.sessionId)}, ${sqlLit(OP.id)}, ${sqlLit("ebatt")}, ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, ${sqlLit(OP.orgId)});`;
  const uploads = [uploadRow(UPLOAD_A, EXTRACTED_A), uploadRow(UPLOAD_B, EXTRACTED_B)].join("\n");
  runSqlite(`${user}\n${org}\n${membership}\n${session}\n${uploads}`);
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["users", 1, `SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(OP.id)}`],
    ["sessions", 1, `SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(OP.sessionId)}`],
    ["personal org", 1, `SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(OP.orgId)} AND kind = 'personal'`],
    ["org_ebatt membership", 1, `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OP.id)} AND org_id = ${sqlLit("org_ebatt")} AND role = 'admin'`],
    ["uploads", 2, `SELECT COUNT(*) AS n FROM project_document_uploads WHERE id IN (${uploadIds()})`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
  const paramsA = String(runSqlite(`SELECT extracted_params FROM project_document_uploads WHERE id = ${sqlLit(UPLOAD_A)}`)[0]
    ?.extracted_params);
  if (!paramsA.includes("IEEE 485-2020")) throw new Error("seeded upload A lost its IEEE 485-2020 standard");
  const paramsB = String(runSqlite(`SELECT extracted_params FROM project_document_uploads WHERE id = ${sqlLit(UPLOAD_B)}`)[0]
    ?.extracted_params);
  if (!paramsB.includes("CT, continuous, 5A")) throw new Error("seeded upload B lost its CT load entry");
}

interface HostResponse { status: number; raw: string; json: Record<string, unknown> | null }

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A POST with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(body: unknown, cookie?: string): Promise<HostResponse> {
  const payload = JSON.stringify(body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
    "user-agent": "ebatt-ra-981-probe",
  };
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path: DRY_RUN_PATH, method: "POST", headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? HTTP_UNKNOWN, raw, json: parseJson(raw) });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-981 POST ${DRY_RUN_PATH} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

const resultOf = (res: HostResponse): Record<string, unknown> =>
  (res.json?.result ?? {}) as Record<string, unknown>;
type ConflictSource = { value: unknown; source: string; uploadId: string };
type Conflict = { field: string; sources: ConflictSource[] };

function conflictsOf(result: Record<string, unknown>): Conflict[] {
  return Array.isArray(result.conflicts)
    ? (result.conflicts as Conflict[])
    : [];
}

const interpret = (uploadId: string, existingContext?: Record<string, unknown>): unknown => ({
  tool: "interpretProjectDocument",
  input: { uploadId, ...(existingContext ? { existingContext } : {}) },
});

/** RA-981seed: the rows read back and an unauthenticated POST is refused without a result. */
async function seedLeg(): Promise<LegVerdict> {
  seed();
  seeded = true;
  readBack();
  const anonymous = await call(interpret(UPLOAD_A));
  if (anonymous.status !== 401) return `POST with no cookie status ${anonymous.status}`;
  if (anonymous.raw.includes('"result"')) return "anonymous body contains a tool result";
  return null;
}

/** RA-981merge: A alone is not merged; B merges with a real previous source and one standard. */
async function mergeLeg(): Promise<LegVerdict> {
  const single = await call(interpret(UPLOAD_A), OP.sessionId);
  if (single.status !== 200) return `POST upload A status ${single.status}: ${single.raw.slice(0, 300)}`;
  const singleResult = resultOf(single);
  if (singleResult.merged === true) return "upload A alone reported merged === true";
  if (typeof singleResult.params !== "object" || singleResult.params === null) {
    return `upload A returned no params: ${single.raw.slice(0, 300)}`;
  }
  if ("sourceMap" in singleResult) return "upload A alone returned a sourceMap";

  const mergedRes = await call(
    interpret(UPLOAD_B, {
      params: singleResult.params,
      conflicts: [STALE_CONFLICT],
      projectTypes: ["substation"],
    }),
    OP.sessionId,
  );
  if (mergedRes.status !== 200) return `POST upload B status ${mergedRes.status}: ${mergedRes.raw.slice(0, 300)}`;
  const result = resultOf(mergedRes);
  mergedResult = result; // RA-981skip reads the same upload-B response.
  if (result.merged !== true) return `merged ${JSON.stringify(result.merged)}, expected true`;
  const mergedParams = (result.mergedParams ?? {}) as Record<string, unknown>;
  if (mergedParams.systemVoltage !== 110) {
    return `mergedParams.systemVoltage ${JSON.stringify(mergedParams.systemVoltage)}, expected 110`;
  }
  const standards = mergedParams.complianceStandards;
  if (JSON.stringify(standards) !== JSON.stringify(["IEEE 485-2020"])) {
    return `mergedParams.complianceStandards ${JSON.stringify(standards)}, expected ["IEEE 485-2020"]`;
  }

  const conflicts = conflictsOf(result);
  if (conflicts.some((conflict) => conflict.field === "complianceStandards")) {
    return "a complianceStandards conflict survived equal-after-normalising";
  }
  const voltage = conflicts.find((conflict) => conflict.field === "systemVoltage");
  if (!voltage) return `no systemVoltage conflict: ${JSON.stringify(conflicts)}`;
  if (voltage.sources.length !== 2) return `systemVoltage has ${voltage.sources.length} sources, expected 2`;
  const [previous, incoming] = voltage.sources;
  if (previous.value !== 108 || previous.source !== "previous extraction" || previous.uploadId !== "previous") {
    return `first systemVoltage source ${JSON.stringify(previous)}, expected 108 from previous extraction`;
  }
  if (incoming.value !== 110 || incoming.uploadId !== UPLOAD_B) {
    return `second systemVoltage source ${JSON.stringify(incoming)}, expected 110 from ${UPLOAD_B}`;
  }
  for (const conflict of conflicts) {
    for (const source of conflict.sources) {
      if (typeof source.source !== "string" || source.source.trim() === "") {
        return `conflict ${conflict.field} keeps a blank source label`;
      }
      if (source.value === null || source.value === undefined) {
        return `conflict ${conflict.field} keeps a null value`;
      }
    }
  }
  return null;
}

/** RA-981skip: the merged upload-B preview lists each skipped entry with the check that failed. */
async function skipLeg(): Promise<LegVerdict> {
  if (mergedResult === null) return "no merged upload-B result from RA-981merge";
  const loadSteps = mergedResult.loadSteps as Record<string, unknown> | undefined;
  if (!loadSteps) return "the merged upload-B result carries no loadSteps";
  if (loadSteps.status !== "ok") return `loadSteps.status ${JSON.stringify(loadSteps.status)}, expected "ok"`;
  const steps = Array.isArray(loadSteps.steps) ? loadSteps.steps : [];
  if (steps.length !== 1) return `loadSteps.steps ${JSON.stringify(steps)}, expected exactly one step`;
  if (loadSteps.skippedCount !== 2) return `loadSteps.skippedCount ${JSON.stringify(loadSteps.skippedCount)}, expected 2`;
  const expected = [
    { entry: "CT, continuous, 5A", reason: "no_duration" },
    { entry: "UPS, continuous, 5kVA, 60min", reason: "unparseable" },
  ];
  if (JSON.stringify(loadSteps.skipped) !== JSON.stringify(expected)) {
    return `loadSteps.skipped ${JSON.stringify(loadSteps.skipped)}, expected ${JSON.stringify(expected)}`;
  }
  return null;
}

/** RA-981same: re-uploading A into its own params shows no conflicts. */
async function sameLeg(): Promise<LegVerdict> {
  const single = await call(interpret(UPLOAD_A), OP.sessionId);
  if (single.status !== 200) return `POST upload A status ${single.status}: ${single.raw.slice(0, 300)}`;
  const singleResult = resultOf(single);
  const res = await call(
    interpret(UPLOAD_A, { params: singleResult.params, projectTypes: ["substation"] }),
    OP.sessionId,
  );
  if (res.status !== 200) return `same-document POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = resultOf(res);
  if (result.merged !== true) return `merged ${JSON.stringify(result.merged)}, expected true`;
  const conflicts = conflictsOf(result);
  if (conflicts.length !== 0) return `same-document merge kept ${conflicts.length} conflict(s)`;
  const standards = (result.mergedParams as Record<string, unknown> | undefined)?.complianceStandards;
  if (JSON.stringify(standards) !== JSON.stringify(["IEEE 485-2020"])) {
    return `same-document standards ${JSON.stringify(standards)}, expected ["IEEE 485-2020"]`;
  }
  return null;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(OP.id)}`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(OP.sessionId)}`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OP.id)}`) +
    count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(OP.orgId)}`) +
    count(`SELECT COUNT(*) AS n FROM project_document_uploads WHERE id IN (${uploadIds()})`)
  );
}

function safeCleanup(): void {
  if (!seeded) return;
  try {
    cleanup();
    seeded = false;
  } catch (err) {
    console.error(`EBATT-981 cleanup failed: ${errorText(err)}`);
  }
}

function sharedRowsSurvive(): string | null {
  const sharedTenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
  const sharedOrg = count("SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'");
  if (sharedTenant !== 1) return `shared tenants rows ${sharedTenant}, expected 1`;
  if (sharedOrg !== 1) return `shared org_ebatt rows ${sharedOrg}, expected 1`;
  return null;
}

/** RA-981z: cleanup leaves none of the probe's rows; the shared tenant and org_ebatt survive. */
function cleanupLeg(): LegVerdict {
  const leftover = leftoverRows();
  if (leftover !== 0) return `left ${leftover} seeded row(s)`;
  return sharedRowsSurvive();
}

async function seedOnly(): Promise<void> {
  const problem = await preflightProblem();
  if (problem) {
    probe.fail("981seed", problem);
    probe.finish();
    return;
  }
  try {
    seed();
    seeded = true;
    readBack();
    cleanup();
    seeded = false;
    const leftover = leftoverRows();
    const shared = sharedRowsSurvive();
    probe.check(
      "981seed",
      leftover === 0 && shared === null,
      leftover === 0 && shared === null
        ? "seeded and read back 1 user, 1 session, 1 personal org, 1 org_ebatt membership, 2 uploads; cleanup left 0 rows"
        : `${leftover} seeded row(s) remain; ${shared ?? "shared rows intact"}`,
    );
  } catch (err) {
    probe.fail("981seed", errorText(err));
  } finally {
    safeCleanup();
  }
  probe.finish();
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("981-pre", host);
    probe.finish();
    return;
  }
  if (SEED_ONLY) return seedOnly();

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("981-pre", problem);
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("981seed", seedLeg);
  if (!seedOk) {
    safeCleanup();
    probe.finish();
    return;
  }

  try {
    await probe.leg("981merge", mergeLeg);
    await probe.leg("981skip", skipLeg);
    await probe.leg("981same", sameLeg);
  } finally {
    safeCleanup();
  }
  const cleanupProblem = cleanupLeg();
  probe.check("981z", cleanupProblem === null, cleanupProblem ?? "0 seeded rows; shared rows intact");
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-981 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
