/**
 * EBATT-781 §8.A Runtime Acceptance — RFIs and transmittals work on a project made through
 * "New project" (a project_contexts row), and a project_workflows id is refused the same way a
 * non-owner is. Browser-free, same-origin, against a Workers preview whose local D1 is migrated
 * through 0106 and carries the shared EBATT-340 identity (leg 0300):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run preview -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-781-comms-new-project
 * Setup: the owner POSTs /api/v1/projects (the real "New project" path) -> 201, P = its id.
 * Legs: RA-781a owner raises an RFI on P -> 201 (the falsifier; 403 before Sprint 4);
 * RA-781b the non-owner -> 403 authorization_error; RA-781c the owner on a workflow id W -> 403 with
 * the same error as 781b and no D1_ERROR / FOREIGN KEY text; RA-781d the owner's RFI list on P holds
 * the RFI; RA-781e owner issues a transmittal to a PORTAL vendor -> 201; RA-781f the non-owner -> 403
 * and the owner's list count stays 1; RA-781g the vendor's portal RFI list holds the RFI;
 * RA-781h D1 stores the RFI on P and rfis.project_id references project_contexts.
 * Local-only: a non-local BASE_URL is one FAIL before any write. A FAIL prints status and field
 * values, never a response body. P is left in place (as the EBATT-535 probe leaves its own); every
 * comms row under any `E2E RA-781 New project` of the fixture owner and every 781e… row is removed
 * before setup and in `finally`, and a non-zero remainder is FAIL RA-781-cleanup, because a
 * transmittal item left on FIXTURE.docVersionId would break the shared seed's re-run.
 * `FIXTURE_781`, `seed` and `cleanup` are exported; `main()` runs only when invoked directly.
 */
import { createProbe, errorText, type LegVerdict, type Probe } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../src/lib/auth/types";

/** This probe's own rows; namespace 781e… and manufacturer 7810000 are read by no other leg. */
export const FIXTURE_781 = {
  manufacturerId: 7810000,
  manufacturerUserId: "781e0000-0000-4000-8000-000000000011",
  vendorSessionId: "781e0000-0000-4000-8000-000000000012",
  workflowId: "781e0000-0000-4000-8000-000000000031",
  projectName: "E2E RA-781 New project",
} as const;

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const FAR_FUTURE = 4102444800;
const MFR = sqlInt(FIXTURE_781.manufacturerId);
const MFR_USER = sqlLit(FIXTURE_781.manufacturerUserId);
const VENDOR_SESSION = sqlLit(FIXTURE_781.vendorSessionId);
const WORKFLOW = sqlLit(FIXTURE_781.workflowId);

type Json = Record<string, unknown>;
interface Resp { status: number; json: Json | null; text: string }
type Call = (method: "GET" | "POST", path: string, cookie: string, body?: unknown) => Promise<Resp>;

/** Every project this probe ever created (all named FIXTURE_781.projectName), plus P when known. */
function projectSet(projectId?: string): string {
  const named = `SELECT id FROM project_contexts WHERE user_id = ${sqlLit(FIXTURE.userId)} AND name = ${sqlLit(FIXTURE_781.projectName)}`;
  return projectId ? `${named} UNION SELECT ${sqlLit(projectId)}` : named;
}

/** Deletes this probe's comms rows (child-first) and its 781e… fixtures; leaves the projects. */
export function cleanup(projectId?: string): void {
  const ps = projectSet(projectId);
  const txs = `SELECT id FROM transmittals WHERE project_id IN (${ps})`;
  runSqlite(`DELETE FROM transmittal_acks WHERE recipient_id IN (SELECT id FROM transmittal_recipients WHERE transmittal_id IN (${txs}));
DELETE FROM transmittal_recipients WHERE transmittal_id IN (${txs});
DELETE FROM transmittal_items WHERE transmittal_id IN (${txs});
DELETE FROM transmittals WHERE project_id IN (${ps});
DELETE FROM rfi_responses WHERE rfi_id IN (SELECT id FROM rfis WHERE project_id IN (${ps}));
DELETE FROM rfi_links WHERE rfi_id IN (SELECT id FROM rfis WHERE project_id IN (${ps}));
DELETE FROM rfis WHERE project_id IN (${ps});
DELETE FROM message_attachments WHERE message_id IN (SELECT id FROM messages WHERE project_id IN (${ps}));
DELETE FROM messages WHERE project_id IN (${ps});
DELETE FROM threads WHERE project_id IN (${ps});
DELETE FROM manufacturer_sessions WHERE id = ${VENDOR_SESSION};
DELETE FROM manufacturer_users WHERE id = ${MFR_USER};
DELETE FROM manufacturers WHERE id = ${MFR};
DELETE FROM project_workflows WHERE id = ${WORKFLOW};`);
}

