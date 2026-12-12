/**
 * EBATT-646 / BF-9 — preview/submit scope parity.
 *
 * The match preview route and submitQuoteRequest must build their Stage 1
 * criteria with the same builder, so the vendors the preview lists are exactly
 * the vendors a submit writes quote_request_manufacturers rows for. Runs the
 * real matching.ts, queries.ts and match route against one fake D1.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const USER_ID = "user-parity-646";
const QUOTE_ID = "quote-parity-646";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn().mockResolvedValue({
    success: true,
    context: {
      authMethod: "session",
      userId: "user-parity-646",
      email: "parity@example.test",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
    },
    tenant: { id: "ebatt" },
  }),
  // EBATT-659 Sprint 3: /match now resolves the acting tenant before matching (A7).
  requestTenant: (auth: { tenant: unknown }) => auth.tenant,
}));

type Row = Record<string, unknown>;

function makeProfile(
  manufacturerId: number,
  name: string,
  vendorType: string,
): Row {
  return {
    id: manufacturerId,
    manufacturer_id: manufacturerId,
    manufacturer_name: name,
    regions_served: '["north_america"]',
    chemistries_offered: '["LiFePO4"]',
    min_capacity_ah: 10,
    max_capacity_ah: 5000,
    voltage_ranges: "[48]",
    typical_lead_time_days: 21,
    certifications: "[]",
    notes: null,
    vendor_type: vendorType,
  };
}

const PROFILES: Row[] = [
  makeProfile(10, "A Battery Vendor", "battery"),
  makeProfile(11, "B DcSystem Vendor", "dc_system"),
  makeProfile(12, "C Both Vendor", "both"),
];

function makeDraftRow(sourceType: string): Row {
  return {
    id: QUOTE_ID,
    user_id: USER_ID,
    title: "Parity RFQ",
    source_type: sourceType,
    source_data_json: null,
    chemistry: "LiFePO4",
    system_voltage: 48,
    min_capacity_ah: 200,
    quantity: 1,
    cells_per_string: null,
    application_type: null,
    delivery_region: "north_america",
    delivery_country: null,
    delivery_city: null,
    required_by_date: null,
    urgency: "normal",
    requirements_text: null,
    design_constraints_json: null,
    status: "draft",
    sent_at: null,
    expires_at: null,
    response_count: 0,
    accepted_response_id: null,
    accepted_at: null,
    created_at: 1700000000,
    updated_at: 1700000000,
    project_id: null,
  };
}

interface FakeDb {
  prepare: (sql: string) => unknown;
  dump: ReturnType<typeof vi.fn>;
  batch: ReturnType<typeof vi.fn>;
  exec: ReturnType<typeof vi.fn>;
}

function createFakeDb(row: Row): { db: FakeDb; inserted: number[] } {
  const inserted: number[] = [];
  let status = row.status as string;

  const db: FakeDb = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const statement = {
        bind(...bound: unknown[]) {
          args = bound;
          return statement;
        },
        async first() {
          if (sql.includes("FROM quote_requests")) {
            return { ...row, status };
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM manufacturer_profiles")) {
            return { results: PROFILES };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO quote_request_manufacturers")) {
            inserted.push(args[1] as number);
          }
          if (sql.includes("UPDATE quote_requests")) {
            status = "submitted";
          }
          return {};
        },
      };
      return statement;
    },
    dump: vi.fn(),
    batch: vi.fn(),
    exec: vi.fn(),
  };

  return { db, inserted };
}

async function callPreview(): Promise<number[]> {
  const { POST } = await import("@/app/api/v1/quotes/[id]/match/route");
  const response = await POST(
    new NextRequest(`http://localhost/api/v1/quotes/${QUOTE_ID}/match`, {
      method: "POST",
    }),
    { params: Promise.resolve({ id: QUOTE_ID }) },
  );
  expect(response.status).toBe(200);
  const json = (await response.json()) as {
    result: { matches: { manufacturerId: number }[] };
  };
  return json.result.matches.map((match) => match.manufacturerId);
}

async function callSubmit(db: FakeDb): Promise<number> {
  const { submitQuoteRequest } = await import("@/lib/quotes/queries");
  const outcome = await submitQuoteRequest(db as never, QUOTE_ID, USER_ID);
  expect(outcome.error).toBeNull();
  expect(outcome.result).not.toBeNull();
  return outcome.result!.manufacturersMatched;
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

describe("RFQ preview/submit vendor-type scope parity", () => {
  it("6a: a DCSC draft previews and writes rows for exactly the dc_system scope", async () => {
    const { db, inserted } = createFakeDb(makeDraftRow("dcsc_configurator"));
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: { DB: db } };

    const previewIds = await callPreview();
    const notified = await callSubmit(db);

    expect([...previewIds].sort((a, b) => a - b)).toEqual([11, 12]);
    expect([...inserted].sort((a, b) => a - b)).toEqual([11, 12]);
    expect([...inserted].sort((a, b) => a - b)).toEqual(
      [...previewIds].sort((a, b) => a - b),
    );
    expect(notified).toBe(2);
    expect(inserted).not.toContain(10);
  });

  it("6b: an IEEE 485 draft previews and writes rows for exactly the battery scope", async () => {
    const { db, inserted } = createFakeDb(makeDraftRow("ieee485_calculator"));
    (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] = { env: { DB: db } };

    const previewIds = await callPreview();
    const notified = await callSubmit(db);

    expect([...previewIds].sort((a, b) => a - b)).toEqual([10, 12]);
    expect([...inserted].sort((a, b) => a - b)).toEqual([10, 12]);
    expect([...inserted].sort((a, b) => a - b)).toEqual(
      [...previewIds].sort((a, b) => a - b),
    );
    expect(inserted).not.toContain(11);
    expect(notified).toBe(2);
  });
});
