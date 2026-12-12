/**
 * Fixtures and host-header HTTP for the EBATT-897 §8.A probe
 * (`scripts/verify-bs-credit-waiver.ts`). Split out only to keep the probe under the 300-line cap
 * (precedent `scripts/lib/ebatt-547-probe.ts`).
 *
 * Seeds one waived branded tenant on its own host, one zero-credit user on each of the three
 * sites, their personal organisations, sessions and two projects (one waived, one kereru). It
 * never writes the `kereru` or `ebatt` tenant rows and deletes every fixture row it created,
 * child-first, in `finally`.
 */
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { runSqlite } from "./local-d1-sqlite";
import { sqlLit } from "./probe-sql";
import { KERERU_HOST } from "./kereru-host";

type Row = Record<string, unknown>;

export const WAIVE_TENANT_ID = "ra-bs-waive";
export const WAIVE_HOST = "ra-bs-waive.test";
export const EBATT_HOST = "ebatt.ai";
export const WAIVED_SETTINGS = '{"creditsWaived":true}';

export interface FixtureUser {
  id: string;
  email: string;
  /** The site whose session the probe sends (users.tenant_id and user_sessions.tenant_id). */
  tenantId: string;
}

export const WAIVE_USER: FixtureUser = {
  id: "897e0000-0000-4000-8000-000000000001",
  email: "ra897-waive@e2e.invalid",
  tenantId: WAIVE_TENANT_ID,
};
export const PB_USER: FixtureUser = {
  id: "897e0000-0000-4000-8000-000000000002",
  email: "ra897-pb@e2e.invalid",
  tenantId: "kereru",
};
export const EB_USER: FixtureUser = {
  id: "897e0000-0000-4000-8000-000000000003",
  email: "ra897-ebatt@e2e.invalid",
  tenantId: "ebatt",
};
export const USERS: readonly FixtureUser[] = [WAIVE_USER, PB_USER, EB_USER];

export const P_WAIVE = "897f0000-0000-4000-8000-000000000001";
export const P_PB = "897f0000-0000-4000-8000-000000000002";

export const W_WAIVE = "897a0000-0000-4000-8000-000000000001";
export const W_PB = "897a0000-0000-4000-8000-000000000002";

const sessionId = (user: FixtureUser): string => `${user.id}-e2e897`;

/** The Cookie header value that authenticates `user`'s seeded session. */
export function cookieFor(user: FixtureUser): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${sessionId(user)}`;
}

export function rows(sql: string): Row[] {
  return runSqlite(sql);
}

export function count(sql: string): number {
  return Number(rows(sql)[0]?.n ?? 0);
}

const userIds = (): string => USERS.map((u) => sqlLit(u.id)).join(", ");

function seedUsers(): void {
  const users = USERS.map(
    (u) => `(${sqlLit(u.id)}, ${sqlLit(u.email)}, 1, 'e2e.invalid', 'business',
    'RA', '897', 'active', ${sqlLit(u.tenantId)}, 'user',
    ${sqlLit(`${u.id.replace(/-/g, "")}897token`)}, datetime('now', '+1 hour'))`,
  ).join(",\n");
  const orgs = USERS.map(
    (u) => `INSERT INTO organisations (id, slug, kind, name, personal_user_id)
  VALUES (${sqlLit(`org_u_${u.id}`)}, ${sqlLit(`u-${u.id}`)}, 'personal',
    'Personal workspace', ${sqlLit(u.id)});`,
  ).join("\n");
  const memberships = USERS.map(
    (u) => `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
  VALUES (${sqlLit(u.id)}, ${sqlLit(`org_u_${u.id}`)}, 'owner', 'all', 1, 'backfill');`,
  ).join("\n");
  const sessions = USERS.map(
    (u) => `(${sqlLit(sessionId(u))}, ${sqlLit(u.id)}, ${sqlLit(u.tenantId)},
    '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1)`,
  ).join(",\n");

  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES ${users};
${orgs}
${memberships}
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES ${sessions};`);
}

export function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings)
VALUES (${sqlLit(WAIVE_TENANT_ID)}, 'RA BS Waive', ${sqlLit(WAIVE_HOST)}, 'RA BS Waive',
  ${sqlLit(`RA BS Waive <ra@${WAIVE_HOST}>`)}, ${sqlLit(`ra@${WAIVE_HOST}`)},
  ${sqlLit(`https://${WAIVE_HOST}`)}, ${sqlLit(WAIVE_HOST)}, 'RA BS Waive',
  ${sqlLit(WAIVE_HOST)}, 1, 'RA BS Waive', ${sqlLit(WAIVED_SETTINGS)});`);
  seedUsers();
  runSqlite(`INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at)
