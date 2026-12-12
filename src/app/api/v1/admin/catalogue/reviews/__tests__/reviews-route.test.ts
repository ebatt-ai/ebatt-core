/**
 * EBATT-711 Sprint 4 (spec Sprint 4 test cases 5–7; plan §46 Phase 7): POST
 * /api/v1/admin/catalogue/reviews. Sprint 5 adds the GET history cases (spec §4.6, plan §60
 * Phase 6), which run the shipped `getReviewHistory` against the harness.
 *
 * `authenticateRequest` is mocked flat. `applyCatalogueReview` is mocked *around* the shipped
 * implementation: the outcome-mapping cases stub one return value, while cases 11–12 let the real
 * write path, migration 0102 and the harness adapter run under the route (plan D7; the sprint's
 * dispatch-safe acceptance, plan §51). Real-SQLite assertions read rows, never `meta.changes`
 * (EBATT-676).
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { AttestedValue } from "@/lib/catalogue-review/types";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));
vi.mock("@/lib/catalogue-review/review-write", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/catalogue-review/review-write")>()),
  applyCatalogueReview: vi.fn(),
}));

import { GET, POST } from "@/app/api/v1/admin/catalogue/reviews/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { attestedColumnNames, REVIEW_DESCRIPTORS } from "@/lib/catalogue-review/descriptors";
import { applyCatalogueReview } from "@/lib/catalogue-review/review-write";
import { createReviewDb, ids, rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";

const mockAuth = vi.mocked(authenticateRequest);
const mockApply = vi.mocked(applyCatalogueReview);

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;

const COLUMNS = REVIEW_DESCRIPTORS.power_components.columns;

let actualApply: typeof applyCatalogueReview;
let sqlite: ReturnType<typeof createReviewDb> | null = null;

beforeAll(async () => {
  const actual = await vi.importActual<typeof import("@/lib/catalogue-review/review-write")>(
    "@/lib/catalogue-review/review-write",
  );
  actualApply = actual.applyCatalogueReview;
});

/** A stubbed D1 binding; the stub cases never let a statement reach it. */
function stubDb(): Record<string, unknown> {
  return { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
}

/** A fresh harness database with migration 0102 applied, installed as the request's DB binding. */
function realDb(): ReturnType<typeof createReviewDb> {
  sqlite = createReviewDb();
  cfGlobal[CF_CONTEXT] = { env: { DB: sqlite.d1 } };
  return sqlite;
}

/** Every descriptor column at a plausible value; only used where the write is stubbed. */
function attestedValues(): Record<string, AttestedValue> {
  const values: Record<string, AttestedValue> = {};
  for (const column of COLUMNS) values[column.column] = column.kind === "number" ? 1 : "x";
  return values;
}

/** The attested values a caller was shown: the seeded row's own columns, as SQLite returns them. */
function attestedOf(id: string): Record<string, AttestedValue> {
  const row = rowsOf(sqlite!.db, "SELECT * FROM power_components WHERE id = ?", id)[0];
  return Object.fromEntries(
    attestedColumnNames("power_components").map((column) => [
      column,
      (row[column] ?? null) as AttestedValue,
    ]),
  );
}

function readyBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    table: "power_components",
    status: "verified",
    rows: [{ id: ids.pcA, attested: attestedValues() }],
    evidence: {
      title: "RA-711 datasheet",
      documentDate: "2026-10-01",
      sourceUrl: "https://example.test/ra-711.pdf",
    },
    note: "route test",
    ...overrides,
  };
}

/** EBATT-715 Sprint 3 (spec test 9): the battery fixture the route cases post. */
const BATTERY_ID = "7150101";
const DISCHARGE = [
  [1.75, 60, 30.5],
  [1.8, 60, 27],
  [1.75, 180, 10],
];

/** Every batteries descriptor column at a plausible value; only used where the write is stubbed. */
function batteryAttestedValues(): Record<string, AttestedValue> {
  const values: Record<string, AttestedValue> = {};
  for (const column of REVIEW_DESCRIPTORS.batteries.columns) {
    values[column.column] = column.kind === "number" ? 1 : "x";
  }
  return values;
}

/** A valid battery body: 15 attested values and the discharge table as a set. */
function batteryBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    table: "batteries",
    status: "verified",
    rows: [{ id: BATTERY_ID, attested: batteryAttestedValues(), sets: { discharge_rates: DISCHARGE } }],
    evidence: {
      title: "EB715 datasheet",
      documentDate: "2026-10-01",
      sourceUrl: "https://example.test/eb715.pdf",
    },
    note: "battery route test",
    ...overrides,
  };
}

