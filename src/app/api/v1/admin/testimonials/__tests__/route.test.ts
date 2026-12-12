/**
 * EBATT-967 Sprint 1 — GET /api/v1/admin/testimonials (SPEC §8.1 cases 12–19).
 *
 * Boundary mocks: auth and the tenant resolver only. The gate, requirePlatformRole, the envelope
 * and the list SQL run for real against 0131's testimonials table in SQLite; the adapter's `runs`
 * log proves the probe reads no row.
 */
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

import { GET } from "@/app/api/v1/admin/testimonials/route";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { TESTIMONIAL_CONSENT_VERSION } from "@/lib/testimonials/types";
import { openSqlite, type SqliteDb } from "../../../../../../../scripts/lib/local-d1-sqlite";
import {
  createSqliteD1,
  migrationSql,
  type RunLog,
} from "@/__tests__/interviews/helpers/sqlite-d1";

const ORIGINAL_SWITCH = process.env.TESTIMONIALS_ENABLED;

let sqlite: SqliteDb;
let db: D1Database;
let runs: RunLog[];

const quote = (value: string | null): string =>
  value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

function seedTestimonial(id: string, status: string, submittedAt: string): void {
  sqlite.exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at, decided_at,
        decided_by, withdrawn_at, github_issue_number)
     VALUES (${quote(id)}, 'ebatt', 'u-author', 'A clean testimonial body long enough.',
       'Sarah K.', 'initial', 0, ${quote(JSON.stringify(["ieee485"]))},
       ${quote(JSON.stringify(["ieee485"]))}, ${quote("a".repeat(64))},
       ${quote(TESTIMONIAL_CONSENT_VERSION)}, ${quote(status)}, ${quote(submittedAt)},
       ${status === "approved" ? quote("2026-12-03 09:00:00") : "NULL"}, NULL, NULL, NULL)`,
  );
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

function get(query = "", host = "ebatt.ai"): NextRequest {
  return new NextRequest(`http://localhost/api/v1/admin/testimonials${query}`, {
    method: "GET",
    headers: { Host: host },
  });
}

async function json(response: Response): Promise<any> {
  return response.json();
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveTenantFromHost.mockResolvedValue({ id: "ebatt" });
  process.env.TESTIMONIALS_ENABLED = "true";
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("testimonials"));
  sqlite.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL)`);
  sqlite.exec(`INSERT INTO users (id, email) VALUES ('u-author', 'author@example.com')`);
  ({ db, runs } = createSqliteD1(sqlite));
  setupCfContext();
});

afterEach(() => {
  sqlite.close();
  clearCfContext();
  vi.unstubAllEnvs();
  if (ORIGINAL_SWITCH === undefined) delete process.env.TESTIMONIALS_ENABLED;
  else process.env.TESTIMONIALS_ENABLED = ORIGINAL_SWITCH;
});

describe("GET /api/v1/admin/testimonials", () => {
  it("answers 404 while the switch is off, before auth and the tenant resolver", async () => {
    delete process.env.TESTIMONIALS_ENABLED;
    const response = await GET(get());

    expect(response.status).toBe(404);
    expect((await json(response)).error.message).toBe("Not found");
    expect(authenticateRequest).not.toHaveBeenCalled();
    expect(resolveTenantFromHost).not.toHaveBeenCalled();
  });

  it("answers 404 on a branded Host before auth", async () => {
    resolveTenantFromHost.mockResolvedValue({ id: "branded" });
    const response = await GET(get("", "branded.example"));

    expect(response.status).toBe(404);
    expect(authenticateRequest).not.toHaveBeenCalled();
  });

  it("answers 503 with no D1 binding", async () => {
    clearCfContext();
    const response = await GET(get());

    expect(response.status).toBe(503);
    const body = await json(response);
    expect(body.error.type).toBe("internal_error");
    expect(body.error.message).toBe("Service temporarily unavailable");
    expect(authenticateRequest).not.toHaveBeenCalled();
  });

  it("answers 401 without a session", async () => {
    authenticateRequest.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const response = await GET(get());

    expect(response.status).toBe(401);
    expect((await json(response)).error.type).toBe("authentication_error");
  });

  it("answers 403 for a user role and for an admin outside the operator organisation", async () => {
    authAs({ role: "user", isOperatorStaff: false });
    expect((await GET(get())).status).toBe(403);

    authAs({ isOperatorStaff: false });
    const outside = await GET(get());
    expect(outside.status).toBe(403);
    expect((await json(outside)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );
  });

  it("answers the probe without reading the list", async () => {
    authAs();
    const response = await GET(get("?probe=1"));

    expect(response.status).toBe(200);
    expect((await json(response)).result.enabled).toBe(true);
    expect(runs).toEqual([]);
  });

  it("returns the default list in the EBATT-967 envelope with the mapped rows", async () => {
    seedTestimonial("s1", "submitted", "2026-12-01 09:00:00");
    seedTestimonial("a1", "approved", "2026-11-01 09:00:00");
    seedTestimonial("d1", "declined", "2026-11-02 09:00:00");
    authAs();

    const response = await GET(get());
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.metadata.standard).toBe("EBATT-967");
    expect(body.result.testimonials.map((row: any) => row.id)).toEqual(["s1", "a1"]);
    const row = body.result.testimonials[0];
    expect(row.email).toBe("author@example.com");
    expect(row.featuresTicked).toEqual(["ieee485"]);
    expect(row.featuresProven).toEqual(["ieee485"]);
    expect(row.submittedAt).toBe("2026-12-01 09:00:00");
  });

  it("filters ?status=submitted and rejects ?status=declined", async () => {
    seedTestimonial("s1", "submitted", "2026-12-01 09:00:00");
    seedTestimonial("a1", "approved", "2026-11-01 09:00:00");
    authAs();

    const filtered = await GET(get("?status=submitted"));
    expect((await json(filtered)).result.testimonials.map((row: any) => row.id)).toEqual(["s1"]);

    const rejected = await GET(get("?status=declined"));
    expect(rejected.status).toBe(400);
    expect((await json(rejected)).error.message).toBe("status must be submitted or approved");
  });
});
