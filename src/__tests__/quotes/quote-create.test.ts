/**
 * EBATT-664 (MT_P1A_S3R) Sprint 4: seller-authorised quote creation from an RFQ, over real SQLite.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * shipped 0086, 0087 and 0088 migrations are applied in full to stub/real parent tables, and the
 * D1 adapter's `batch` is a real BEGIN / COMMIT / ROLLBACK transaction, so the atomicity case means
 * what it says. Seed users before 0086 so its personal-org and membership backfill creates the
 * fixture organisations; the vendor organisation is inserted after 0086 with an explicit org_id so
 * the test does not depend on AUTOINCREMENT.
 *
 * Proves: the two stored authorisation paths (invitation, matched vendor) and the rejected
 * `users.tenant_id` rule, the invitation status/role/buyer guards, market selection and mismatch,
 * totals and the rebate/tax rules, the stored quote/line rows and the batch rollback, plus the A5
 * preview lookup and the two Zod schemas (including A6).
 * Does NOT prove: the route wiring or runtime behaviour (spec §8.A, Sprint 7) or production D1.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { ActorContext } from "@/lib/orgs/actor-context";
import type { MembershipRole } from "@/lib/orgs/types";
import {
  createQuoteFromRfq,
  createQuoteFromRfqSchema,
  loadQuotePreview,
  loadRfqForSeller,
  quoteLineInputSchema,
  type CreateQuoteFromRfqInput,
} from "@/lib/quotes/quote-create";
import { CREDIT_LINE_DESCRIPTION } from "@/lib/engineering-charge/copy";
import { withEngineeringCredit } from "@/lib/engineering-charge/credit";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");

/** The one migration file with `suffix`. */
function migration(suffix: string): string {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
}

/** The `CREATE TABLE …` block starting at `marker`, through its `);` / `) STRICT;` terminator. */
function extractDdl(file: string, marker: string): string {
  const source = read(file);
  const start = source.indexOf(marker);
  if (start < 0) throw new Error(`${marker} not found in ${file}`);
  const ends = ["\n);", "\n) STRICT;"].map((t) => source.indexOf(t, start)).filter((i) => i >= 0);
  const end = Math.min(...ends);
  const terminator = source.startsWith("\n) STRICT;", end) ? "\n) STRICT;" : "\n);";
  return source.slice(start, end + terminator.length);
}

const usersDdl = extractDdl("0038a_users-role-expert-rebuild.sql", "CREATE TABLE users_new (").replace(
  "users_new",
  "users",
);
const manufacturersDdl = extractDdl("0003_battery-tables.sql", "CREATE TABLE manufacturers (");
const profilesDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE manufacturer_profiles (");
const junctionDdl = extractDdl("0009_quote-engine.sql", "CREATE TABLE quote_request_manufacturers (");
const projectContextsDdl = extractDdl(
  "0027_project-contexts.sql",
  "CREATE TABLE IF NOT EXISTS project_contexts (",
);
const quoteRequestsDdl = extractDdl(
  "0072_quote-requests-source-type-codification.sql",
  "CREATE TABLE quote_requests_new (",
).replace("quote_requests_new", "quote_requests");
const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) =>
    typeof value === "boolean" ? Number(value) : value === undefined ? null : value,
  );