/** The battery fixture on the harness: manufacturer 1 'Eltek' is seeded, the battery is not. */
function insertBatteryFixture(): void {
  sqlite!.db.exec(
    "INSERT INTO batteries (id, manufacturer_id, model_name, chemistry, nominal_voltage, cell_count, " +
      "nominal_capacity_ah, length_mm, width_mm, height_mm) " +
      "VALUES (7150101, 1, 'BR-7150101', 'VRLA', 12, 6, 150, 400, 200, 250);" +
      "INSERT INTO discharge_rates (battery_id, end_voltage_vpc, duration_minutes, amps) VALUES " +
      "(7150101, 1.75, 60, 30.5), (7150101, 1.8, 60, 27), (7150101, 1.75, 180, 10);",
  );
}

/** The battery's own attested columns, as SQLite returns them. */
function batteryAttestedOf(id: string): Record<string, AttestedValue> {
  const row = rowsOf(sqlite!.db, "SELECT * FROM batteries WHERE id = ?", id)[0];
  return Object.fromEntries(
    attestedColumnNames("batteries").map((column) => [column, (row[column] ?? null) as AttestedValue]),
  );
}

/** The battery's stored discharge table as tuples, sorted by its key columns. */
function batteryDischargeOf(id: string): number[][] {
  return rowsOf(
    sqlite!.db,
    "SELECT end_voltage_vpc, duration_minutes, amps FROM discharge_rates WHERE battery_id = ? " +
      "ORDER BY end_voltage_vpc, duration_minutes",
    id,
  ).map((row) => [Number(row.end_voltage_vpc), Number(row.duration_minutes), Number(row.amps)]);
}

type AuthOptions = {
  role?: "user" | "admin";
  authMethod?: "session" | "api_key";
  operator?: "yes" | "no" | "absent";
};

function authResult(options: AuthOptions = {}): AuthResult {
  const { role = "admin", authMethod = "session", operator = "yes" } = options;
  return {
    success: true,
    context: {
      authMethod,
      userId: ids.op,
      email: "op@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      ...(operator === "yes"
        ? { actor: { isOperatorStaff: true } }
        : operator === "no"
          ? { actor: { isOperatorStaff: false } }
          : {}),
    },
    tenant: { id: "ebatt" },
  } as unknown as AuthResult;
}

