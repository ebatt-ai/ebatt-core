/**
 * EBATT-727 Sprint 4 cases 6-11 plus A7 and A10 (SPEC §5 S4, plan S4.3 Phase 6): GET
 * /api/v1/admin/interviews/artefacts/[id]/download. `route-context.ts` is NOT mocked, so the real
 * env → home site → cookie session chain runs; only `authenticateRequest` and the tenant resolver
 * are. D1 is real SQLite with both interview migrations, and the bucket is a fake PROJECT_DOCS whose
 * `get` streams the seeded bytes.
 *
 * A7: one success line with exactly `{ artefactId, event, operatorUserId, requestId }` and none on a
 * refusal; a throw path logs exactly `{ event, requestId, errorName }`. A10: the guard cases assert
 * no `interview_artefacts` statement ran and no R2 read happened — not "no D1 read", because
 * authentication reads D1. Fixtures are synthetic (`ra727-*`).
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database, R2Bucket, R2Object, R2ObjectBody, R2Objects } from "@/lib/cloudflare-types";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { createSqliteD1, migrationSql, type RunLog } from "../interviews/helpers/sqlite-d1";

const hoisted = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenant: vi.fn(),
}));

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: hoisted.authenticateRequest,
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenant: hoisted.resolveTenant,
}));

import * as route from "@/app/api/v1/admin/interviews/artefacts/[id]/download/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const COHORT = "ra727-cohort-dl";
const INVITATION = "ra727-inv-dl";
const RESPONDENT = "ra727-rsp-dl";
const RESPONSE = "ra727-resp-dl";
const OTHER_RESPONDENT = "ra727-rsp-other";

const PDF_ID = "iart_11111111-1111-4111-8111-111111111111";
const CSV_ID = "iart_22222222-2222-4222-8222-222222222222";
const PNG_ID = "iart_33333333-3333-4333-8333-333333333333";
const PENDING_ID = "iart_44444444-4444-4444-8444-444444444444";
const WITHDRAWN_ID = "iart_55555555-5555-4555-8555-555555555555";
const UNKNOWN_ID = "iart_66666666-6666-4666-8666-666666666666";
const MISSING_OBJECT_ID = "iart_77777777-7777-4777-8777-777777777777";

type Bytes = Uint8Array<ArrayBuffer>;

const ascii = (text: string): Bytes => {
  const encoded = new TextEncoder().encode(text);
  const bytes = new Uint8Array(encoded.byteLength);
  bytes.set(encoded);
  return bytes;
};

const PDF = ascii("%PDF-1.7\nra727 synthetic pdf\n");
const CSV = ascii("line,one\nline,two\nline,three\n");
/** Eight bytes with a PNG signature, enough that a byte comparison cannot pass by accident. */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The three served rows: id, bytes, content type and the extension the header must name. */
const SERVED = [
  { id: PDF_ID, bytes: PDF, contentType: "application/pdf", extension: "pdf" },
  { id: CSV_ID, bytes: CSV, contentType: "text/csv", extension: "csv" },
  { id: PNG_ID, bytes: PNG, contentType: "image/png", extension: "png" },
] as const;

const operatorActor = {
  org: null, membershipRole: null, projectAccess: null,
  canSeeCost: false, capabilities: [], isOperatorStaff: true,
};

const adminOperator = {
  authMethod: "session" as const,
  userId: "u-op-727",
  email: "ra727-operator@e2e.invalid",
  tenantId: "ebatt",
  role: "admin" as const,
  rateLimitTier: "enterprise" as const,
  actor: operatorActor,
};
const userSession = { ...adminOperator, role: "user" as const, actor: undefined };
const nonOperatorAdmin = { ...adminOperator, actor: { ...operatorActor, isOperatorStaff: false } };
const apiKeyOperator = { ...adminOperator, authMethod: "api_key" as const };

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;

const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];
let beforeRun: ((sql: string) => void) | undefined;
let bucketGet: MockInstance<(key: string) => Promise<R2ObjectBody | null>>;
let objects: Map<string, Bytes>;
let consoleError: MockInstance;
let consoleLog: MockInstance;

const setContext = (env: Record<string, unknown>): void => {
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env };
};

const artefactKey = (respondentId: string, id: string): string =>
  `interview-artefacts/${respondentId}/${id}`;

/** A bucket whose `get` streams `objects.get(key)`, and null for an absent key. */
function fakeBucket(): R2Bucket {
  bucketGet = vi.fn(async (key: string): Promise<R2ObjectBody | null> => {
    const bytes = objects.get(key);
    return bytes === undefined ? null : ({ body: new Blob([bytes]).stream() } as unknown as R2ObjectBody);
  });
  return {
    get: bucketGet,
    put: async (key: string): Promise<R2Object> => ({ key, size: 0, etag: "", uploaded: new Date(0) }),
    delete: async (): Promise<void> => undefined,
    head: async (): Promise<R2Object | null> => null,
    list: async (): Promise<R2Objects> => ({ objects: [], truncated: false }),
  } as unknown as R2Bucket;
}