/** Rows cleanup() should have removed; 0 after a correct cleanup. */
export function remaining(projectId?: string): number {
  const ps = projectSet(projectId);
  const rows = runSqlite(`SELECT
  (SELECT count(*) FROM transmittals WHERE project_id IN (${ps}))
  + (SELECT count(*) FROM rfis WHERE project_id IN (${ps}))
  + (SELECT count(*) FROM messages WHERE project_id IN (${ps}))
  + (SELECT count(*) FROM threads WHERE project_id IN (${ps}))
  + (SELECT count(*) FROM transmittal_items WHERE version_id = ${sqlLit(FIXTURE.docVersionId)} AND transmittal_id NOT IN (SELECT id FROM transmittals))
  + (SELECT count(*) FROM manufacturer_sessions WHERE id = ${VENDOR_SESSION})
  + (SELECT count(*) FROM manufacturer_users WHERE id = ${MFR_USER})
  + (SELECT count(*) FROM manufacturers WHERE id = ${MFR})
  + (SELECT count(*) FROM project_workflows WHERE id = ${WORKFLOW}) AS n;`);
  return Number(rows[0]?.n ?? -1);
}

/** Seeds the PORTAL vendor (manufacturer, user, live session) and the owner's workflow W. */
export function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO manufacturers (id, name) VALUES (${MFR}, ${sqlLit("E2E RA-781 Vendor")});
INSERT INTO manufacturer_users (id, manufacturer_id, email, role, email_verified, account_status)
  VALUES (${MFR_USER}, ${MFR}, ${sqlLit("e2e-ra-781-vendor@ebatt.ai")}, 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active)
  VALUES (${VENDOR_SESSION}, ${MFR_USER}, ${sqlInt(FAR_FUTURE)}, 1);
INSERT INTO project_workflows (id, user_id) VALUES (${WORKFLOW}, ${sqlLit(FIXTURE.userId)});`);
}

const parseJson = (text: string): Json | null => {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" ? (value as Json) : null;
  } catch {
    return null;
  }
};

const objectAt = (j: Json | null, key: string): Json | null => {
  const v = j?.[key];
  return v !== null && typeof v === "object" ? (v as Json) : null;
};
const resultOf = (r: Resp): Json | null => objectAt(r.json, "result");
const errorOf = (r: Resp): Json | null => objectAt(r.json, "error");
const errorType = (r: Resp): string => String(errorOf(r)?.type ?? "absent");

function makeCall(baseUrl: string, timeoutMs: number): Call {
  return async (method, path, cookie, body) => {
    const headers: Record<string, string> = { cookie };
    if (body !== undefined) headers["content-type"] = "application/json";
    const response = await probeFetch(
      `${baseUrl}${path}`,
      { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
      { timeoutMs, retries: 0, label: `EBATT-781 ${method} ${path}` },
    );
    return { status: response.status, json: parseJson(response.text), text: response.text };
  };
}

const ownerCookie = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
const nonOwnerCookie = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.nonOwnerSessionId}`;
const vendorCookie = `ebatt_mfr_session=${FIXTURE_781.vendorSessionId}`;

const rfiBody = (projectId: string): Json => ({
  projectId,
  title: "E2E RA-781 RFI",
  raisedByPartyId: FIXTURE.userId,
  createdBy: FIXTURE.userId,
  initialMessage: "E2E RA-781 question",
});

const transmittalBody = (projectId: string): Json => ({
  projectId,
  subject: "E2E RA-781 transmittal",
  purposeCode: "IFI",
  issuedBy: FIXTURE.userId,
  items: [{ versionId: FIXTURE.docVersionId, requiredAction: "REVIEW" }],
  recipients: [{ partyId: String(FIXTURE_781.manufacturerId), deliveryMethod: "PORTAL" }],
});

/** A 403 authorization_error with no `result`; null when that holds. */
function refused(label: string, r: Resp): LegVerdict {
  if (r.status !== 403) return `${label}: HTTP ${r.status}, expected 403`;
  if (errorType(r) !== "authorization_error") return `${label}: error.type=${errorType(r)}`;
  return resultOf(r) === null ? null : `${label}: result present on a refusal`;
}

const idsOf = (r: Resp): string[] => {
  const rfis = resultOf(r)?.rfis;
  return Array.isArray(rfis) ? rfis.map((x) => String((x as Json | null)?.id ?? "")) : [];
};

/** Setup: the owner creates P through POST /api/v1/projects. Returns P or throws. */
async function createProject(call: Call): Promise<string> {
  const r = await call("POST", "/api/v1/projects", ownerCookie, { name: FIXTURE_781.projectName });
  const id = objectAt(resultOf(r), "project")?.id;
  if (r.status !== 201 || typeof id !== "string") {
    throw new Error(`POST /api/v1/projects: HTTP ${r.status}, error.type=${errorType(r)}, project.id=${typeof id}`);
  }
  return id;
}

