/**
 * EBATT-967 Sprint 2 — POST /api/v1/admin/testimonials/[id]/decision (SPEC §8.1 cases 31–38).
 *
 * Boundary mocks: auth and the tenant resolver only. The gate, requirePlatformRole, the envelope
 * and the decision SQL run for real against 0131's testimonials table in SQLite, so the
 * conditional UPDATE and the approve-time hash re-check are exercised by the engine.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { D1Database } from "@/lib/cloudflare-types";
import type { UserRole } from "@/lib/auth/types";
import type { Capability, MembershipRole } from "@/lib/orgs/types";

const { authenticateRequest, resolveTenantFromHost } = vi.hoisted(() => ({
  authenticateRequest: vi.fn(),
  resolveTenantFromHost: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest }));
vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenantFromHost,
}));

import { POST } from "@/app/api/v1/admin/testimonials/[id]/decision/route";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { TESTIMONIAL_CONSENT_VERSION, canonicalContent } from "@/lib/testimonials/types";
import { openSqlite, type SqliteDb } from "../../../../../../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

const ORIGINAL_SWITCH = process.env.TESTIMONIALS_ENABLED;
const BODY = "A clean testimonial body long enough.";
const BYLINE = "Sarah K.";
const FEATURES = ["ieee485"] as const;
const HASH = createHash("sha256").update(canonicalContent(BODY, BYLINE, FEATURES)).digest("hex");

let sqlite: SqliteDb;
let db: D1Database;

const quote = (value: string | null): string =>
  value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

interface SeedRow {
  id: string;
  status?: string;
  body?: string | null;
  byline?: string | null;
  featuresTicked?: string | null;
  featuresProven?: string | null;
  contentSha256?: string | null;
  decidedAt?: string | null;
}

function seedTestimonial(row: SeedRow): void {
  const values = [
    quote(row.id),
    quote("ebatt"),
    quote("u-author"),
    quote(row.body === undefined ? BODY : row.body),
    quote(row.byline === undefined ? BYLINE : row.byline),
    quote("initial"),
    "0",
    quote(row.featuresTicked === undefined ? JSON.stringify(FEATURES) : row.featuresTicked),
    quote(row.featuresProven === undefined ? JSON.stringify(FEATURES) : row.featuresProven),
    quote(row.contentSha256 === undefined ? HASH : row.contentSha256),
    quote(TESTIMONIAL_CONSENT_VERSION),
    quote(row.status ?? "submitted"),
    quote("2026-12-01 09:00:00"),
    quote(row.decidedAt ?? null),
    "NULL",
    "NULL",
    "NULL",
  ];
  sqlite.exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at, decided_at,
        decided_by, withdrawn_at, github_issue_number)
     VALUES (${values.join(", ")})`,
  );
}

function row(id: string): Record<string, unknown> {
  return (sqlite.prepare(`SELECT * FROM testimonials WHERE id = '${id}'`).all() as unknown as Record<string, unknown>[])[0];
}

function setupCfContext(env: Record<string, unknown> = { DB: db }): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env };
}

function clearCfContext(): void {
  delete (globalThis as any)[Symbol.for("__cloudflare-context__")];
}

const TENANT = {
  id: "ebatt",
  domain: "ebatt.ai",
  corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai",
  name: "eBatt.ai",
  displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai",
  stripeProductPrefix: "eBatt.ai",
  sourceSite: "ebatt.ai",
};
const OPERATOR_ORG = { id: OPERATOR_ORG_ID, slug: "ebatt", kind: "operator" as const, name: "eBatt.ai" };

interface AuthOptions {
  role?: UserRole;
  membershipRole?: MembershipRole;
  capabilities?: Capability[];
  isOperatorStaff?: boolean;
}

function authAs(options: AuthOptions = {}): void {
  authenticateRequest.mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "u-op",
      email: "operator@example.com",
      tenantId: "ebatt",
      role: options.role ?? "admin",
      rateLimitTier: "pro",
      actor: {
        org: OPERATOR_ORG,
        membershipRole: options.membershipRole ?? "owner",
        projectAccess: "all",
        canSeeCost: true,
        capabilities: options.capabilities ?? [],
        isOperatorStaff: options.isOperatorStaff ?? true,
      },
    },
    tenant: TENANT,
  });
}

function post(id: string, body: string, host = "ebatt.ai"): NextRequest {
  return new NextRequest(`http://localhost/api/v1/admin/testimonials/${id}/decision`, {
    method: "POST",
    headers: { Host: host, "content-type": "application/json" },
    body,
  });
}

async function call(id: string, action: unknown, host = "ebatt.ai"): Promise<Response> {
  return POST(post(id, JSON.stringify({ action }), host), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveTenantFromHost.mockResolvedValue({ id: "ebatt" });
  process.env.TESTIMONIALS_ENABLED = "true";
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("testimonials"));
  sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL)`);
  db = createSqliteD1(sqlite).db;
  setupCfContext();
});

afterEach(() => {
  sqlite.close();
  clearCfContext();
  vi.unstubAllEnvs();
  if (ORIGINAL_SWITCH === undefined) delete process.env.TESTIMONIALS_ENABLED;
  else process.env.TESTIMONIALS_ENABLED = ORIGINAL_SWITCH;
});

describe("POST /api/v1/admin/testimonials/[id]/decision", () => {
  it("answers 404 while the switch is off and on a branded Host, before auth", async () => {
    delete process.env.TESTIMONIALS_ENABLED;
    const off = await call("a", "approve");
    expect(off.status).toBe(404);
    expect(authenticateRequest).not.toHaveBeenCalled();

    process.env.TESTIMONIALS_ENABLED = "true";
    resolveTenantFromHost.mockResolvedValue({ id: "branded" });
    const branded = await call("a", "approve", "branded.example");
    expect(branded.status).toBe(404);
    expect(authenticateRequest).not.toHaveBeenCalled();
  });

  it("answers 401 without a session and 403 for a non-operator", async () => {
    authenticateRequest.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    expect((await call("a", "approve")).status).toBe(401);

    authAs({ role: "user", isOperatorStaff: false });
    expect((await call("a", "approve")).status).toBe(403);

    authAs({ isOperatorStaff: false });
    const outside = await call("a", "approve");
    expect(outside.status).toBe(403);
    expect((await outside.json()).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
  });

  it("answers 400 for malformed JSON, an unknown action, a missing action and an extra key", async () => {
    authAs();

    const malformed = await POST(post("a", "{"), { params: Promise.resolve({ id: "a" }) });
    expect(malformed.status).toBe(400);
    expect((await malformed.json()).error.message).toBe("Invalid JSON body");

    for (const body of [JSON.stringify({ action: "reject" }), JSON.stringify({}), JSON.stringify({ action: "approve", extra: true })]) {
      const response = await POST(post("a", body), { params: Promise.resolve({ id: "a" }) });
      expect(response.status, body).toBe(400);
      const parsed = await response.json();
      expect(parsed.error.message, body).toBe("Invalid request body");
      expect(Array.isArray(parsed.error.details.issues), body).toBe(true);
    }
  });

  it("approves a matching submitted row and returns the envelope", async () => {
    seedTestimonial({ id: "a" });
    authAs();

    const response = await call("a", "approve");
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.metadata.standard).toBe("EBATT-967");
    expect(body.result.testimonial).toEqual({ id: "a", status: "approved" });
    const stored = row("a");
    expect(stored.status).toBe("approved");
    expect(stored.decided_by).toBe("u-op");
    expect(stored.decided_at).not.toBeNull();
  });

  it("answers 409 with the exact PRD line when the body changed, leaving the row submitted", async () => {
    seedTestimonial({ id: "a" });
    sqlite.exec(`UPDATE testimonials SET body = '${BODY} Changed.' WHERE id = 'a'`);
    authAs();

    const response = await call("a", "approve");

    expect(response.status).toBe(409);
    expect((await response.json()).error.message).toBe(
      "These words changed after they were sent. Not approved.",
    );
    expect(row("a").status).toBe("submitted");
    expect(row("a").decided_at).toBeNull();
  });

  it("answers 404 for an unknown id and 409 for a wrong from-status", async () => {
    seedTestimonial({ id: "declined-row", status: "declined", decidedAt: "2026-12-03 09:00:00" });
    authAs();

    expect((await call("missing", "approve")).status).toBe(404);

    const wrong = await call("declined-row", "approve");
    expect(wrong.status).toBe(409);
    expect((await wrong.json()).error.message).toBe(
      "This testimonial is not awaiting that decision.",
    );
  });

  it("takes down an approved row with status declined", async () => {
    seedTestimonial({ id: "approved-row", status: "approved", decidedAt: "2026-12-03 09:00:00" });
    authAs();

    const response = await call("approved-row", "take_down");

    expect(response.status).toBe(200);
    expect((await response.json()).result.testimonial).toEqual({
      id: "approved-row",
      status: "declined",
    });
    expect(row("approved-row").status).toBe("declined");
  });

  it("never writes the body, byline, features or content hash", async () => {
    seedTestimonial({ id: "a" });
    const before = row("a");
    authAs();

    await call("a", "approve");

    const after = row("a");
    for (const column of ["body", "byline", "features_ticked", "features_proven", "content_sha256"]) {
      expect(after[column], column).toEqual(before[column]);
    }
  });
});