VALUES (${sqlLit(P_WAIVE)}, ${sqlLit(WAIVE_TENANT_ID)}, ${sqlLit(WAIVE_USER.id)},
  'RA-897 waived project', 'battery', NULL, 'RA897-WAIVE', datetime('now'), datetime('now')),
       (${sqlLit(P_PB)}, 'kereru', ${sqlLit(PB_USER.id)},
  'RA-897 kereru project', 'battery', NULL, 'RA897-PB', datetime('now'), datetime('now'));`);
  runSqlite(`INSERT INTO project_workflows (id, user_id, project_type, workflow_state)
  VALUES (${sqlLit(W_WAIVE)}, ${sqlLit(WAIVE_USER.id)}, 'battery', 'requirements'),
         (${sqlLit(W_PB)}, ${sqlLit(PB_USER.id)}, 'battery', 'requirements');`);
}

/** Deletes every row this probe seeds, child-first; runs before seeding and in `finally`. */
export function cleanup(): void {
  const U = userIds();
  const P = `${sqlLit(P_WAIVE)}, ${sqlLit(P_PB)}`;
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM design_package_items
  WHERE package_id IN (SELECT id FROM design_packages WHERE created_by IN (${U}) OR project_id IN (${P}));
DELETE FROM design_packages WHERE created_by IN (${U}) OR project_id IN (${P});
DELETE FROM expert_requests WHERE user_id IN (${U});
DELETE FROM usage_events WHERE user_id IN (${U});
DELETE FROM pdf_downloads WHERE user_id IN (${U});
DELETE FROM package_purchases WHERE user_id IN (${U});
DELETE FROM project_workflows WHERE user_id IN (${U});`);
  // The shared helper removes doc_register/doc_versions/uploads and project_contexts.
  runSqlite(`DELETE FROM doc_extractions
  WHERE upload_id IN (SELECT id FROM project_document_uploads WHERE project_id IN (${P}));
DELETE FROM revision_events WHERE project_id IN (${P});
DELETE FROM doc_versions
  WHERE doc_id IN (SELECT id FROM doc_register WHERE project_id IN (${P}))
     OR upload_id IN (SELECT id FROM project_document_uploads WHERE project_id IN (${P}));
DELETE FROM doc_register WHERE project_id IN (${P});
DELETE FROM project_document_uploads WHERE project_id IN (${P});
DELETE FROM project_contexts WHERE id IN (${P});`);
  runSqlite(`DELETE FROM credits WHERE user_id IN (${U});
DELETE FROM memberships WHERE user_id IN (${U});
DELETE FROM user_sessions WHERE user_id IN (${U});
DELETE FROM organisations WHERE personal_user_id IN (${U});
DELETE FROM users WHERE id IN (${U});
DELETE FROM tenants WHERE id = ${sqlLit(WAIVE_TENANT_ID)};`);
}

/** Rows that must be gone after `cleanup()`, summed over every table the probe touched. */
export function fixtureRowCount(): number {
  const U = userIds();
  const P = `${sqlLit(P_WAIVE)}, ${sqlLit(P_PB)}`;
  return count(`SELECT (
    (SELECT COUNT(*) FROM users WHERE id IN (${U}))
  + (SELECT COUNT(*) FROM organisations WHERE personal_user_id IN (${U}))
  + (SELECT COUNT(*) FROM memberships WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM user_sessions WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM credits WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM pdf_downloads WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM package_purchases WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM usage_events WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM expert_requests WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM project_contexts WHERE id IN (${P}))
  + (SELECT COUNT(*) FROM project_workflows WHERE user_id IN (${U}))
  + (SELECT COUNT(*) FROM design_packages WHERE created_by IN (${U}) OR project_id IN (${P}))
  + (SELECT COUNT(*) FROM design_package_items
       WHERE package_id IN (SELECT id FROM design_packages WHERE created_by IN (${U}) OR project_id IN (${P})))
  + (SELECT COUNT(*) FROM tenants WHERE id = ${sqlLit(WAIVE_TENANT_ID)})
  ) AS n`);
}

export interface HostResponse {
  status: number;
  text: string;
}

/**
 * One request with an explicit Host (WHATWG fetch forbids the header), as
 * `scripts/verify-bs-site-settings.ts` does. `timeoutMs` is a socket idle timeout.
 */
