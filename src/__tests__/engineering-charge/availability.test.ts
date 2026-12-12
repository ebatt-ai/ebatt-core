/**
 * EBATT-894 sprint 3: the availability rule (spec §5 tests 6–10). `decideAvailability` is pure;
 * `loadChargeAvailability` runs for real over a sqlite-backed D1 adapter (the pattern of
 * src/__tests__/auth/user-signin-orgs.test.ts:31-82), so `loadSiteOwnerFacts` and the live
 * invitation read execute, not a mock.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { TenantConfig } from "@/lib/api/tenant";
import { DEFAULT_SITE_SETTINGS } from "@/lib/tenant/site-settings";
import {
  decideAvailability, loadChargeAvailability, type AvailabilityFacts,
} from "@/lib/engineering-charge/availability";
import type { QuoteRequestRow } from "@/lib/quotes/queries";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

interface ProgressStatement {
  bind(...values: unknown[]): ProgressStatement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** A D1Database-shaped adapter (prepare → bind → all/first/run) over the SQLite handle. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): ProgressStatement => {
    const stmt = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const statement: ProgressStatement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        stmt.all(...args);
        return { results: [], success: true, meta: {} };
      },
    };
    return statement;
  };
  const db = {
    prepare,
    batch: async (statements: ProgressStatement[]): Promise<Result[]> =>
      statements.map((statement) => {
        statement.run();
        return { results: [], success: true, meta: {} };
      }),
  };
  return db as unknown as D1Database;
}

const TENANT_ID = "site-1";
const OWNER_ORG = "org-owner";
const BUYER_ORG = "org-buyer";
const RFQ_ID = "rfq-1";

function tenant(overrides: Partial<TenantConfig> = {}): TenantConfig {
  return {
    id: TENANT_ID,
    name: "Branded Site",
    domain: "branded.example",
    displayName: "Branded Site",
    fromEmail: "no-reply@branded.example",
    replyToEmail: "support@branded.example",
    corsOrigin: "https://branded.example",
    cookieDomain: "branded.example",
    stripeProductPrefix: "branded",
    sourceSite: "branded",
    siteSettings: { ...DEFAULT_SITE_SETTINGS, engineeringCharge: true },
    ...overrides,
  };
}

function rfq(overrides: Partial<Pick<QuoteRequestRow, "id" | "siteId" | "orgId" | "status">> = {}) {
  return { id: RFQ_ID, siteId: TENANT_ID, orgId: BUYER_ORG, status: "submitted", ...overrides };
}

function facts(overrides: Partial<AvailabilityFacts> = {}): AvailabilityFacts {
  return {
    settingOn: true,
    tenantId: TENANT_ID,
    rfq: rfq(),
    ownerOrgId: OWNER_ORG,
    ownerHasC5: true,
    invitationLive: true,
    ...overrides,
  };
}

interface Scenario {
  ownerStatus?: "active" | "suspended";
  c5Status?: "active" | "pending" | "suspended" | null;
  invitationStatus?: "pending" | "sent" | "viewed" | "accepted" | "declined" | "expired" | null;
}

function loaderDb({
  ownerStatus = "active",
  c5Status = "active",
  invitationStatus = "accepted",
}: Scenario = {}): D1Database {
  const handle = openSqlite(":memory:");
  handle.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, owner_org_id TEXT);
    CREATE TABLE organisations (id TEXT PRIMARY KEY, name TEXT, status TEXT);
    CREATE TABLE capability_grants (org_id TEXT, capability TEXT, status TEXT);
    CREATE TABLE rfq_invitations (rfq_id TEXT, invitee_org_id TEXT, reason TEXT, status TEXT);
    INSERT INTO tenants (id, owner_org_id) VALUES ('${TENANT_ID}', '${OWNER_ORG}');
    INSERT INTO organisations (id, name, status) VALUES ('${OWNER_ORG}', 'Owner Co', '${ownerStatus}');
    INSERT INTO organisations (id, name, status) VALUES ('${BUYER_ORG}', 'Buyer Co', 'active');
  `);
  if (c5Status !== null) {
    handle.exec(
      `INSERT INTO capability_grants (org_id, capability, status) VALUES ('${OWNER_ORG}', 'C5', '${c5Status}')`,
    );
  }
  if (invitationStatus !== null) {
    handle.exec(
      `INSERT INTO rfq_invitations (rfq_id, invitee_org_id, reason, status) VALUES ('${RFQ_ID}', '${OWNER_ORG}', 'site_owner', '${invitationStatus}')`,
    );
  }
  return adapter(handle);
}

describe("decideAvailability", () => {
  it("is available only when all four conditions hold, first failure in source order (16 rows)", () => {
    for (const settingOn of [true, false]) {
      for (const siteOk of [true, false]) {
        for (const ownerHasC5 of [true, false]) {
          for (const invitationLive of [true, false]) {
            const result = decideAvailability(facts({
              settingOn,
              rfq: rfq({ siteId: siteOk ? TENANT_ID : "other-site" }),
              ownerHasC5,
              invitationLive,
            }));
            const expected = !settingOn
              ? "setting_off"
              : !siteOk
                ? "other_site"
                : !ownerHasC5
                  ? "no_c5"
                  : !invitationLive
                    ? "no_site_owner_invitation"
                    : null;
            const label = `settingOn=${settingOn} siteOk=${siteOk} ownerHasC5=${ownerHasC5} invitationLive=${invitationLive}`;
            if (expected === null) {
              expect(result, label).toEqual({ available: true, vendorOrgId: OWNER_ORG });
            } else {
              expect(result, label).toEqual({ available: false, reason: expected });
            }
          }
        }
      }
    }
  });

  it("refuses a closed RFQ, a buyer without an org and the vendor itself", () => {
    for (const status of ["draft", "expired", "cancelled"]) {
      expect(decideAvailability(facts({ rfq: rfq({ status }) }))).toEqual({
        available: false, reason: "rfq_not_open",
      });
    }
    expect(decideAvailability(facts({ rfq: rfq({ orgId: null }) }))).toEqual({
      available: false, reason: "no_buyer_org",
    });
    expect(decideAvailability(facts({ rfq: rfq({ orgId: OWNER_ORG }) }))).toEqual({
      available: false, reason: "buyer_is_vendor",
    });
  });
});

describe("loadChargeAvailability", () => {
  it("returns setting_off for ebatt without touching D1 (tenantSiteSettings pins it)", async () => {
    const prepare = vi.fn(() => {
      throw new Error("D1 must not be read when the setting is off");
    });
    const db = { prepare } as unknown as D1Database;
    const result = await loadChargeAvailability(
      db,
      tenant({ id: "ebatt", siteSettings: { ...DEFAULT_SITE_SETTINGS, engineeringCharge: true } }),
      rfq(),
    );
    expect(result).toEqual({ available: false, reason: "setting_off" });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("runs the real loader over SQLite: C5 and invitation status decide availability", async () => {
    await expect(loadChargeAvailability(loaderDb(), tenant(), rfq()))
      .resolves.toEqual({ available: true, vendorOrgId: OWNER_ORG });

    for (const c5Status of ["suspended", "pending"] as const) {
      await expect(loadChargeAvailability(loaderDb({ c5Status }), tenant(), rfq()))
        .resolves.toEqual({ available: false, reason: "no_c5" });
    }
    await expect(loadChargeAvailability(loaderDb({ ownerStatus: "suspended" }), tenant(), rfq()))
      .resolves.toEqual({ available: false, reason: "no_c5" });

    for (const invitationStatus of ["declined", "expired"] as const) {
      await expect(loadChargeAvailability(loaderDb({ invitationStatus }), tenant(), rfq()))
        .resolves.toEqual({ available: false, reason: "no_site_owner_invitation" });
    }
    for (const invitationStatus of ["pending", "sent", "viewed", "accepted"] as const) {
      await expect(loadChargeAvailability(loaderDb({ invitationStatus }), tenant(), rfq()))
        .resolves.toEqual({ available: true, vendorOrgId: OWNER_ORG });
    }

    await expect(loadChargeAvailability(loaderDb({ invitationStatus: null }), tenant(), rfq()))
      .resolves.toEqual({ available: false, reason: "no_site_owner_invitation" });
  });
});

describe("LIVE_INVITATION_SQL", () => {
  it("names rfq_invitations, never quote_requests (ADR-049)", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/engineering-charge/availability.ts"),
      "utf-8",
    );
    const match = /const LIVE_INVITATION_SQL = `([\s\S]*?)`;/.exec(source);
    expect(match, "LIVE_INVITATION_SQL template literal not found").not.toBeNull();
    const sql = match![1];
    expect(sql.trimStart()).toMatch(/^SELECT 1 AS live FROM rfq_invitations/);
    expect(sql).not.toContain("quote_requests");
  });
});
