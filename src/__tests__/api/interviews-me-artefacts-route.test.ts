/**
 * EBATT-727 Sprint 3 cases 1-16 plus 5a, 10a and 14a (SPEC §5 S3, plan S3.3 Phase 2):
 * POST and GET /api/v1/interviews/me/artefacts. Only `authenticateRequest` and `resolveTenant` are
 * mocked; `withRespondent`, `findSentInvitation`, `loadRespondentState` and every artefact module
 * run for real, over `node:sqlite` with both interview migrations applied. The bucket is a fake
 * `PROJECT_DOCS` in the Cloudflare context.
 *
 * Addresses are synthetic (`ra727-*@e2e.invalid`), and every seeded value is built here (nothing is
 * read from disk). R3-1: Node's undici keeps a hand-set `content-length`, so every built request
 * declares its real serialized length; the absent-length case omits the header deliberately.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { NextRequest } from "next/server";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type {
  D1Database,
  R2Bucket,
  R2Object,
  R2ObjectBody,
  R2Objects,
  R2PutOptions,
} from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../interviews/helpers/sqlite-d1";
import {
  INTERVIEW_ARTEFACT_MAX_BYTES,
  INTERVIEW_ARTEFACT_MAX_FILES,
} from "@/lib/interviews/artefact-files";
import type { ArtefactListResult } from "@/lib/interviews/artefact-bodies";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";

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

import * as route from "@/app/api/v1/interviews/me/artefacts/route";

const CF_CTX = Symbol.for("__cloudflare-context__");
const URL_UNDER_TEST = "https://ebatt.ai/api/v1/interviews/me/artefacts";
const HOME_SITE = { id: "ebatt", domain: "ebatt.ai" };
const A4_ARTEFACTS = "a recent proposal (redacted), a supplier price page, one off-grid sizing calculation (redacted).";
const VIEW_KEYS = [
  "contentType", "createdAt", "description", "fileName", "id", "questionId", "sizeBytes", "status",
];
/** `ArrayBuffer`-backed bytes, the shape `File`, `Request` and `crypto.subtle.digest` accept. */
type Bytes = Uint8Array<ArrayBuffer>;

const COHORT = "ra727-cohort-1";
const INVITATION = "ra727-inv-1";
const RESPONDENT = "ra727-rsp-1";
const RESPONSE = "ra727-resp-1";
const OTHER_RESPONDENT = "ra727-rsp-2";
const SESSION_USER = "ra727-user-1";
const A6_VERSION = bankSet("A6")!.version;

let db: SqliteDb;
let d1: D1Database;
let beforeRun: ((sql: string) => void) | undefined;
let onPutHook: ((key: string) => void) | undefined;
/** Sprint 4 hooks: a rejected R2 delete (once), and a row removed while R2 accept runs. */
let deleteFailure: Error | null = null;
let onDeleteHook: (() => void) | undefined;
let fake: FakeBucket;
let consoleError: MockInstance;

type PutMock = MockInstance<
  (key: string, body: ArrayBuffer | ReadableStream | string | Blob, options?: R2PutOptions) => Promise<R2Object>
>;

interface PutRecord {
  key: string;
  bytes: Uint8Array;
  options?: R2PutOptions;
}

interface FakeBucket {
  bucket: R2Bucket;
  put: PutMock;
  delete: MockInstance<(key: string | string[]) => Promise<void>>;
  objects: Map<string, Uint8Array>;
  puts: PutRecord[];
}

interface ErrorBody {
  success: false;
  error: { type: string; message: string; details?: Record<string, unknown> };
  metadata: { requestId: string };
}

interface SuccessBody<T> {
  success: true;
  result: T;
  metadata: { standard: string; requestId: string; responseTimeMs: number };
}