/** RA-781a to RA-781h, in order; each later leg FAILs (never skips) when its input is missing. */
async function runLegs(probe: Probe, call: Call, p: string): Promise<void> {
  let rfiId: string | null = null;
  let refusal781b: Json | null = null;
  const missing = (what: string): string => `${what} missing (an earlier leg failed)`;

  await probe.leg("781a", async () => {
    const r = await call("POST", "/api/v1/rfis", ownerCookie, rfiBody(p));
    const id = resultOf(r)?.rfiId;
    if (r.status !== 201 || typeof id !== "string") return `owner POST rfis: HTTP ${r.status}, error.type=${errorType(r)}, rfiId=${typeof id}`;
    rfiId = id;
    return null;
  });
  await probe.leg("781b", async () => {
    const r = await call("POST", "/api/v1/rfis", nonOwnerCookie, rfiBody(p));
    refusal781b = errorOf(r);
    return refused("non-owner POST rfis", r);
  });
  await probe.leg("781c", async () => {
    const r = await call("POST", "/api/v1/rfis", ownerCookie, rfiBody(FIXTURE_781.workflowId));
    const verdict = refused("owner POST rfis on workflow W", r);
    if (verdict) return verdict;
    if (/D1_ERROR|FOREIGN KEY/.test(r.text)) return "workflow refusal carries D1_ERROR or FOREIGN KEY text";
    if (refusal781b === null) return missing("RA-781b's error");
    return JSON.stringify(errorOf(r)) === JSON.stringify(refusal781b)
      ? null
      : `error differs from RA-781b's: type=${errorType(r)}, message equal=${String(errorOf(r)?.message === (refusal781b as Json).message)}`;
  });
  await probe.leg("781d", async () => {
    if (rfiId === null) return missing("rfiId");
    const r = await call("GET", `/api/v1/rfis?projectId=${encodeURIComponent(p)}`, ownerCookie);
    if (r.status !== 200) return `owner GET rfis: HTTP ${r.status}, error.type=${errorType(r)}`;
    const ids = idsOf(r);
    return ids.includes(rfiId) ? null : `RFI absent from the owner's list of ${ids.length}`;
  });
  await probe.leg("781e", async () => {
    const r = await call("POST", "/api/v1/transmittals", ownerCookie, transmittalBody(p));
    const id = resultOf(r)?.transmittalId;
    return r.status === 201 && typeof id === "string"
      ? null
      : `owner POST transmittals: HTTP ${r.status}, error.type=${errorType(r)}, transmittalId=${typeof id}`;
  });
  await probe.leg("781f", async () => {
    const verdict = refused("non-owner POST transmittals", await call("POST", "/api/v1/transmittals", nonOwnerCookie, transmittalBody(p)));
    if (verdict) return verdict;
    const r = await call("GET", `/api/v1/transmittals?projectId=${encodeURIComponent(p)}`, ownerCookie);
    const count = resultOf(r)?.count;
    return r.status === 200 && count === 1 ? null : `owner GET transmittals: HTTP ${r.status}, count=${String(count)}, expected 1`;
  });
  await probe.leg("781g", async () => {
    if (rfiId === null) return missing("rfiId");
    const r = await call("GET", "/api/v1/manufacturer/rfis", vendorCookie);
    if (r.status !== 200) return `vendor GET manufacturer/rfis: HTTP ${r.status}, error.type=${errorType(r)}`;
    const ids = idsOf(r);
    return ids.includes(rfiId) ? null : `RFI absent from the vendor's list of ${ids.length}`;
  });
  await probe.leg("781h", async () => {
    if (rfiId === null) return missing("rfiId");
    const stored = runSqlite(`SELECT project_id AS v FROM rfis WHERE id = ${sqlLit(rfiId)};`)[0]?.v;
    if (stored !== p) return `rfis.project_id=${String(stored)}, expected P`;
    const fks = runSqlite("PRAGMA foreign_key_list(rfis);");
    const ok = fks.some((fk) => fk.from === "project_id" && fk.table === "project_contexts");
    return ok ? null : `no rfis.project_id -> project_contexts FK among ${fks.length} foreign keys`;
  });
}

async function main(): Promise<void> {
  const baseUrl = process.env.BASE_URL ?? "http://localhost:8788";
  const probe = createProbe("EBATT-781");
  const host = new URL(baseUrl).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("781-setup", `refusing non-local target ${host}: this probe seeds local D1`);
    probe.finish();
    return;
  }
  const call = makeCall(baseUrl, resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS));
  let projectId: string | undefined;
  let touched = false;
  try {
    seed();
    touched = true;
    projectId = await createProject(call);
    await runLegs(probe, call, projectId);
  } catch (error) {
    probe.fail("781-setup", errorText(error));
  }
  if (touched) {
    try {
      cleanup(projectId);
      // FAIL-only: a clean run prints exactly the eight RA-781a–h PASS lines.
      const left = remaining(projectId);
      if (left !== 0) probe.fail("781-cleanup", `${left} probe row(s) remain after cleanup`);
    } catch (error) {
      probe.fail("781-cleanup", errorText(error));
    }
  }
  probe.finish();
}

if (process.argv[1] && /verify-ebatt-781-comms-new-project(\.ts)?$/.test(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-781 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