function seedChain(status = "active"): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES (${lit(COHORT)}, 'invited', 'A4', 'RA727 cohort', 'ra727-operator');
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
    VALUES (${lit(INVITATION)}, ${lit(COHORT)}, 'ra727-r1@e2e.invalid', 'RA synthetic person',
            'RA synthetic firm', 'installer', 'sent', 'ra727-operator');
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
       role_title, channel_role, country, sectors_json, sector_other, status)
    VALUES (${lit(RESPONDENT)}, ${lit(INVITATION)}, ${lit(COHORT)}, 'invitation', 'ra727-user-1',
            'ra727-r1@e2e.invalid', 'RA synthetic person', 'RA synthetic firm', 'RA synthetic role',
            'installer', 'PT', '["solar_hybrid"]', 'RA synthetic other', ${lit(status)});
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, mode, status)
    VALUES (${lit(RESPONSE)}, ${lit(RESPONDENT)}, 'A4', 'A4@2', 'form', 'in_progress');
  `);
}

/** A7's fixture identity: `@` and `quote` in the name, `synthetic` in the description. */
const FIXTURE_FILE_NAME = "ra727 a@e2e.invalid quote.pdf";
const FIXTURE_DESCRIPTION = "RA synthetic description";

interface SeedRow {
  id: string;
  respondentId?: string;
  contentType?: string;
  status?: string;
  bytes?: Bytes | null;
  fileName?: string;
  description?: string | null;
}

function seedArtefact(input: SeedRow): void {
  const respondentId = input.respondentId ?? RESPONDENT;
  const contentType = input.contentType ?? "application/pdf";
  const key = artefactKey(respondentId, input.id);
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256,
       description, uploaded_by, status)
    VALUES (${lit(input.id)}, ${lit(respondentId)}, ${lit(RESPONSE)}, ${lit(key)},
            ${lit(input.fileName ?? "ra727-synthetic.bin")}, ${lit(contentType)}, 8, '${"a".repeat(64)}',
            ${lit(input.description ?? null)}, 'ra727-user-1', ${lit(input.status ?? "stored")});
  `);
  if (input.bytes != null) objects.set(key, input.bytes);
}

const seedServed = (): void => {
  seedChain();
  for (const row of SERVED) {
    seedArtefact({ id: row.id, contentType: row.contentType, bytes: row.bytes });
  }
};

const downloadUrl = (id: string): string =>
  `https://ebatt.ai/api/v1/admin/interviews/artefacts/${id}/download`;
const requestFor = (id: string): NextRequest => new NextRequest(downloadUrl(id));
const paramsFor = (id: string): { params: Promise<{ id: string }> } => ({ params: Promise.resolve({ id }) });

const authenticate = (context: Record<string, unknown> = adminOperator): void => {
  hoisted.authenticateRequest.mockResolvedValue({ success: true, context, tenant: HOME_SITE });
};

/** Statements the route ran against the artefacts table (A10). */
const artefactReads = (): string[] =>
  runs.map((entry) => entry.sql).filter((sql) => sql.includes("interview_artefacts"));

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  ({ db: d1, runs } = createSqliteD1(db, (sql) => beforeRun?.(sql)));
  beforeRun = undefined;
  objects = new Map();
  setContext({ DB: d1, PROJECT_DOCS: fakeBucket() });
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  authenticate();
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  consoleLog = vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  db.close();
  consoleError.mockRestore();
  consoleLog.mockRestore();
});