function post(body: unknown): Promise<Response> {
  return POST(
    new NextRequest("http://localhost/api/v1/admin/catalogue/reviews", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

/** The GET history request; the query string is passed verbatim. */
function get(query: string): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/v1/admin/catalogue/reviews${query}`));
}

beforeEach(() => {
  cfGlobal[CF_CONTEXT] = { env: { DB: stubDb() } };
  mockAuth.mockResolvedValue(authResult());
  mockApply.mockImplementation(actualApply);
});

afterEach(() => {
  sqlite?.db.close();
  sqlite = null;
  vi.resetAllMocks();
  delete cfGlobal[CF_CONTEXT];
});

describe("POST /api/v1/admin/catalogue/reviews — refusals", () => {
  it("returns 503 when the D1 binding is absent", async () => {
    delete cfGlobal[CF_CONTEXT];
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(503);
    expect(json.error.type).toBe("internal_error");
  });

  it("returns 401 when authentication fails, passing its status through", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    } as AuthResult);
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(401);
    expect(json.error.type).toBe("authentication_error");
  });

  it("returns 403 for a signed-in user who is not an admin", async () => {
    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.error.type).toBe("authorization_error");
  });

  it("returns 403 with OPERATOR_ONLY_ERROR for an admin outside the operator org", async () => {
    for (const operator of ["absent", "no"] as const) {
      mockAuth.mockResolvedValue(authResult({ operator }));
      const response = await post(readyBody());
      const json = await response.json();
      expect(response.status).toBe(403);
      expect(json.error.message).toBe(OPERATOR_ONLY_ERROR);
    }
  });

  it("returns 403 with the session-only message for an operator admin on the API-key path", async () => {
    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.error.message).toContain("signed-in operator session");
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("returns 400 for a body that is not JSON", async () => {
    const response = await post("{not json");
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error.type).toBe("validation_error");
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("returns 400 with issues when the schema refuses the body", async () => {
    const response = await post(
      readyBody({ evidence: { title: "Datasheet", sourceUrl: "https://example.test/d.pdf" } }),
    );
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error.type).toBe("validation_error");
    expect(Array.isArray(json.error.details.issues)).toBe(true);
    expect(json.error.details.issues.length).toBeGreaterThan(0);
    expect(mockApply).not.toHaveBeenCalled();
  });

  it("returns 400 when the evidence document does not exist, and never calls the write", async () => {
    const first = vi.fn(async () => null);
    cfGlobal[CF_CONTEXT] = {
      env: { DB: { ...stubDb(), prepare: vi.fn(() => ({ bind: vi.fn(() => ({ first })) })) } },
    };
    const response = await post(readyBody({ evidence: { documentId: "doc-missing" } }));
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error.message).toBe("Evidence document not found");
    expect(first).toHaveBeenCalledTimes(1);
    expect(mockApply).not.toHaveBeenCalled();
  });
});

describe("POST /api/v1/admin/catalogue/reviews — outcome mapping", () => {
  it("maps reviewed to 200 with the new review ids", async () => {
    mockApply.mockResolvedValueOnce({
      kind: "reviewed",
      reviewed: [{ id: ids.pcA, reviewId: 7 }],
    });
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.result.table).toBe("power_components");
    expect(json.result.status).toBe("verified");
    expect(json.result.reviewed[0].reviewId).toBe(7);
  });

  it("maps stale to 409 and says nothing was written", async () => {
    mockApply.mockResolvedValueOnce({ kind: "stale" });
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(409);
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toContain("nothing was written");
  });

  it("maps forbidden to 403 with OPERATOR_ONLY_ERROR", async () => {
    mockApply.mockResolvedValueOnce({ kind: "forbidden" });
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.error.message).toBe(OPERATOR_ONLY_ERROR);
  });

  it("maps evidence_missing to 400", async () => {
    mockApply.mockResolvedValueOnce({ kind: "evidence_missing" });
    const response = await post(readyBody());
    const json = await response.json();
    expect(response.status).toBe(400);
    expect(json.error.type).toBe("validation_error");
    expect(json.error.message).toContain("stored document lacks one");
  });

  it("passes a battery's rows[0].sets through to the write and maps reviewed to 200", async () => {
    mockApply.mockResolvedValueOnce({
      kind: "reviewed",
      reviewed: [{ id: BATTERY_ID, reviewId: 9 }],
    });
    const response = await post(batteryBody());
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.result.table).toBe("batteries");
    expect(json.result.reviewed[0].reviewId).toBe(9);

    expect(mockApply).toHaveBeenCalledTimes(1);
    const input = mockApply.mock.calls[0][1];
    expect(input.table).toBe("batteries");
    expect(input.rows[0].id).toBe(BATTERY_ID);
    expect(input.rows[0].sets).toEqual({ discharge_rates: DISCHARGE });
  });

  it("maps a stale battery review to 409 and says nothing was written", async () => {
    mockApply.mockResolvedValueOnce({ kind: "stale" });
    const response = await post(batteryBody());
    const json = await response.json();
    expect(response.status).toBe(409);
    expect(json.error.message).toContain("nothing was written");
  });

  it("logs a structured line and returns 500 on an unexpected error", async () => {
    mockApply.mockRejectedValueOnce(new Error("database fell over"));
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await post(readyBody());
      const json = await response.json();
      expect(response.status).toBe(500);
      expect(json.error.type).toBe("internal_error");
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as {
        event: string;
        error: string;
      };
      expect(logged.event).toBe("catalogue_review_error");
      expect(logged.error).toBe("database fell over");
    } finally {
      errorSpy.mockRestore();
    }
  });
});

describe("POST /api/v1/admin/catalogue/reviews — the real write path", () => {
  it("verifies the row and its product on real SQLite with only auth mocked", async () => {
    const { db } = realDb();
    const response = await post(
      readyBody({ rows: [{ id: ids.pcA, attested: attestedOf(ids.pcA) }] }),
    );
    const json = await response.json();
    expect(response.status).toBe(200);
    const reviewId = json.result.reviewed[0].reviewId as number;
    expect(typeof reviewId).toBe("number");

    const row = rowsOf(db, "SELECT * FROM power_components WHERE id = ?", ids.pcA)[0];
    expect(row.review_status).toBe("verified");
    expect(Number(row.last_review_id)).toBe(reviewId);

    const product = rowsOf(db, "SELECT * FROM products WHERE id = 'prd_pc_pc-a'")[0];
    expect(product.review_status).toBe("verified");
  });

  it("accepts an existing evidence document and stores its values", async () => {
    const { db } = realDb();
    db.exec(
      "INSERT INTO product_documents (id, product_id, document_type, title, issued_date, source_url, visibility) " +
        "VALUES ('doc-1', NULL, 'datasheet', 'Stored datasheet', '2026-09-01', 'https://example.test/stored.pdf', 'public')",
    );
    const response = await post(
      readyBody({
        rows: [{ id: ids.pcB, attested: attestedOf(ids.pcB) }],
        evidence: { documentId: "doc-1" },
      }),
    );
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(typeof json.result.reviewed[0].reviewId).toBe("number");

    const record = rowsOf(db, "SELECT * FROM catalogue_reviews WHERE spec_id = ?", ids.pcB)[0];
    expect(record.evidence_title).toBe("Stored datasheet");
    expect(record.evidence_document_date).toBe("2026-09-01");
    expect(record.evidence_source_url).toBe("https://example.test/stored.pdf");
    expect(record.evidence_document_id).toBe("doc-1");
  });

  it("verifies a battery and its product on real SQLite with only auth mocked", async () => {
    const { db } = realDb();
    insertBatteryFixture();
    const response = await post(
      batteryBody({
        rows: [
          {
            id: BATTERY_ID,
            attested: batteryAttestedOf(BATTERY_ID),
            sets: { discharge_rates: batteryDischargeOf(BATTERY_ID) },
          },
        ],
      }),
    );
    const json = await response.json();
    expect(response.status).toBe(200);
    const reviewId = json.result.reviewed[0].reviewId as number;
    expect(typeof reviewId).toBe("number");

    const battery = rowsOf(db, "SELECT * FROM batteries WHERE id = 7150101")[0];
    expect(battery.review_status).toBe("verified");
    expect(Number(battery.last_review_id)).toBe(reviewId);

    const product = rowsOf(db, "SELECT * FROM products WHERE id = 'prd_bat_7150101'")[0];
    expect(product.review_status).toBe("verified");
  });

  it("answers 409 for a battery whose discharge table changed, writing nothing", async () => {
    const { db } = realDb();
    insertBatteryFixture();
    const changed = batteryDischargeOf(BATTERY_ID);
    changed[2] = [changed[2][0], changed[2][1], 10.5];
    const response = await post(
      batteryBody({
        rows: [
          { id: BATTERY_ID, attested: batteryAttestedOf(BATTERY_ID), sets: { discharge_rates: changed } },
        ],
      }),
    );
    const json = await response.json();
    expect(response.status).toBe(409);
    expect(json.error.message).toContain("nothing was written");

    const battery = rowsOf(db, "SELECT * FROM batteries WHERE id = 7150101")[0];
    expect(battery.review_status).toBe("unreviewed");
    expect(rowsOf(db, "SELECT * FROM products WHERE id = 'prd_bat_7150101'")).toEqual([]);
  });
});

describe("GET /api/v1/admin/catalogue/reviews — history", () => {
  it("returns 503 when the D1 binding is absent", async () => {
    delete cfGlobal[CF_CONTEXT];
    const response = await get("?table=power_components&id=pc-a");
    const json = await response.json();
    expect(response.status).toBe(503);
    expect(json.error.type).toBe("internal_error");
  });

  it("returns 401 when authentication fails", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    } as AuthResult);
    const response = await get("?table=power_components&id=pc-a");
    expect(response.status).toBe(401);
  });

  it("returns 403 for a signed-in user who is not an admin", async () => {
    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    const response = await get("?table=power_components&id=pc-a");
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.error.type).toBe("authorization_error");
  });

  it("returns 403 with OPERATOR_ONLY_ERROR for an admin outside the operator org", async () => {
    mockAuth.mockResolvedValue(authResult({ operator: "no" }));
    const response = await get("?table=power_components&id=pc-a");
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.error.message).toBe(OPERATOR_ONLY_ERROR);
  });

  it("returns 403 with the session-only message on the API-key path", async () => {
    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const response = await get("?table=power_components&id=pc-a");
    const json = await response.json();
    expect(response.status).toBe(403);
    expect(json.error.message).toContain("signed-in operator session");
  });

  it("returns 400 for an unknown table or an empty id", async () => {
    for (const query of ["?table=organisation&id=x", "?table=power_components&id="]) {
      const response = await get(query);
      const json = await response.json();
      expect(response.status).toBe(400);
      expect(json.error.type).toBe("validation_error");
      expect(json.error.message).toBe("table and id are required");
    }
  });

  it("returns the history shape for a valid query on real SQLite", async () => {
    realDb();
    const response = await get("?table=power_components&id=pc-a");
    const json = await response.json();
    expect(response.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.result.table).toBe("power_components");
    expect(json.result.id).toBe(ids.pcA);
    expect(json.result.current.name).toBe("Component A");
    expect(json.result.current.reviewStatus).toBe("unreviewed");
    expect(json.result.current.lastReviewId).toBeNull();
    expect(Object.keys(json.result.current.attested)).toEqual([
      ...attestedColumnNames("power_components"),
    ]);
    expect(json.result.records).toEqual([]);
  });
});