/** SQL literal for the synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

const setContext = (env: Record<string, unknown>): void => {
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env };
};

const errorBody = async (response: Response): Promise<ErrorBody> => (await response.json()) as ErrorBody;
const successBody = async <T>(response: Response): Promise<SuccessBody<T>> =>
  (await response.json()) as SuccessBody<T>;
const codeOf = async (response: Response): Promise<unknown> => (await errorBody(response)).error.details?.code;

function fakeBucket(): FakeBucket {
  const objects = new Map<string, Uint8Array>();
  const puts: PutRecord[] = [];
  const put: PutMock = vi.fn(async (key, body, options) => {
    const bytes = body instanceof Blob
      ? new Uint8Array(await body.arrayBuffer())
      : body instanceof ArrayBuffer ? new Uint8Array(body) : new Uint8Array();
    objects.set(key, bytes);
    puts.push({ key, bytes, options });
    onPutHook?.(key);
    return { key, size: bytes.byteLength, etag: "", uploaded: new Date(0) } as R2Object;
  });
  const del = vi.fn(async (key: string | string[]): Promise<void> => {
    if (deleteFailure !== null) {
      const failure = deleteFailure;
      deleteFailure = null;
      throw failure;
    }
    for (const one of Array.isArray(key) ? key : [key]) objects.delete(one);
    onDeleteHook?.();
  });
  const bucket = {
    put,
    delete: del,
    get: async (): Promise<R2ObjectBody | null> => null,
    head: async (): Promise<R2Object | null> => null,
    list: async (): Promise<R2Objects> => ({ objects: [], truncated: false }),
  } as unknown as R2Bucket;
  return { bucket, put, delete: del, objects, puts };
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-copy-email-outcome"));
  db.exec(migrationSql("interview-consent-notice-given"));
  ({ db: d1 } = createSqliteD1(db, (sql) => beforeRun?.(sql)));
  beforeRun = undefined;
  onPutHook = undefined;
  deleteFailure = null;
  onDeleteHook = undefined;
  fake = fakeBucket();
  setContext({ DB: d1, PROJECT_DOCS: fake.bucket });
  hoisted.authenticateRequest.mockReset();
  hoisted.resolveTenant.mockReset();
  hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
  hoisted.authenticateRequest.mockResolvedValue({
    success: true, context: sessionContext("ra727-r1@e2e.invalid"), tenant: HOME_SITE,
  });
  consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  // EBATT-727 F6: a bucket or D1 left in the context would leak into the next file's cases.
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
  db.close();
  consoleError.mockRestore();
});

const sessionContext = (email: string): Record<string, unknown> => ({
  authMethod: "session",
  userId: SESSION_USER,
  email,
  tenantId: "ebatt",
  role: "user",
  rateLimitTier: "free",
});

function seedCohort(id = COHORT, guideId = "A4"): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES (${lit(id)}, 'invited', ${lit(guideId)}, 'RA727 cohort', 'ra727-operator');
  `);
}

interface SeedInvitation {
  id?: string;
  email?: string;
  status?: string;
}

function seedInvitation(input: SeedInvitation = {}): void {
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
    VALUES (${lit(input.id ?? INVITATION)}, ${lit(COHORT)},
            ${lit(input.email ?? "ra727-r1@e2e.invalid")}, 'RA synthetic person',
            'RA synthetic firm', 'installer', ${lit(input.status ?? "sent")}, 'ra727-operator');
  `);
}

interface SeedRespondent {
  id?: string;
  invitationId?: string | null;
  status?: string;
}

function seedRespondent(input: SeedRespondent = {}): void {
  db.exec(`
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
       role_title, channel_role, country, sectors_json, sector_other, status, withdrawn_at)
    VALUES (${lit(input.id ?? RESPONDENT)},
            ${lit(input.invitationId === undefined ? INVITATION : input.invitationId)},
            ${lit(COHORT)}, 'invitation', ${lit(SESSION_USER)}, 'ra727-r1@e2e.invalid',
            'RA synthetic person', 'RA synthetic firm', 'RA synthetic role', 'installer', 'PT',
            '["solar_hybrid"]', 'RA synthetic other', ${lit(input.status ?? "active")}, NULL);
  `);
}

function seedConsent(respondentId: string, modes = '["form","upload"]', supersededAt: string | null = null): void {
  db.exec(`
    INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method, accepted_at, superseded_at)
    VALUES ('ra727-con-1', ${lit(respondentId)}, ${lit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, ${lit(modes)}, 'self',
            '2026-11-16 10:00:00', ${lit(supersededAt)});
  `);
}

interface SeedResponse {
  id?: string;
  respondentId?: string;
  guideId?: string;
  bankVersion?: string;
  status?: string;
}

function seedResponse(input: SeedResponse = {}): void {
  db.exec(`
    INSERT INTO interview_responses
      (id, respondent_id, guide_id, bank_version, mode, status)
    VALUES (${lit(input.id ?? RESPONSE)}, ${lit(input.respondentId ?? RESPONDENT)},
            ${lit(input.guideId ?? "A4")}, ${lit(input.bankVersion ?? "A4@2")}, 'form',
            ${lit(input.status ?? "in_progress")});
  `);
}

interface SeedArtefact {
  id: string;
  respondentId: string;
  responseId?: string | null;
  fileName?: string;
  description?: string | null;
  status?: string;
}

function seedArtefact(input: SeedArtefact): void {
  const fileName = input.fileName ?? "ra727-synthetic.pdf";
  db.exec(`
    INSERT INTO interview_artefacts
      (id, respondent_id, response_id, r2_key, file_name, content_type, size_bytes, sha256,
       description, uploaded_by, status)
    VALUES (${lit(input.id)}, ${lit(input.respondentId)},
            ${lit(input.responseId === undefined ? null : input.responseId)},
            'interview-artefacts/${input.respondentId}/${input.id}', ${lit(fileName)},
            'application/pdf', 42, '${"a".repeat(64)}', NULL, ${lit(SESSION_USER)},
            ${lit(input.status ?? "stored")});
  `);
}

/** The default invited A4 respondent: current upload consent and one in-progress response. */
function seedDefault(modes = '["form","upload"]', responseStatus = "in_progress"): void {
  seedCohort();
  seedInvitation();
  seedRespondent();
  seedConsent(RESPONDENT, modes);
  seedResponse({ id: RESPONSE, respondentId: RESPONDENT, guideId: "A4", bankVersion: "A4@2", status: responseStatus });
}

