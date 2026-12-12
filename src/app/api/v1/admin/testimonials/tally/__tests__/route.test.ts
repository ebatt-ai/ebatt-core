/**
 * EBATT-967 Sprint 4 — GET /api/v1/admin/testimonials/tally (SPEC §8.1 cases 50–51).
 *
 * Boundary mocks: auth and the tenant resolver only. The gate, requirePlatformRole, the envelope
 * and the tally SQL run for real against 0131's testimonials table in SQLite, so the status filter
 * and the per-row set behaviour are engine-tested, not mocked.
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

import { GET } from "@/app/api/v1/admin/testimonials/tally/route";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { TESTIMONIAL_CONSENT_VERSION } from "@/lib/testimonials/types";
import { TESTIMONIAL_FEATURES } from "@/lib/testimonials/features";
import { openSqlite, type SqliteDb } from "../../../../../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

const ORIGINAL_SWITCH = process.env.TESTIMONIALS_ENABLED;

let sqlite: SqliteDb;
let db: D1Database;

const quote = (value: string | null): string =>
  value === null ? "NULL" : `'${value.replace(/'/g, "''")}'`;

function seedTestimonial(
  id: string,
  status: string,
  featuresTicked: string | null,
): void {
  sqlite.exec(
    `INSERT INTO testimonials
       (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
        features_proven, content_sha256, consent_version, status, submitted_at, decided_at,
        decided_by, withdrawn_at, github_issue_number)
     VALUES (${quote(id)}, 'ebatt', 'u-author', 'A clean testimonial body long enough.',
       'Sarah K.', 'initial', 0, ${quote(featuresTicked)},
       NULL, ${quote("a".repeat(64))},
       ${quote(TESTIMONIAL_CONSENT_VERSION)}, ${quote(status)}, '2026-12-01 09:00:00',
       ${status === "approved" || status === "declined" ? quote("2026-12-03 09:00:00") : "NULL"},
       NULL, NULL, NULL)`,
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

function get(host = "ebatt.ai"): NextRequest {
  return new NextRequest("http://localhost/api/v1/admin/testimonials/tally", {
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

describe("GET /api/v1/admin/testimonials/tally", () => {
  it("answers 404 while off before auth, 401 without a session, 403 for a non-operator and 200 for an operator (case 50)", async () => {
    delete process.env.TESTIMONIALS_ENABLED;
    const off = await GET(get());
    expect(off.status).toBe(404);
    expect((await json(off)).error.message).toBe("Not found");
    expect(authenticateRequest).not.toHaveBeenCalled();
    expect(resolveTenantFromHost).not.toHaveBeenCalled();

    process.env.TESTIMONIALS_ENABLED = "true";
    authenticateRequest.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    expect((await GET(get())).status).toBe(401);

    authAs({ role: "user", isOperatorStaff: false });
    expect((await GET(get())).status).toBe(403);

    authAs({ isOperatorStaff: false });
    const outside = await GET(get());
    expect(outside.status).toBe(403);
    expect((await json(outside)).error.message).toBe(
      "This action is limited to platform operator staff.",
    );

    authAs();
    const response = await GET(get());
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.metadata.standard).toBe("EBATT-967");
    expect(body.result.tally.map((entry: any) => entry.id)).toEqual(
      TESTIMONIAL_FEATURES.map((feature) => feature.id),
    );
  });

  it("counts the declined row's tick and not the withdrawn row's blanked tick (case 51)", async () => {
    seedTestimonial("s1", "submitted", JSON.stringify(["ieee485"]));
    seedTestimonial("d1", "declined", JSON.stringify(["h2venting"]));
    seedTestimonial("w1", "withdrawn", null);
    authAs();

    const body = await json(await GET(get()));
    const counts = new Map<string, number>(
      body.result.tally.map((entry: any) => [entry.id, entry.count]),
    );

    expect(counts.get("ieee485")).toBe(1);
    expect(counts.get("h2venting")).toBe(1);
    expect(body.result.tally).toHaveLength(9);
  });
});