export function request(
  host: string,
  path: string,
  init: { method?: string; body?: string | Uint8Array; contentType?: string; cookie?: string; timeoutMs: number },
): Promise<HostResponse> {
  const base = new URL(process.env.BASE_URL ?? "http://localhost:8788");
  const headers: Record<string, string> = {
    host,
    // D1 `.bind()` rejects `undefined`; a request without user-agent makes recordPDFDownload's
    // nullable bind throw, which its catch swallows (the download row then never appears).
    "user-agent": "ebatt-ra-897-probe",
    "x-forwarded-for": "127.0.0.1",
    "accept-encoding": "identity",
    connection: "close",
  };
  if (init.cookie) headers.cookie = init.cookie;
  if (init.body !== undefined) {
    // An explicit content-length makes doc-register/save's pre-parse size guard read a real
    // byte count instead of 0 (chunked encoding would also parse, but this is deterministic).
    if (typeof init.body === "string") {
      headers["content-type"] = init.contentType ?? "application/json";
      headers["content-length"] = String(Buffer.byteLength(init.body));
    } else {
      headers["content-type"] = init.contentType ?? "application/octet-stream";
      headers["content-length"] = String(init.body.byteLength);
    }
  }
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { hostname: base.hostname, port: base.port, path, method: init.method ?? "GET", headers },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(init.timeoutMs, () =>
      req.destroy(new Error(`RA-BS ${init.method ?? "GET"} ${path} Host ${host}: timeout after ${init.timeoutMs} ms`)),
    );
    req.on("error", reject);
    if (init.body !== undefined) req.write(init.body);
    req.end();
  });
}

/** POST a multipart body with an explicit Host (WHATWG fetch forbids the header). */
export async function multipartRequest(
  host: string,
  path: string,
  user: FixtureUser,
  form: FormData,
): Promise<HostResponse> {
  const encoded = new Response(form);
  const contentType = encoded.headers.get("content-type") ?? "multipart/form-data";
  const bytes = new Uint8Array(await encoded.arrayBuffer());
  return request(host, path, {
    method: "POST",
    body: bytes,
    contentType,
    cookie: cookieFor(user),
    timeoutMs: 60_000,
  });
}

function payload(response: HostResponse): Record<string, unknown> {
  try {
    return JSON.parse(response.text) as Record<string, unknown>;
  } catch {
    throw new Error(`non-JSON body (HTTP ${response.status}): ${response.text.slice(0, 160)}`);
  }
}

const TIMEOUT_MS = 30_000;

function packageRequest(
  host: string,
  path: string,
  user: FixtureUser,
  body: string,
): Promise<HostResponse> {
  return request(host, path, { method: "POST", body, cookie: cookieFor(user), timeoutMs: TIMEOUT_MS });
}

const creditsRows = (user: FixtureUser): number =>
  count(`SELECT COUNT(*) AS n FROM credits WHERE user_id = ${sqlLit(user.id)}`);

/** BS-g: a waived project package files the package and records a 0-credit purchase. */
export async function packageLegG(): Promise<string | null> {
  const response = await packageRequest(
    WAIVE_HOST,
    `/api/v1/projects/${P_WAIVE}/package`,
    WAIVE_USER,
    "{}",
  );
  if (response.status !== 201) {
    return `HTTP ${response.status}, expected 201: ${response.text.slice(0, 160)}`;
  }
  const result = payload(response).result as Record<string, unknown> | undefined;
  if (result?.creditsDeducted !== 0) {
    return `result.creditsDeducted ${String(result?.creditsDeducted)}, expected 0`;
  }
  const registers = count(
    `SELECT COUNT(*) AS n FROM doc_register
      WHERE project_id = ${sqlLit(P_WAIVE)} AND doc_type = 'PROJECT_PACKAGE'
        AND current_status <> 'S5'`,
  );
  if (registers !== 1) return `${registers} live PROJECT_PACKAGE doc_register rows, expected 1`;
  const purchases = count(
    `SELECT COUNT(*) AS n FROM package_purchases
      WHERE user_id = ${sqlLit(WAIVE_USER.id)} AND project_id = ${sqlLit(P_WAIVE)}
        AND credits_deducted = 0 AND regeneration_expires_at IS NULL`,
  );
  if (purchases !== 1) return `${purchases} 0-credit package_purchases rows for P_WAIVE, expected 1`;
  if (creditsRows(WAIVE_USER) !== 0) return "a credits row was written on the waived project package";
  return null;
}