describe("GET /api/v1/admin/interviews/artefacts/[id]/download (EBATT-727 Sprint 4)", () => {
  it("case 6: a PDF, a CSV and a PNG come back byte-exact with the five pinned headers", async () => {
    seedServed();

    for (const row of SERVED) {
      const response = await route.GET(requestFor(row.id), paramsFor(row.id));

      expect(response.status, row.contentType).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(row.bytes);
      expect(response.headers.get("content-type")).toBe(row.contentType);
      expect(response.headers.get("content-disposition"))
        .toBe(`attachment; filename="${row.id}.${row.extension}"`);
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("content-security-policy")).toBe("sandbox");
    }
    expect(bucketGet).toHaveBeenCalledTimes(3);
  });

  it("case A7: one success line with exactly the four permitted keys, and none on a refusal", async () => {
    seedChain();
    seedArtefact({
      id: PDF_ID, bytes: PDF, fileName: FIXTURE_FILE_NAME, description: FIXTURE_DESCRIPTION,
    });
    beforeRun = (sql) => {
      if (sql.startsWith("SELECT a.id")) throw new TypeError("boom");
    };

    const response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));

    expect(response.status).toBe(500);
    expect(consoleLog).not.toHaveBeenCalled();
    expect(consoleError).toHaveBeenCalledTimes(1);
    const errorLine = consoleError.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(errorLine)).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(JSON.parse(errorLine)).toMatchObject({
      event: "interview_artefact_download_error",
      errorName: "TypeError",
    });
    expect(errorLine).not.toContain("@");
    expect(errorLine).not.toContain("quote");
    expect(errorLine).not.toContain("synthetic");
  });

  it("case A7b: a successful download logs the event, request id, operator and artefact only", async () => {
    seedServed();

    const response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));
    expect(response.status).toBe(200);

    expect(consoleLog).toHaveBeenCalledTimes(1);
    const line = consoleLog.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(line)).sort()).toEqual([
      "artefactId", "event", "operatorUserId", "requestId",
    ]);
    expect(JSON.parse(line)).toMatchObject({
      event: "interview_artefact_download",
      operatorUserId: "u-op-727",
      artefactId: PDF_ID,
      requestId: expect.any(String),
    });
    expect(line).not.toContain("ra727-synthetic");
  });

  it("case 7: every weaker caller is refused before any artefact or R2 read (A10)", async () => {
    seedServed();

    hoisted.authenticateRequest.mockResolvedValue({
      success: false, error: "Authentication required", status: 401,
    });
    let response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));
    expect(response.status).toBe(401);

    for (const context of [apiKeyOperator, userSession, nonOperatorAdmin]) {
      authenticate(context);
      response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));
      expect(response.status, String(context.role)).toBe(403);
      if (context === apiKeyOperator) {
        expect((await errorBody(response)).error.details?.code).toBe("session_required");
      }
    }
    expect((await errorBody(response)).error.message).toBe(OPERATOR_ONLY_ERROR);

    expect(artefactReads()).toEqual([]);
    expect(bucketGet).not.toHaveBeenCalled();
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 8: a tenant host is 404 before authentication and any read", async () => {
    seedServed();
    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });

    const response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));

    expect(response.status).toBe(404);
    expect(hoisted.authenticateRequest).not.toHaveBeenCalled();
    expect(artefactReads()).toEqual([]);
    expect(bucketGet).not.toHaveBeenCalled();
  });

  it("case 9: a pending row, a withdrawn respondent, an unknown id and a gone object are 404", async () => {
    seedChain();
    seedServedPending();
    seedArtefact({ id: WITHDRAWN_ID, respondentId: OTHER_RESPONDENT, bytes: PDF });
    seedArtefact({ id: MISSING_OBJECT_ID, bytes: null });

    for (const id of [PENDING_ID, WITHDRAWN_ID, UNKNOWN_ID, MISSING_OBJECT_ID]) {
      const response = await route.GET(requestFor(id), paramsFor(id));
      expect(response.status, id).toBe(404);
      expect((await errorBody(response)).error.details?.code).toBe("artefact_not_found");
    }
    expect(consoleLog).not.toHaveBeenCalled();
  });

  it("case 10: no PROJECT_DOCS is 503 storage_unavailable after the guard", async () => {
    seedServed();
    setContext({ DB: d1 });

    const response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));

    expect(response.status).toBe(503);
    expect((await errorBody(response)).error.details?.code).toBe("storage_unavailable");
    expect(artefactReads()).toEqual([]);
  });

  it("case 11: a D1 error is 500 and one log line with no artefact detail", async () => {
    seedChain();
    seedArtefact({
      id: PDF_ID, bytes: PDF, fileName: FIXTURE_FILE_NAME, description: FIXTURE_DESCRIPTION,
    });
    beforeRun = (sql) => {
      if (sql.startsWith("SELECT a.id")) throw new TypeError("boom");
    };

    const response = await route.GET(requestFor(PDF_ID), paramsFor(PDF_ID));

    expect(response.status).toBe(500);
    expect((await errorBody(response)).error.type).toBe("internal_error");
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(line)).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(line).not.toContain("@");
    expect(line).not.toContain("quote");
    expect(line).not.toContain("synthetic");
    expect(line).not.toContain("ra727");
  });

  /** A `delete_pending` row and the withdrawn respondent's stored row of case 9. */
  function seedServedPending(): void {
    seedArtefact({ id: PENDING_ID, status: "delete_pending", bytes: PDF });
    db.exec(`
      INSERT INTO interview_respondents
        (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
         role_title, channel_role, country, sectors_json, sector_other, status)
      VALUES (${lit(OTHER_RESPONDENT)}, NULL, ${lit(COHORT)}, 'invitation', 'ra727-user-2',
              'ra727-r2@e2e.invalid', 'RA synthetic person', 'RA synthetic firm', 'RA synthetic role',
              'installer', 'PT', '["solar_hybrid"]', 'RA synthetic other', 'withdrawn');
    `);
  }
});