const GET_REQUEST = (): NextRequest => new NextRequest(URL_UNDER_TEST);

const ascii = (text: string): Bytes => {
  const encoded = new TextEncoder().encode(text);
  const bytes = new Uint8Array(encoded.byteLength);
  bytes.set(encoded);
  return bytes;
};
const PDF = ascii("%PDF-1.7\nra727 synthetic pdf\n");
const HTML = ascii("<!doctype html><html><body>ra727 synthetic</body></html>");

interface FilePart {
  bytes: Bytes;
  fileName: string;
  type: string;
}

type Part = { name: string; value: string } | { name: string; value: FilePart };

const pdfPart = (overrides: Partial<FilePart> = {}): Part => ({
  name: "file", value: { bytes: PDF, fileName: "quote.pdf", type: "application/pdf", ...overrides },
});
const confirmPart: Part = { name: "confirmShare", value: "true" };
const questionPart = (id: string): Part => ({ name: "questionId", value: id });

async function buildBody(parts: readonly Part[]): Promise<{ bytes: Bytes; contentType: string }> {
  const form = new FormData();
  for (const part of parts) {
    if (typeof part.value === "string") form.append(part.name, part.value);
    else form.append(part.name, new File([part.value.bytes], part.value.fileName, { type: part.value.type }));
  }
  const probe = new Request(URL_UNDER_TEST, { method: "POST", body: form });
  const bytes = new Uint8Array(await probe.arrayBuffer());
  return { bytes, contentType: probe.headers.get("content-type") ?? "" };
}

/** Every request except the absent-length case declares its real serialized length (R3-1). */
async function uploadRequest(
  parts: readonly Part[],
  options: { contentLength?: string | null } = {},
): Promise<NextRequest> {
  const { bytes, contentType } = await buildBody(parts);
  const headers: Record<string, string> = { "content-type": contentType };
  const declared = options.contentLength === undefined ? String(bytes.byteLength) : options.contentLength;
  if (declared !== null) headers["content-length"] = declared;
  return new NextRequest(URL_UNDER_TEST, { method: "POST", body: bytes, headers });
}

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  const { results } = await d1.prepare(sql).all<Record<string, unknown>>();
  return results ?? [];
}