/** BS-h: the same project-package request on kereru (setting off) still costs 3 credits. */
export async function packageLegH(): Promise<string | null> {
  const response = await packageRequest(
    KERERU_HOST,
    `/api/v1/projects/${P_PB}/package`,
    PB_USER,
    "{}",
  );
  if (response.status !== 402) {
    return `HTTP ${response.status}, expected 402: ${response.text.slice(0, 160)}`;
  }
  const error = payload(response).error as { details?: { creditsNeeded?: unknown } } | undefined;
  if (error?.details?.creditsNeeded !== 3) {
    return `error.details.creditsNeeded ${String(error?.details?.creditsNeeded)}, expected 3`;
  }
  const registers = count(
    `SELECT COUNT(*) AS n FROM doc_register
      WHERE project_id = ${sqlLit(P_PB)} AND doc_type = 'PROJECT_PACKAGE'`,
  );
  if (registers !== 0) return `${registers} PROJECT_PACKAGE doc_register rows for P_PB, expected 0`;
  const purchases = count(
    `SELECT COUNT(*) AS n FROM package_purchases WHERE project_id = ${sqlLit(P_PB)}`,
  );
  if (purchases !== 0) return `${purchases} package_purchases rows for P_PB, expected 0`;
  return null;
}

/** BS-c: the waived document set gets past the balance gate and charges nothing. */
export async function packageLegC(): Promise<string | null> {
  const n0 = count(
    `SELECT COUNT(*) AS n FROM package_purchases WHERE user_id = ${sqlLit(WAIVE_USER.id)}`,
  );
  const response = await packageRequest(
    WAIVE_HOST,
    "/api/v1/packages/document-set",
    WAIVE_USER,
    JSON.stringify({ projectId: P_WAIVE }),
  );
  if (response.status === 402) {
    return `HTTP 402: the balance gate still refused the waived document set: ${response.text.slice(0, 160)}`;
  }
  if (creditsRows(WAIVE_USER) !== 0) return "a credits row was written on the waived document set";
  const charged = count(
    `SELECT COUNT(*) AS n FROM package_purchases
      WHERE user_id = ${sqlLit(WAIVE_USER.id)} AND credits_deducted > 0`,
  );
  if (charged !== 0) return `${charged} package_purchases rows with credits_deducted > 0`;
  const rowsNow = count(
    `SELECT COUNT(*) AS n FROM package_purchases WHERE user_id = ${sqlLit(WAIVE_USER.id)}`,
  );
  if (response.status === 201) {
    const result = payload(response).result as Record<string, unknown> | undefined;
    if (result?.creditsDeducted !== 0) {
      return `branch=201 result.creditsDeducted ${String(result?.creditsDeducted)}, expected 0`;
    }
    if (rowsNow !== n0 + 1) return `branch=201 package_purchases rows ${rowsNow}, expected ${n0 + 1}`;
    console.log("[§8.A EBATT-897] BS-c branch=201 (document-set purchase recorded at 0 credits)");
    return null;
  }
  if (response.status === 500) {
    const error = payload(response).error as { details?: { creditsCharged?: unknown } } | undefined;
    if (error?.details?.creditsCharged !== 0) {
      return `branch=500 error.details.creditsCharged ${String(error?.details?.creditsCharged)}, expected 0`;
    }
    if (rowsNow !== n0) return `branch=500 package_purchases rows ${rowsNow}, expected ${n0}`;
    console.log("[§8.A EBATT-897] BS-c branch=500 (no SECRET_DOWNLOAD_KEY; creditsCharged 0 accepted)");
    return null;
  }
  return `HTTP ${response.status}, expected 201 or 500: ${response.text.slice(0, 160)}`;
}

/**
 * BS-i: a waived draft upgrade charges no credits, saves every Pro revision and writes one
 * purchase row with the 30-day regeneration window. The doc is filed first through
 * doc-register/save so the upgrade route has a real S0 draft to enumerate.
 */