/** A D1Database-shaped adapter; `batch` runs its statements inside one real transaction. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string): Statement => {
    const statement = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        statement.all(...args);
        return { results: [], success: true, meta: {} };
      },
      execute: () => statement.all(...args),
    };
    return prepared;
  };

  const db = {
    prepare,
    batch: async (statements: Statement[]): Promise<Result[]> => {
      handle.exec("BEGIN");
      try {
        const results = statements.map((statement) => {
          statement.execute();
          return { results: [], success: true, meta: {} };
        });
        handle.exec("COMMIT");
        return results;
      } catch (err) {
        handle.exec("ROLLBACK");
        throw err;
      }
    },
  };
  return db as unknown as D1Database;
}

let handle: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] => handle.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);

/** Stub/real parent tables, the fixture users, then the three real migrations. */
function applySchema(): void {
  handle.exec(usersDdl);
  handle.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);");
  handle.exec(manufacturersDdl);
  handle.exec(profilesDdl);
  handle.exec("CREATE TABLE quote_responses (id TEXT PRIMARY KEY);");
  handle.exec(projectContextsDdl);
  handle.exec(quoteRequestsDdl);
  handle.exec(migration("quote-buyer-identity"));
  handle.exec(junctionDdl);

  // Before 0086: its personal-org/membership backfill creates org_u_<id> for every row.
  handle.exec(`
    INSERT INTO tenants (id, name) VALUES
      ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');
    INSERT INTO users (id, email, email_verified, email_domain, domain_type, tenant_id, role) VALUES
      ('u_seller', 'seller@kereru.example', 1, 'kereru.example', 'business', 'kereru', 'user'),
      ('u_buyer', 'buyer@example.test', 1, 'example.test', 'business', 'ebatt', 'user'),
      ('u_viewer', 'viewer@example.test', 1, 'example.test', 'business', 'ebatt', 'user'),
      ('u_stranger', 'stranger@example.test', 1, 'example.test', 'business', 'kereru', 'user'),
      ('u_vendor', 'vendor@example.test', 1, 'example.test', 'business', 'ebatt', 'user');
  `);
  handle.exec(migration("organisations-memberships"));
  handle.exec(migration("rfq-invitations"));
  handle.exec(migration("generic-quotes-markets"));
  handle.exec(migration("engineering-charges"));

  // After 0086: an explicit vendor organisation, so 9001 does not depend on AUTOINCREMENT.
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name) VALUES
      ('org_kereru', 'kereru', 'business', 'Kereru Power'),
      ('org_vendor', 'vendor', 'business', 'RA664 Vendor');
    INSERT INTO memberships (user_id, org_id, role, source) VALUES
      ('u_vendor', 'org_vendor', 'member', 'vendor_join');
    INSERT INTO manufacturers (id, name, country, org_id) VALUES
      (9001, 'RA664 Vendor', 'NZ', 'org_vendor');
  `);
  handle.exec("UPDATE tenants SET owner_org_id = 'org_kereru' WHERE id = 'kereru';");
}

function makeActor(
  orgId: string | null,
  role: MembershipRole | null,
  canSeeCost = false,
): ActorContext | undefined {
  if (orgId === null) return undefined;
  return {
    org: {
      id: orgId,
      slug: orgId,
      kind: orgId.startsWith("org_u_") ? "personal" : "business",
      name: orgId,
    },
    membershipRole: role,
    projectAccess: "all",
    canSeeCost,
    capabilities: [],
    isOperatorStaff: false,
  };
}

const seller = (): ActorContext | undefined => makeActor("org_kereru", "member", true);
const vendor = (): ActorContext | undefined => makeActor("org_vendor", "member");
const personalOrgId = (userId: string): string => `org_u_${userId}`;
const stranger = (): ActorContext | undefined => makeActor(personalOrgId("u_stranger"), "owner");

interface RfqOptions {
  buyerOrgId?: string | null;
  status?: string;
  deliveryCountry?: string | null;
  buyerName?: string | null;
  buyerCompany?: string | null;
}

/** Seed one RFQ directly: each test controls its status, buyer org and delivery country. */
function seedRfq(id: string, options: RfqOptions = {}): void {
  const buyer = options.buyerOrgId === undefined ? personalOrgId("u_buyer") : options.buyerOrgId;
  const country = options.deliveryCountry === undefined ? "Australia" : options.deliveryCountry;
  const buyerName = options.buyerName === undefined ? null : options.buyerName;
  const buyerCompany = options.buyerCompany === undefined ? null : options.buyerCompany;
  handle.exec(`
    INSERT INTO quote_requests
      (id, user_id, title, source_type, quantity, status, org_id, delivery_country,
       buyer_name, buyer_company)
    VALUES (${lit(id)}, 'u_buyer', ${lit(`RFQ ${id}`)}, 'manual', 1,
            ${lit(options.status ?? "submitted")},
            ${buyer === null ? "NULL" : lit(buyer)},
            ${country === null ? "NULL" : lit(country)},
            ${buyerName === null ? "NULL" : lit(buyerName)},
            ${buyerCompany === null ? "NULL" : lit(buyerCompany)});
  `);
}

function invite(rfqId: string, orgId: string, status = "pending", reason = "site_owner"): void {
  handle.exec(`
    INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, role, reason, status)
    VALUES (${lit(`inv_${rfqId}_${orgId}`)}, ${lit(rfqId)}, ${lit(orgId)}, 'prime',
            ${lit(reason)}, ${lit(status)});
  `);
}

function matchManufacturer(rfqId: string, status = "pending"): void {
  handle.exec(`
    INSERT INTO quote_request_manufacturers (quote_request_id, manufacturer_id, status)
    VALUES (${lit(rfqId)}, 9001, ${lit(status)});
  `);
}

function insertDraftQuote(id: string, rfqId: string, sellerOrgId: string): void {
  handle.exec(`
    INSERT INTO quotes (id, seller_org_id, buyer_org_id, rfq_id, currency, market_id,
                        tax_name, tax_rate_bp, created_by)
    VALUES (${lit(id)}, ${lit(sellerOrgId)}, ${lit(personalOrgId("u_buyer"))}, ${lit(rfqId)},
            'AUD', 'AU', 'GST', 1000, 'u_seller');
  `);
}

function lineInput(
  quantity: number,
  unitPriceMinor: number,
  extra: Partial<CreateQuoteFromRfqInput["lines"][number]> = {},
): CreateQuoteFromRfqInput["lines"][number] {
  return { kind: "product", description: "Battery rack", quantity, unitPriceMinor, ...extra };
}

function input(
  rfqId: string,
  overrides: Partial<CreateQuoteFromRfqInput> = {},
): CreateQuoteFromRfqInput {
  return {
    rfqId,
    marketId: "AU",
    validUntil: "2030-01-31",
    lines: [lineInput(2, 100000), lineInput(1, 50000)],
    ...overrides,
  };
}

function quoteRow(quoteId: string): Row {
  return rows(`SELECT * FROM quotes WHERE id = ${lit(quoteId)}`)[0];
}

const quoteCount = (rfqId: string): number =>
  count(`SELECT COUNT(*) AS n FROM quotes WHERE rfq_id = ${lit(rfqId)}`);

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  applySchema();
  db = adapter(handle);
});

afterEach(() => {
  handle.close();
});

describe("EBATT-664 Sprint 4 — seller-authorised quote create", () => {
  it("should create a draft from an invited site owner and accept the invitation", async () => {
    seedRfq("rfq_invited");
    invite("rfq_invited", "org_kereru");

    const result = await createQuoteFromRfq(db, input("rfq_invited"), seller(), "u_seller");

    expect("kind" in result).toBe(false);
    const { quoteId, lineCount } = result as { quoteId: string; lineCount: number };
    expect(quoteId).toMatch(/^q_/);
    expect(lineCount).toBe(2);
    const quote = quoteRow(quoteId);
    expect(quote.seller_org_id).toBe("org_kereru");
    expect(quote.buyer_org_id).toBe(personalOrgId("u_buyer"));
    expect(quote.status).toBe("draft");
    expect(Number(quote.subtotal_minor)).toBe(250000);
    expect(Number(quote.tax_minor)).toBe(25000);
    expect(Number(quote.total_minor)).toBe(275000);
    expect(
      rows(`SELECT status FROM rfq_invitations WHERE rfq_id = 'rfq_invited'`)[0].status,
    ).toBe("accepted");
  });

  it("should authorise a matched vendor and refuse an org with neither path", async () => {
    seedRfq("rfq_vendor");
    matchManufacturer("rfq_vendor");
    const matched = await createQuoteFromRfq(db, input("rfq_vendor"), vendor(), "u_vendor");
    expect("kind" in matched).toBe(false);
    expect(quoteRow((matched as { quoteId: string }).quoteId).seller_org_id).toBe("org_vendor");

    seedRfq("rfq_none");
    const refused = await createQuoteFromRfq(db, input("rfq_none"), seller(), "u_seller");
    expect(refused).toEqual({ kind: "seller_not_authorised" });
    expect(quoteCount("rfq_none")).toBe(0);
  });

  it("should refuse a preview to an org with neither an invitation nor a junction row", async () => {
    seedRfq("rfq_preview_none");
    expect(await loadQuotePreview(db, "rfq_preview_none", seller())).toEqual({
      kind: "seller_not_authorised",
    });

    seedRfq("rfq_preview_declined");
    invite("rfq_preview_declined", "org_kereru", "declined");
    expect(await loadQuotePreview(db, "rfq_preview_declined", seller())).toEqual({
      kind: "seller_not_authorised",
    });
  });

  it("should not authorise through users.tenant_id — the rejected rule", async () => {
    // The stranger's users.tenant_id points at kereru, whose owner org is org_kereru.
    expect(rows(`SELECT tenant_id FROM users WHERE id = 'u_stranger'`)[0].tenant_id).toBe(
      "kereru",
    );
    expect(
      rows(`SELECT owner_org_id FROM tenants WHERE id = 'kereru'`)[0].owner_org_id,
    ).toBe("org_kereru");
    seedRfq("rfq_stranger");
    invite("rfq_stranger", "org_kereru");

    const outcome = await createQuoteFromRfq(db, input("rfq_stranger"), stranger(), "u_stranger");

    expect(outcome).toEqual({ kind: "seller_not_authorised" });
    expect(quoteCount("rfq_stranger")).toBe(0);
  });

  it("should authorise sent/viewed invitations but not declined/expired ones", async () => {
    for (const status of ["declined", "expired"]) {
      seedRfq(`rfq_${status}`);
      invite(`rfq_${status}`, "org_kereru", status);
      expect(await createQuoteFromRfq(db, input(`rfq_${status}`), seller(), "u_seller")).toEqual({
        kind: "seller_not_authorised",
      });
    }
    for (const status of ["sent", "viewed"]) {
      seedRfq(`rfq_${status}`);
      invite(`rfq_${status}`, "org_kereru", status);
      const outcome = await createQuoteFromRfq(db, input(`rfq_${status}`), seller(), "u_seller");
      expect("kind" in outcome).toBe(false);
    }
  });

  it("should not authorise a vendor through a declined or expired junction row (A7)", async () => {
    for (const status of ["declined", "expired"]) {
      seedRfq(`rfq_vendor_${status}`);
      matchManufacturer(`rfq_vendor_${status}`, status);
      expect(
        await createQuoteFromRfq(db, input(`rfq_vendor_${status}`), vendor(), "u_vendor"),
      ).toEqual({ kind: "seller_not_authorised" });
      expect(await loadQuotePreview(db, `rfq_vendor_${status}`, vendor())).toEqual({
        kind: "seller_not_authorised",
      });
      expect(quoteCount(`rfq_vendor_${status}`)).toBe(0);
    }
  });

  it("should refuse a viewer on create but allow the preview", async () => {
    seedRfq("rfq_viewer");
    invite("rfq_viewer", "org_kereru");
    const viewer = makeActor("org_kereru", "viewer");

    expect(await createQuoteFromRfq(db, input("rfq_viewer"), viewer, "u_viewer")).toEqual({
      kind: "actor_read_only",
    });
    expect(quoteCount("rfq_viewer")).toBe(0);

    const preview = await loadQuotePreview(db, "rfq_viewer", viewer);
    expect("kind" in preview).toBe(false);
    expect((preview as { rfq: { id: string } }).rfq.id).toBe("rfq_viewer");
  });

  it("should return actor_without_org on both reads for an actor with no org", async () => {
    seedRfq("rfq_noactor");
    invite("rfq_noactor", "org_kereru");
    expect(await createQuoteFromRfq(db, input("rfq_noactor"), undefined, "u_seller")).toEqual({
      kind: "actor_without_org",
    });
    expect(await loadQuotePreview(db, "rfq_noactor", undefined)).toEqual({
      kind: "actor_without_org",
    });
  });

  it("should refuse a missing buyer org and a self-quote without writing a row", async () => {
    seedRfq("rfq_nobuyer", { buyerOrgId: null });
    invite("rfq_nobuyer", "org_kereru");
    expect(await createQuoteFromRfq(db, input("rfq_nobuyer"), seller(), "u_seller")).toEqual({
      kind: "buyer_org_missing",
    });

    seedRfq("rfq_self", { buyerOrgId: "org_kereru" });
    invite("rfq_self", "org_kereru");
    expect(await createQuoteFromRfq(db, input("rfq_self"), seller(), "u_seller")).toEqual({
      kind: "self_quote",
    });

    expect(quoteCount("rfq_nobuyer")).toBe(0);
    expect(quoteCount("rfq_self")).toBe(0);
  });

  it("should refuse a preview with no buyer org and preview a self-quote RFQ normally", async () => {
    seedRfq("rfq_preview_nobuyer", { buyerOrgId: null });
    invite("rfq_preview_nobuyer", "org_kereru");
    expect(await loadQuotePreview(db, "rfq_preview_nobuyer", seller())).toEqual({
      kind: "buyer_org_missing",
    });

    seedRfq("rfq_preview_self", { buyerOrgId: "org_kereru" });
    invite("rfq_preview_self", "org_kereru");
    const preview = await loadQuotePreview(db, "rfq_preview_self", seller());
    expect("kind" in preview).toBe(false);
    const previewData = preview as { sellerOrgId: string; buyerOrgId: string };
    expect(previewData.sellerOrgId).toBe("org_kereru");
    expect(previewData.buyerOrgId).toBe("org_kereru");
  });

  it("should reject an unknown market and a market that contradicts the delivery country", async () => {
    seedRfq("rfq_us");
    invite("rfq_us", "org_kereru");
    expect(
      await createQuoteFromRfq(db, input("rfq_us", { marketId: "US" }), seller(), "u_seller"),
    ).toEqual({ kind: "market_not_found", marketId: "US" });

    seedRfq("rfq_au");
    invite("rfq_au", "org_kereru");
    expect(
      await createQuoteFromRfq(db, input("rfq_au", { marketId: "NZ" }), seller(), "u_seller"),
    ).toEqual({ kind: "market_mismatch", rfqCountry: "AU", marketId: "NZ" });
  });

  it("should accept the seller's market when the delivery country resolves to no market", async () => {
    for (const [rfqId, country] of [
      ["rfq_nullcountry", null],
      ["rfq_uncoded", "US"],
      ["rfq_freetext", "Freedonia"],
    ] as const) {
      seedRfq(rfqId, { deliveryCountry: country });
      invite(rfqId, "org_kereru");
      const outcome = await createQuoteFromRfq(db, input(rfqId, { marketId: "AU" }), seller(), "u_seller");
      expect("kind" in outcome).toBe(false);
    }
  });

  it("should treat a non-actionable RFQ status as not found", async () => {
    for (const status of ["draft", "cancelled"]) {
      seedRfq(`rfq_${status}`, { status });
      invite(`rfq_${status}`, "org_kereru");
      expect(await createQuoteFromRfq(db, input(`rfq_${status}`), seller(), "u_seller")).toEqual({
        kind: "rfq_not_found",
      });
    }
  });

  it("should price taxable lines, exclude a rebate from the tax base and zero tax for an importer", async () => {
    seedRfq("rfq_totals");
    invite("rfq_totals", "org_kereru");
    const taxable = await createQuoteFromRfq(db, input("rfq_totals"), seller(), "u_seller");
    const taxableQuote = quoteRow((taxable as { quoteId: string }).quoteId);
    expect(Number(taxableQuote.subtotal_minor)).toBe(250000);
    expect(Number(taxableQuote.tax_minor)).toBe(25000);
    expect(Number(taxableQuote.total_minor)).toBe(275000);

    seedRfq("rfq_rebate");
    invite("rfq_rebate", "org_kereru");
    const rebate = await createQuoteFromRfq(
      db,
      input("rfq_rebate", {
        lines: [lineInput(2, 100000), lineInput(1, -50000, { kind: "rebate" })],
      }),
      seller(),
      "u_seller",
    );
    const rebateQuote = quoteRow((rebate as { quoteId: string }).quoteId);
    expect(Number(rebateQuote.subtotal_minor)).toBe(150000);
    expect(Number(rebateQuote.tax_minor)).toBe(20000);
    expect(Number(rebateQuote.total_minor)).toBe(170000);

    seedRfq("rfq_importer");
    invite("rfq_importer", "org_kereru");
    const imported = await createQuoteFromRfq(
      db,
      input("rfq_importer", { importerOfRecord: "AU" }),
      seller(),
      "u_seller",
    );
    const importedQuote = quoteRow((imported as { quoteId: string }).quoteId);
    expect(Number(importedQuote.tax_minor)).toBe(0);
    expect(Number(importedQuote.total_minor)).toBe(Number(importedQuote.subtotal_minor));
    expect(Number(importedQuote.tax_resolved)).toBe(1);
  });

  it("should store one line per input line with indicative confirmation and the frozen snapshot", async () => {
    seedRfq("rfq_rows");
    invite("rfq_rows", "org_kereru");
    const result = await createQuoteFromRfq(
      db,
      input("rfq_rows", {
        lines: [
          lineInput(2, 100000, { brand: "EnerSys", model: "SBS 100", costMinor: 70000 }),
          lineInput(3, 25000, { kind: "service", taxable: false, leadTimeDays: 10 }),
        ],
      }),
      seller(),
      "u_seller",
    );
    const { quoteId } = result as { quoteId: string };
    const lines = rows(`SELECT * FROM quote_lines WHERE quote_id = ${lit(quoteId)} ORDER BY line_no`);

    expect(lines).toHaveLength(2);
    expect(lines.map((row) => Number(row.line_no))).toEqual([1, 2]);
    expect(lines[0].brand).toBe("EnerSys");
    expect(Number(lines[0].line_total_minor)).toBe(200000);
    expect(Number(lines[0].taxable)).toBe(1);
    expect(lines[1].brand).toBeNull();
    expect(Number(lines[1].taxable)).toBe(0);
    for (const row of lines) {
      expect(row.confirmation).toBe("indicative");
      expect(row.confirmed_at).toBeNull();
      expect(row.engine_check).toBeNull();
      expect(row.sourced_from_line_id).toBeNull();
      expect(row.supplier_org_id).toBe("org_kereru");
      expect(row.warranty_holder_org_id).toBe("org_kereru");
      expect(Number(row.tax_rate_bp)).toBe(1000);
    }
    expect(JSON.parse(String(lines[0].snapshot_json))).toEqual({
      kind: "product",
      description: "Battery rack",
      brand: "EnerSys",
      model: "SBS 100",
      quantity: 2,
      unitPriceMinor: 100000,
    });
    expect(JSON.parse(String(lines[1].snapshot_json))).toMatchObject({ brand: null, model: null });
  });

  it("should price and store the engineering-charge credit line untaxed (EBATT-905)", async () => {
    seedRfq("rfq_credit");
    invite("rfq_credit", "org_kereru");
    handle.exec(`
      INSERT INTO engineering_charges
        (id, rfq_id, site_id, vendor_org_id, buyer_org_id, buyer_user_id, status,
         received_amount_minor, received_currency, received_at, created_at, updated_at)
      VALUES ('ec_credit', 'rfq_credit', 'kereru', 'org_kereru',
              ${lit(personalOrgId("u_buyer"))}, 'u_buyer', 'received',
              123456, 'AUD', '2026-12-05T00:00:00.000Z',
              '2026-12-05T00:00:00.000Z', '2026-12-05T00:00:00.000Z');
    `);

    const credited = await withEngineeringCredit(
      db,
      input("rfq_credit", { lines: [lineInput(1, 500000)] }),
      "org_kereru",
      new Date("2026-12-05T00:00:00Z"),
    );
    expect(credited.ok).toBe(true);
    if (!credited.ok) return;

    const result = await createQuoteFromRfq(db, credited.input, seller(), "u_seller");
    expect("kind" in result).toBe(false);
    const { quoteId } = result as { quoteId: string };

    const quote = quoteRow(quoteId);
    expect(Number(quote.subtotal_minor)).toBe(376544);
    expect(Number(quote.tax_minor)).toBe(50000);
    expect(Number(quote.total_minor)).toBe(426544);

    const lines = rows(`SELECT * FROM quote_lines WHERE quote_id = ${lit(quoteId)} ORDER BY line_no`);
    expect(lines).toHaveLength(2);
    expect(lines[1].kind).toBe("rebate");
    expect(lines[1].description).toBe(CREDIT_LINE_DESCRIPTION);
    expect(Number(lines[1].quantity)).toBe(1);
    expect(Number(lines[1].unit_price_minor)).toBe(-123456);
    expect(Number(lines[1].line_total_minor)).toBe(-123456);
    expect(Number(lines[1].taxable)).toBe(0);
    expect(JSON.parse(String(lines[1].snapshot_json))).toMatchObject({
      kind: "rebate",
      description: CREDIT_LINE_DESCRIPTION,
      quantity: 1,
      unitPriceMinor: -123456,
    });
  });

  it("should roll the whole batch back when a line insert fails", async () => {
    seedRfq("rfq_atomic");
    invite("rfq_atomic", "org_kereru");
    handle.exec(`
      CREATE TRIGGER boom_line BEFORE INSERT ON quote_lines
      WHEN NEW.line_no = 2 BEGIN SELECT RAISE(ABORT, 'boom'); END;
    `);

    await expect(
      createQuoteFromRfq(db, input("rfq_atomic"), seller(), "u_seller"),
    ).rejects.toThrow();
    expect(quoteCount("rfq_atomic")).toBe(0);
    expect(count(`SELECT COUNT(*) AS n FROM quote_lines`)).toBe(0);
  });

  it("should return the seller's preview with the A5 draft lookup scoped to that seller", async () => {
    seedRfq("rfq_preview");
    invite("rfq_preview", "org_kereru");

    const preview = (await loadQuotePreview(db, "rfq_preview", seller())) as {
      sellerOrgId: string;
      buyerOrgId: string;
      suggestedMarketId: string | null;
      markets: { marketId: string; taxRateBp: number }[];
      existingQuoteId: string | null;
    };
    expect(preview.sellerOrgId).toBe("org_kereru");
    expect(preview.buyerOrgId).toBe(personalOrgId("u_buyer"));
    expect(preview.suggestedMarketId).toBe("AU");
    expect(preview.markets.map((market) => market.marketId)).toEqual(["AU", "NZ"]);
    expect(preview.markets.map((market) => market.taxRateBp)).toEqual([1000, 1500]);
    expect(preview.existingQuoteId).toBeNull();

    const created = await createQuoteFromRfq(db, input("rfq_preview"), seller(), "u_seller");
    const { quoteId } = created as { quoteId: string };
    const afterCreate = (await loadQuotePreview(db, "rfq_preview", seller())) as {
      existingQuoteId: string | null;
    };
    expect(afterCreate.existingQuoteId).toBe(quoteId);

    // A5: another seller's draft on the same RFQ is never returned.
    seedRfq("rfq_other");
    invite("rfq_other", "org_kereru");
    insertDraftQuote("q_other_seller", "rfq_other", "org_vendor");
    const other = (await loadQuotePreview(db, "rfq_other", seller())) as {
      existingQuoteId: string | null;
    };
    expect(other.existingQuoteId).toBeNull();
  });

  it("should return the seller's identity facts from loadRfqForSeller", async () => {
    seedRfq("rfq_facts");
    invite("rfq_facts", "org_kereru");
    const rfq = await loadRfqForSeller(db, "rfq_facts", seller());
    expect(rfq).toMatchObject({
      id: "rfq_facts",
      status: "submitted",
      deliveryCountry: "Australia",
      sellerOrgId: "org_kereru",
      buyerOrgId: personalOrgId("u_buyer"),
      invited: true,
      matchedVendor: false,
    });
  });

  it("should carry the stored buyer identity on the seller preview and RFQ facts", async () => {
    seedRfq("rfq_identity", {
      buyerName: "Ada Lovelace",
      buyerCompany: "Analytical Engines Ltd",
    });
    invite("rfq_identity", "org_kereru");

    const preview = (await loadQuotePreview(db, "rfq_identity", seller())) as {
      rfq: { buyerName: string | null; buyerCompany: string | null };
    };
    expect(preview.rfq.buyerName).toBe("Ada Lovelace");
    expect(preview.rfq.buyerCompany).toBe("Analytical Engines Ltd");

    const rfq = await loadRfqForSeller(db, "rfq_identity", seller());
    expect(rfq).toMatchObject({
      buyerName: "Ada Lovelace",
      buyerCompany: "Analytical Engines Ltd",
    });
  });

  it("should return null buyer identity for a legacy RFQ with no snapshot", async () => {
    seedRfq("rfq_legacy");
    invite("rfq_legacy", "org_kereru");

    const preview = (await loadQuotePreview(db, "rfq_legacy", seller())) as {
      rfq: { buyerName: string | null; buyerCompany: string | null };
    };
    expect(preview.rfq.buyerName).toBeNull();
    expect(preview.rfq.buyerCompany).toBeNull();
  });
});

describe("EBATT-679 Sprint 2 — selected_publisher authorisation", () => {
  const PUBLISHER = "selected_publisher";

  it("should mark a live selected_publisher invitation as invited (pending/sent/viewed)", async () => {
    for (const status of ["pending", "sent", "viewed"]) {
      seedRfq(`rfq_sp_${status}`);
      invite(`rfq_sp_${status}`, "org_kereru", status, PUBLISHER);
      expect(await loadRfqForSeller(db, `rfq_sp_${status}`, seller())).toMatchObject({
        invited: true,
        matchedVendor: false,
      });
    }
  });

  it("should not mark a declined or expired selected_publisher invitation as invited", async () => {
    for (const status of ["declined", "expired"]) {
      seedRfq(`rfq_sp_${status}`);
      invite(`rfq_sp_${status}`, "org_kereru", status, PUBLISHER);
      expect(await loadRfqForSeller(db, `rfq_sp_${status}`, seller())).toMatchObject({
        invited: false,
        matchedVendor: false,
      });
    }
  });

  it("should create a draft for a selected_publisher invitee and accept that invitation", async () => {
    seedRfq("rfq_sp_create");
    invite("rfq_sp_create", "org_kereru", "pending", PUBLISHER);

    const result = await createQuoteFromRfq(db, input("rfq_sp_create"), seller(), "u_seller");

    expect("kind" in result).toBe(false);
    const { quoteId } = result as { quoteId: string };
    expect(quoteRow(quoteId).seller_org_id).toBe("org_kereru");
    expect(
      rows(`SELECT reason, status FROM rfq_invitations WHERE rfq_id = 'rfq_sp_create'`)[0],
    ).toEqual({ reason: PUBLISHER, status: "accepted" });
  });
});

describe("EBATT-684 Sprint 5 — derived_from_publisher authorisation", () => {
  const DERIVED = "derived_from_publisher";

  it("should preview and create for a derived_from_publisher invitee and accept that invitation", async () => {
    seedRfq("rfq_derived");
    invite("rfq_derived", "org_kereru", "pending", DERIVED);

    expect(await loadRfqForSeller(db, "rfq_derived", seller())).toMatchObject({
      invited: true,
      matchedVendor: false,
    });
    const preview = (await loadQuotePreview(db, "rfq_derived", seller())) as { sellerOrgId: string };
    expect(preview.sellerOrgId).toBe("org_kereru");

    const result = await createQuoteFromRfq(db, input("rfq_derived"), seller(), "u_seller");

    expect("kind" in result).toBe(false);
    const { quoteId } = result as { quoteId: string };
    expect(quoteRow(quoteId).seller_org_id).toBe("org_kereru");
    expect(
      rows(`SELECT reason, status FROM rfq_invitations WHERE rfq_id = 'rfq_derived'`)[0],
    ).toEqual({ reason: DERIVED, status: "accepted" });
  });

  it("should name the reason in both SQL reason lists (authorise and accept)", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/quotes/quote-create.ts"), "utf-8");
    expect(source.match(/'selected_publisher', 'derived_from_publisher'\)/g)).toHaveLength(2);
  });
});

describe("EBATT-664 Sprint 4 — create schemas", () => {
  it("should reject a positive rebate and a negative non-rebate line", () => {
    expect(
      quoteLineInputSchema.safeParse({ kind: "rebate", description: "Discount", quantity: 1, unitPriceMinor: 100 }).success,
    ).toBe(false);
    expect(
      quoteLineInputSchema.safeParse({ kind: "product", description: "Rack", quantity: 1, unitPriceMinor: -100 }).success,
    ).toBe(false);
    expect(
      quoteLineInputSchema.safeParse({
        kind: "rebate",
        description: "Discount",
        quantity: 1,
        unitPriceMinor: -50000,
      }).success,
    ).toBe(true);
  });

  it("should require importerOfRecord to equal marketId (A6)", () => {
    const body = { rfqId: "rfq_1", marketId: "AU", lines: [lineInput(1, 100)] };
    expect(createQuoteFromRfqSchema.safeParse({ ...body, importerOfRecord: "NZ" }).success).toBe(
      false,
    );
    expect(createQuoteFromRfqSchema.safeParse({ ...body, importerOfRecord: "AU" }).success).toBe(
      true,
    );
    expect(createQuoteFromRfqSchema.safeParse(body).success).toBe(true);
  });
});