const artefactRows = (): Promise<Record<string, unknown>[]> =>
  rows("SELECT * FROM interview_artefacts ORDER BY rowid");

async function sha256Hex(bytes: Bytes): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

describe("POST /api/v1/interviews/me/artefacts (EBATT-727 Sprint 3)", () => {
  it("case 1: the chain refuses signed-out, API-key, tenant-host and revoked-invitation callers", async () => {
    seedCohort();
    seedInvitation({ email: "ra727-r1@e2e.invalid" });
    seedInvitation({ id: "ra727-inv-revoked", email: "ra727-revoked@e2e.invalid", status: "revoked" });

    hoisted.authenticateRequest.mockResolvedValue({ success: false, status: 401, error: "Authentication required" });
    let response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(401);
    response = await route.GET(GET_REQUEST());
    expect(response.status).toBe(401);

    hoisted.authenticateRequest.mockResolvedValue({
      success: true, context: { ...sessionContext("ra727-r1@e2e.invalid"), authMethod: "api_key" }, tenant: HOME_SITE,
    });
    response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(401);
    expect(await codeOf(response)).toBe("session_required");

    hoisted.resolveTenant.mockResolvedValue({ id: "kereru", domain: "kereru.example" });
    response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(404);

    hoisted.resolveTenant.mockResolvedValue(HOME_SITE);
    hoisted.authenticateRequest.mockResolvedValue({
      success: true, context: sessionContext("ra727-revoked@e2e.invalid"), tenant: HOME_SITE,
    });
    response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe("invitation_not_found");
    response = await route.GET(GET_REQUEST());
    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe("invitation_not_found");

    expect(fake.put).not.toHaveBeenCalled();
    expect(fake.delete).not.toHaveBeenCalled();
  });

  it("case 2: no PROJECT_DOCS is 503 storage_unavailable and the body is never read", async () => {
    seedDefault();
    setContext({ DB: d1 });

    const request = await uploadRequest([pdfPart(), confirmPart]);
    const formDataSpy = vi.spyOn(request, "formData");
    const response = await route.POST(request);

    expect(response.status).toBe(503);
    expect(await codeOf(response)).toBe("storage_unavailable");
    expect(formDataSpy).not.toHaveBeenCalled();
  });

  it("case 3: a missing content-length is 411 and a declared oversize 413, before the body", async () => {
    seedDefault();

    const missing = await uploadRequest([pdfPart(), confirmPart], { contentLength: null });
    const missingSpy = vi.spyOn(missing, "formData");
    let response = await route.POST(missing);
    expect(response.status).toBe(411);
    expect(await codeOf(response)).toBe("length_required");
    expect(missingSpy).not.toHaveBeenCalled();

    const oversized = await uploadRequest([pdfPart(), confirmPart], {
      contentLength: String(INTERVIEW_ARTEFACT_MAX_BYTES + 65_536 + 1),
    });
    const oversizedSpy = vi.spyOn(oversized, "formData");
    response = await route.POST(oversized);
    expect(response.status).toBe(413);
    expect(await codeOf(response)).toBe("file_too_large");
    expect(oversizedSpy).not.toHaveBeenCalled();
  });

  it("case 4: a respondent still at consent is 409 consent_required for POST and GET", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();

    let response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe("consent_required");

    response = await route.GET(GET_REQUEST());
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe("consent_required");
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("case 5: form-only consent is 403 upload_not_consented for POST and GET", async () => {
    seedDefault('["form"]');

    let response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("upload_not_consented");

    response = await route.GET(GET_REQUEST());
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("upload_not_consented");
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("case 5a: a missing or false confirmShare is 400 share_not_confirmed and stores nothing", async () => {
    seedDefault();

    for (const parts of [
      [pdfPart(), questionPart("A4.03")],
      [pdfPart(), questionPart("A4.03"), { name: "confirmShare", value: "false" } as Part],
    ]) {
      const response = await route.POST(await uploadRequest(parts));
      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe("share_not_confirmed");
    }
    expect(fake.put).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(0);
  });

  it("case 6: a complete interview refuses POST but answers GET", async () => {
    seedDefault('["form","upload"]', "complete");

    let response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe("response_complete");

    response = await route.GET(GET_REQUEST());
    expect(response.status).toBe(200);
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("case 7: a valid PDF is 201 with the eight view keys and the stored row", async () => {
    seedDefault();
    const response = await route.POST(await uploadRequest([
      pdfPart(), questionPart("A4.03"), confirmPart,
    ]));

    expect(response.status).toBe(201);
    const body = await successBody<Record<string, unknown>>(response);
    expect(body.metadata.standard).toBe("EBATT-727");
    expect(Object.keys(body.result).sort()).toEqual(VIEW_KEYS);
    expect(body.result.status).toBe("stored");
    expect(body.result.fileName).toBe("quote.pdf");
    expect(body.result.questionId).toBe("A4.03");
    expect(body.result.description).toBeNull();

    const rowsFound = await artefactRows();
    expect(rowsFound).toHaveLength(1);
    const row = rowsFound[0];
    expect(row.r2_key).toBe(`interview-artefacts/${RESPONDENT}/${body.result.id as string}`);
    expect(row.response_id).toBe(RESPONSE);
    expect(row.sha256).toBe(await sha256Hex(PDF));
    expect(row.uploaded_by).toBe(SESSION_USER);
    expect(row.content_type).toBe("application/pdf");
    expect(Number(row.size_bytes)).toBe(PDF.byteLength);

    const key = row.r2_key as string;
    expect(fake.objects.get(key)).toEqual(PDF);
    expect(fake.put).toHaveBeenCalledTimes(1);
    expect(fake.put.mock.calls[0][2]).toEqual({
      httpMetadata: { contentType: "application/pdf", contentDisposition: "attachment" },
    });
  });

  it("case 8: an HTML file is 415, by its type and by its bytes behind a PDF name", async () => {
    seedDefault();

    for (const value of [
      { bytes: HTML, fileName: "page.html", type: "text/html" },
      { bytes: HTML, fileName: "fake.pdf", type: "application/pdf" },
    ]) {
      const response = await route.POST(await uploadRequest([{ name: "file", value }, confirmPart]));
      expect(response.status, value.fileName).toBe(415);
      expect(await codeOf(response)).toBe("file_type_not_accepted");
    }
    expect(fake.put).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(0);
  });

  it("case 9: one byte over the cap inside a body under the declared limit is 413", async () => {
    seedDefault();
    const huge = new Uint8Array(INTERVIEW_ARTEFACT_MAX_BYTES + 1);
    huge.set(ascii("%PDF-"));

    const response = await route.POST(await uploadRequest([
      { name: "file", value: { bytes: huge, fileName: "huge.pdf", type: "application/pdf" } }, confirmPart,
    ]));

    expect(response.status).toBe(413);
    expect(await codeOf(response)).toBe("file_too_large");
    expect(fake.put).not.toHaveBeenCalled();
  }, 30_000);

  it("case 10: empty, duplicate, missing and extra fields are each refused", async () => {
    seedDefault();

    const empty = await route.POST(await uploadRequest([
      { name: "file", value: { bytes: new Uint8Array(0), fileName: "empty.pdf", type: "application/pdf" } },
      confirmPart,
    ]));
    expect(empty.status).toBe(400);
    expect(await codeOf(empty)).toBe("file_empty");

    for (const parts of [
      [pdfPart(), pdfPart({ fileName: "second.pdf" }), confirmPart],
      [confirmPart],
    ]) {
      const response = await route.POST(await uploadRequest(parts));
      expect(response.status).toBe(400);
      expect(await codeOf(response)).toBe("file_required");
    }

    const extra = await route.POST(await uploadRequest([
      pdfPart(), confirmPart, { name: "note", value: "ra727 extra" },
    ]));
    expect(extra.status).toBe(400);
    expect(await codeOf(extra)).toBe("invalid_body");
    expect(fake.put).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(0);
  });

  it("case 10a: a 501-character description is 400 invalid_body", async () => {
    seedDefault();

    const response = await route.POST(await uploadRequest([
      pdfPart(), confirmPart, { name: "description", value: "x".repeat(501) },
    ]));

    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe("invalid_body");
    expect(fake.put).not.toHaveBeenCalled();
  });

  it("case 11: a question outside the pinned set is 400; no question stores a NULL response", async () => {
    seedDefault();

    let response = await route.POST(await uploadRequest([pdfPart(), questionPart("A1.01"), confirmPart]));
    expect(response.status).toBe(400);
    expect(await codeOf(response)).toBe("question_not_in_set");
    expect(fake.put).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(0);

    response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));
    expect(response.status).toBe(201);
    const rowsFound = await artefactRows();
    expect(rowsFound).toHaveLength(1);
    expect(rowsFound[0].response_id).toBeNull();
    expect(rowsFound[0].question_id).toBeNull();
  });

  it("case 12: the file cap is 409 artefact_limit_reached and nothing is put", async () => {
    seedDefault();
    for (let index = 0; index < INTERVIEW_ARTEFACT_MAX_FILES; index += 1) {
      seedArtefact({ id: `iart_ra727-${index}`, respondentId: RESPONDENT, responseId: RESPONSE });
    }

    const response = await route.POST(await uploadRequest([pdfPart(), confirmPart]));

    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe("artefact_limit_reached");
    expect(fake.put).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(INTERVIEW_ARTEFACT_MAX_FILES);
  });

  it("case 13: a withdrawal during put is 409 artefact_not_stored and the object is deleted", async () => {
    seedDefault();
    onPutHook = () => {
      db.exec(`UPDATE interview_respondents SET status = 'withdrawn' WHERE id = ${lit(RESPONDENT)}`);
    };

    const response = await route.POST(await uploadRequest([pdfPart(), questionPart("A4.03"), confirmPart]));

    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe("artefact_not_stored");
    expect(await artefactRows()).toHaveLength(0);
    expect(fake.delete).toHaveBeenCalledTimes(1);
    const putKey = fake.put.mock.calls[0][0];
    expect(fake.delete.mock.calls[0][0]).toBe(putKey);
    expect(fake.objects.size).toBe(0);
  });

  it("case 14 and 14a: a throwing INSERT is 500, deletes the object and logs only the error shape", async () => {
    seedDefault();
    beforeRun = (sql) => {
      if (sql.startsWith("INSERT INTO interview_artefacts")) throw new TypeError("boom");
    };
    const quiet = [
      vi.spyOn(console, "log").mockImplementation(() => {}),
      vi.spyOn(console, "warn").mockImplementation(() => {}),
      vi.spyOn(console, "info").mockImplementation(() => {}),
    ];

    try {
      const response = await route.POST(await uploadRequest([
        {
          name: "file",
          value: { bytes: PDF, fileName: "ra727 a@e2e.invalid quote.pdf", type: "application/pdf" },
        },
        { name: "description", value: "RA synthetic description" },
        confirmPart,
      ]));

      expect(response.status).toBe(500);
      expect(fake.delete).toHaveBeenCalledTimes(1);
      expect(fake.delete.mock.calls[0][0]).toBe(fake.put.mock.calls[0][0]);
      expect(consoleError).toHaveBeenCalledTimes(1);
      const line = consoleError.mock.calls[0][0] as string;
      expect(Object.keys(JSON.parse(line)).sort()).toEqual(["errorName", "event", "requestId"]);
      expect(JSON.parse(line)).toMatchObject({
        event: "interview_me_artefacts_post_error",
        errorName: "TypeError",
        requestId: expect.any(String),
      });
      expect(line).not.toContain("@");
      expect(line).not.toContain("quote");
      expect(line).not.toContain("synthetic");
      for (const spy of quiet) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of quiet) spy.mockRestore();
    }
  });
});

describe("GET /api/v1/interviews/me/artefacts (EBATT-727 Sprint 3)", () => {
  it("case 15: asked, the caller's own rows and the limits", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedConsent(RESPONDENT);
    seedResponse({ id: RESPONSE, respondentId: RESPONDENT });
    seedArtefact({ id: "iart_ra727-own", respondentId: RESPONDENT, responseId: RESPONSE, fileName: "own.pdf" });
    seedRespondent({ id: OTHER_RESPONDENT, invitationId: null });
    seedArtefact({ id: "iart_ra727-other", respondentId: OTHER_RESPONDENT, fileName: "other.pdf" });

    const response = await route.GET(GET_REQUEST());

    expect(response.status).toBe(200);
    const body = await successBody<ArtefactListResult>(response);
    expect(body.result.asked).toEqual([{ guideId: "A4", artefacts: A4_ARTEFACTS }]);
    expect(body.result.artefacts).toHaveLength(1);
    expect(body.result.artefacts[0].fileName).toBe("own.pdf");
    expect(Object.keys(body.result.artefacts[0]).sort()).toEqual(VIEW_KEYS);
    for (const forbidden of ["r2Key", "sha256", "responseId", "uploadedBy"]) {
      expect(body.result.artefacts[0]).not.toHaveProperty(forbidden);
    }
    expect(body.result.limits).toEqual({ maxBytes: 20971520, maxFiles: 20 });
  });

  it("case 16: a guide whose artefacts is null is skipped in asked", async () => {
    seedCohort();
    seedInvitation();
    seedRespondent();
    seedConsent(RESPONDENT);
    seedResponse({ id: RESPONSE, respondentId: RESPONDENT, guideId: "A4", bankVersion: "A4@2" });
    seedResponse({
      id: "ra727-resp-a6", respondentId: RESPONDENT, guideId: "A6", bankVersion: A6_VERSION,
    });

    const response = await route.GET(GET_REQUEST());

    expect(response.status).toBe(200);
    const body = await successBody<ArtefactListResult>(response);
    expect(body.result.asked).toEqual([{ guideId: "A4", artefacts: A4_ARTEFACTS }]);
    expect(body.result.asked).toHaveLength(1);
  });
});

/**
 * EBATT-727 Sprint 4 cases 1-5 plus 5a and 5b (SPEC §5 S4, plan S4.3 Phase 6): DELETE
 * /api/v1/interviews/me/artefacts. Same harness as Sprint 3: only authentication and the tenant
 * resolver are mocked; the route, the queries and the storage step run against real SQLite and a
 * fake PROJECT_DOCS. A7's fixture name and description ride on the throwing case only so the one
 * log line can be checked for what it must not carry.
 */
describe("DELETE /api/v1/interviews/me/artefacts (EBATT-727 Sprint 4)", () => {
  const OWN_ID = "iart_11111111-1111-4111-8111-111111111111";
  const OTHER_ID = "iart_22222222-2222-4222-8222-222222222222";

  const deleteRequest = (body: unknown): NextRequest => new NextRequest(URL_UNDER_TEST, {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

  const ownRow = async (): Promise<Record<string, unknown> | null> =>
    d1.prepare("SELECT id, status FROM interview_artefacts WHERE id = ?1").bind(OWN_ID)
      .first<Record<string, unknown>>();

  it("case 1: an own stored file is deleted from R2 and D1 in one call", async () => {
    seedDefault();
    seedArtefact({ id: OWN_ID, respondentId: RESPONDENT, responseId: RESPONSE, fileName: "own.pdf" });

    const response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));

    expect(response.status).toBe(200);
    const body = await successBody<{ artefactId: string; deleted: boolean; pendingDeletion: boolean }>(response);
    expect(body.result).toEqual({ artefactId: OWN_ID, deleted: true, pendingDeletion: false });
    expect(fake.delete).toHaveBeenCalledTimes(1);
    expect(fake.delete.mock.calls[0][0]).toBe(`interview-artefacts/${RESPONDENT}/${OWN_ID}`);
    expect(await ownRow()).toBeNull();
  });

  it("case 2: a refused R2 delete keeps the row pending, and a second DELETE retries it", async () => {
    seedDefault();
    seedArtefact({ id: OWN_ID, respondentId: RESPONDENT, responseId: RESPONSE });
    deleteFailure = new Error("r2 refused the delete");

    let response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));
    expect(response.status).toBe(200);
    let body = await successBody<{ deleted: boolean; pendingDeletion: boolean }>(response);
    expect(body.result).toMatchObject({ deleted: false, pendingDeletion: true });
    expect((await ownRow())?.status).toBe("delete_pending");

    response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));
    expect(response.status).toBe(200);
    body = await successBody<{ deleted: boolean; pendingDeletion: boolean }>(response);
    expect(body.result).toMatchObject({ deleted: true, pendingDeletion: false });
    expect(fake.delete).toHaveBeenCalledTimes(2);
    expect(await ownRow()).toBeNull();
  });

  it("case 3: another respondent's artefact id is 404 and neither R2 nor its row is touched", async () => {
    seedDefault();
    seedRespondent({ id: OTHER_RESPONDENT, invitationId: null });
    seedArtefact({ id: OTHER_ID, respondentId: OTHER_RESPONDENT, fileName: "other.pdf" });

    const response = await route.DELETE(deleteRequest({ artefactId: OTHER_ID }));

    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe("artefact_not_found");
    expect(fake.delete).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(1);
  });

  it("case 4: a malformed or non-conforming body is 400 invalid_body and reads no row", async () => {
    seedDefault();
    seedArtefact({ id: OWN_ID, respondentId: RESPONDENT, responseId: RESPONSE });

    for (const body of [
      {},
      "11111111-1111-4111-8111-111111111111",
      { artefactId: OWN_ID, extra: 1 },
      "{not json",
    ]) {
      const response = await route.DELETE(deleteRequest(body));
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await codeOf(response)).toBe("invalid_body");
    }
    expect(fake.delete).not.toHaveBeenCalled();
    expect(await artefactRows()).toHaveLength(1);
  });

  it("case 5: form-only consent is 403, a complete interview is 409, and no bucket is 503", async () => {
    seedDefault('["form"]');
    let response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe("upload_not_consented");
    db.exec("DELETE FROM interview_consents");

    seedConsent(RESPONDENT, '["form","upload"]');
    db.exec("UPDATE interview_responses SET status = 'complete'");
    response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));
    expect(response.status).toBe(409);
    expect(await codeOf(response)).toBe("response_complete");

    db.exec("UPDATE interview_responses SET status = 'in_progress'");
    setContext({ DB: d1 });
    response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));
    expect(response.status).toBe(503);
    expect(await codeOf(response)).toBe("storage_unavailable");
    expect(fake.delete).not.toHaveBeenCalled();
  });

  it("case 5a: a row that vanishes after the R2 accept is 404 artefact_not_found (A7)", async () => {
    seedDefault();
    seedArtefact({ id: OWN_ID, respondentId: RESPONDENT, responseId: RESPONSE });
    onDeleteHook = () => {
      db.exec(`DELETE FROM interview_artefacts WHERE id = ${lit(OWN_ID)}`);
    };

    const response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));

    expect(response.status).toBe(404);
    expect(await codeOf(response)).toBe("artefact_not_found");
    expect(fake.delete).toHaveBeenCalledTimes(1);
    expect(await ownRow()).toBeNull();
  });

  it("case 5b: a throwing row DELETE is 500 and one error line with no file name or description (A7)", async () => {
    seedDefault();
    seedArtefact({
      id: OWN_ID, respondentId: RESPONDENT, responseId: RESPONSE,
      fileName: "ra727 a@e2e.invalid quote.pdf", description: "RA synthetic description",
    });
    beforeRun = (sql) => {
      if (sql.startsWith("DELETE FROM interview_artefacts")) throw new TypeError("boom");
    };

    const response = await route.DELETE(deleteRequest({ artefactId: OWN_ID }));

    expect(response.status).toBe(500);
    expect(consoleError).toHaveBeenCalledTimes(1);
    const line = consoleError.mock.calls[0][0] as string;
    expect(Object.keys(JSON.parse(line)).sort()).toEqual(["errorName", "event", "requestId"]);
    expect(JSON.parse(line)).toMatchObject({
      event: "interview_me_artefacts_delete_error",
      errorName: "TypeError",
      requestId: expect.any(String),
    });
    expect(line).not.toContain("@");
    expect(line).not.toContain("quote");
    expect(line).not.toContain("synthetic");
  });
});