export async function packageLegI(): Promise<string | null> {
  const doc = await PDFDocument.create();
  doc.addPage();
  const bytes = await doc.save();

  const form = new FormData();
  form.append("pdfBlob", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), "IEEE485.pdf");
  form.append("projectId", P_WAIVE);
  form.append("docType", "IEEE485");
  form.append("status", "S0");
  form.append("sha256", createHash("sha256").update(bytes).digest("hex"));
  form.append("title", "RA-897 IEEE485");

  const saved = await multipartRequest(WAIVE_HOST, "/api/v1/doc-register/save", WAIVE_USER, form);
  if (saved.status !== 201) {
    return `doc-register/save HTTP ${saved.status}, expected 201: ${saved.text.slice(0, 160)}`;
  }
  const docRegisterId = (payload(saved).result as Record<string, unknown> | undefined)?.docRegisterId;
  if (typeof docRegisterId !== "string" || docRegisterId.length === 0) {
    return `doc-register/save returned no docRegisterId: ${saved.text.slice(0, 160)}`;
  }

  const n0 = count(
    `SELECT COUNT(*) AS n FROM package_purchases
      WHERE user_id = ${sqlLit(WAIVE_USER.id)} AND project_id = ${sqlLit(P_WAIVE)}
        AND regeneration_expires_at IS NOT NULL`,
  );
  const response = await packageRequest(
    WAIVE_HOST,
    "/api/v1/packages/upgrade",
    WAIVE_USER,
    JSON.stringify({
      projectId: P_WAIVE,
      items: [{ docRegisterId, pdfBase64: Buffer.from(bytes).toString("base64") }],
    }),
  );
  if (response.status !== 201) {
    return `upgrade HTTP ${response.status}, expected 201: ${response.text.slice(0, 160)}`;
  }
  const result = payload(response).result as Record<string, unknown> | undefined;
  if (result?.creditsDeducted !== 0) {
    return `result.creditsDeducted ${String(result?.creditsDeducted)}, expected 0`;
  }
  const upgraded = count(
    `SELECT COUNT(*) AS n FROM package_purchases
      WHERE user_id = ${sqlLit(WAIVE_USER.id)} AND project_id = ${sqlLit(P_WAIVE)}
        AND credits_deducted = 0 AND regeneration_expires_at IS NOT NULL`,
  );
  if (upgraded !== n0 + 1) return `${upgraded} 0-credit upgrade rows, expected ${n0 + 1}`;
  if (creditsRows(WAIVE_USER) !== 0) return "a credits row was written on the waived upgrade";
  return null;
}

/** BS-j: the legacy design-package first request records a 0-credit purchase without pay=credits. */
export async function packageLegJ(): Promise<string | null> {
  const response = await request(WAIVE_HOST, `/api/v1/design-package/data?workflowId=${W_WAIVE}`, {
    cookie: cookieFor(WAIVE_USER),
    timeoutMs: TIMEOUT_MS,
  });
  if (response.status !== 200) {
    return `HTTP ${response.status}, expected 200: ${response.text.slice(0, 160)}`;
  }
  const result = payload(response).result as Record<string, unknown> | undefined;
  if (result?.workflowId !== W_WAIVE) {
    return `result.workflowId ${String(result?.workflowId)}, expected ${W_WAIVE}`;
  }
  const purchases = count(
    `SELECT COUNT(*) AS n FROM package_purchases
      WHERE user_id = ${sqlLit(WAIVE_USER.id)} AND workflow_id = ${sqlLit(W_WAIVE)}
        AND credits_deducted = 0`,
  );
  if (purchases !== 1) return `${purchases} 0-credit package_purchases rows for W_WAIVE, expected 1`;
  if (creditsRows(WAIVE_USER) !== 0) return "a credits row was written on the waived design package";
  return null;
}

/** BS-j2: the same legacy request on kereru (setting off) still answers the 402 credit-pack offer. */
export async function packageLegJ2(): Promise<string | null> {
  const response = await request(KERERU_HOST, `/api/v1/design-package/data?workflowId=${W_PB}`, {
    cookie: cookieFor(PB_USER),
    timeoutMs: TIMEOUT_MS,
  });
  if (response.status !== 402) {
    return `HTTP ${response.status}, expected 402: ${response.text.slice(0, 160)}`;
  }
  const body = payload(response);
  const error = body.error as { type?: unknown } | undefined;
  if (error?.type !== "payment_required") {
    return `error.type ${String(error?.type)}, expected payment_required`;
  }
  const payment = body.payment as { creditPacks?: unknown } | undefined;
  if (!Array.isArray(payment?.creditPacks) || payment.creditPacks.length === 0) {
    return "payment.creditPacks is not a non-empty array";
  }
  const purchases = count(
    `SELECT COUNT(*) AS n FROM package_purchases WHERE workflow_id = ${sqlLit(W_PB)}`,
  );
  if (purchases !== 0) return `${purchases} package_purchases rows for W_PB, expected 0`;
  return null;
}
