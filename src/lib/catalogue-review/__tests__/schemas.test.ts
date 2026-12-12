/**
 * EBATT-711 Sprint 4 (spec Sprint 4 test cases 1–4; plan §46 Phase 6): the reviewer action's
 * request schema on its own. EBATT-715 Sprint 3 adds the attested-set rules (spec test 8).
 *
 * The valid body is built from `REVIEW_DESCRIPTORS.power_components.columns`, so the helper cannot
 * drift from the descriptor a real request must match — a column added there appears here.
 */
import { describe, expect, it } from "vitest";
import { REVIEW_DESCRIPTORS } from "../descriptors";
import { reviewRequestSchema } from "../schemas";
import type { AttestedValue } from "../types";

const COLUMNS = REVIEW_DESCRIPTORS.power_components.columns;

const EVIDENCE = {
  title: "Datasheet",
  documentDate: "2026-10-01",
  sourceUrl: "https://example.test/datasheet.pdf",
};

/** Every descriptor column at a plausible value: 1 for a number column, "x" for a text one. */
function attested(overrides: Record<string, AttestedValue> = {}): Record<string, AttestedValue> {
  const values: Record<string, AttestedValue> = {};
  for (const column of COLUMNS) values[column.column] = column.kind === "number" ? 1 : "x";
  return { ...values, ...overrides };
}

function validBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    table: "power_components",
    status: "verified",
    rows: [{ id: "pc-a", attested: attested() }],
    evidence: EVIDENCE,
    ...overrides,
  };
}

/** The issues of a body that must be refused, as `path` / `message` pairs. */
function issuesOf(body: unknown): { path: string; message: string }[] {
  const result = reviewRequestSchema.safeParse(body);
  if (result.success) throw new Error("expected the body to be refused, but it parsed");
  return result.error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));
}

function expectAccepted(body: unknown): void {
  const result = reviewRequestSchema.safeParse(body);
  if (!result.success) {
    throw new Error(`expected the body to pass, got ${JSON.stringify(result.error.issues)}`);
  }
  expect(result.success).toBe(true);
}

describe("reviewRequestSchema — verified evidence", () => {
  it("accepts title, document date and an https source URL", () => {
    expectAccepted(validBody());
  });

  it("accepts a document id alone", () => {
    expectAccepted(validBody({ evidence: { documentId: "doc-1" } }));
  });

  it("refuses verified with no document date", () => {
    const issues = issuesOf(validBody({ evidence: { title: "Datasheet", sourceUrl: EVIDENCE.sourceUrl } }));
    expect(issues.map((issue) => issue.path)).toContain("evidence");
  });

  it("refuses an http source URL", () => {
    const issues = issuesOf(
      validBody({ evidence: { ...EVIDENCE, sourceUrl: "http://example.test/datasheet.pdf" } }),
    );
    expect(issues.map((issue) => issue.path)).toContain("evidence.sourceUrl");
    expect(issues.some((issue) => issue.message === "sourceUrl must be https")).toBe(true);
  });

  it("refuses a date that is not a calendar date", () => {
    for (const documentDate of ["2026-02-30", "2026-13-01"]) {
      const issues = issuesOf(validBody({ evidence: { ...EVIDENCE, documentDate } }));
      expect(issues.map((issue) => issue.path)).toContain("evidence.documentDate");
    }
  });
});

describe("reviewRequestSchema — status rules", () => {
  it("refuses flagged without a note", () => {
    const issues = issuesOf(validBody({ status: "flagged", evidence: undefined }));
    expect(issues.map((issue) => issue.path)).toContain("note");
  });

  it("refuses unreviewed without a note", () => {
    const issues = issuesOf(validBody({ status: "unreviewed", evidence: undefined }));
    expect(issues.map((issue) => issue.path)).toContain("note");
  });

  it("accepts flagged with a note", () => {
    expectAccepted(validBody({ status: "flagged", evidence: undefined, note: "datasheet disagrees" }));
  });
});

describe("reviewRequestSchema — attested values", () => {
  it("refuses a missing descriptor column and names it", () => {
    const values = attested();
    delete values.height_mm;
    const issues = issuesOf(validBody({ rows: [{ id: "pc-a", attested: values }] }));
    expect(issues.map((issue) => issue.path)).toContain("rows.0.attested.height_mm");
  });

  it("refuses an extra key and names it", () => {
    const issues = issuesOf(
      validBody({ rows: [{ id: "pc-a", attested: attested({ bogus: 1 }) }] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.attested.bogus");
    expect(issues.some((issue) => issue.message.includes("bogus"))).toBe(true);
  });

  it("refuses a string for a number column", () => {
    const issues = issuesOf(
      validBody({ rows: [{ id: "pc-a", attested: attested({ power_w: "5" }) }] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.attested.power_w");
  });

  it("refuses a number for a text column", () => {
    const issues = issuesOf(
      validBody({ rows: [{ id: "pc-a", attested: attested({ model_number: 5 }) }] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.attested.model_number");
  });

  it("accepts null for both kinds", () => {
    expectAccepted(
      validBody({ rows: [{ id: "pc-a", attested: attested({ power_w: null, model_number: null }) }] }),
    );
  });
});

describe("reviewRequestSchema — request shape", () => {
  it("refuses 26 rows and accepts 25", () => {
    const rows = (count: number): unknown[] =>
      Array.from({ length: count }, (_, index) => ({ id: `pc-${index}`, attested: attested() }));
    expect(issuesOf(validBody({ rows: rows(26) })).map((issue) => issue.path)).toContain("rows");
    expectAccepted(validBody({ rows: rows(25) }));
  });

  it("refuses an empty row list", () => {
    expect(issuesOf(validBody({ rows: [] })).map((issue) => issue.path)).toContain("rows");
  });

  it("refuses duplicate row ids", () => {
    const issues = issuesOf(
      validBody({
        rows: [
          { id: "pc-a", attested: attested() },
          { id: "pc-a", attested: attested() },
        ],
      }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.1.id");
  });

  it("keeps the rule issue's path and message for a repeated row id", () => {
    const issues = issuesOf(
      validBody({
        rows: [
          { id: "pc-a", attested: attested() },
          { id: "pc-a", attested: attested() },
        ],
      }),
    );
    expect(issues).toContainEqual({
      path: "rows.1.id",
      message: "row id pc-a is repeated; rows must be unique",
    });
  });

  it("refuses an unknown table", () => {
    expect(issuesOf(validBody({ table: "discharge_rates" })).map((issue) => issue.path)).toContain("table");
  });

  it("refuses an unknown top-level key", () => {
    expect(issuesOf(validBody({ bogus: 1 })).some((issue) => issue.message.includes("bogus"))).toBe(
      true,
    );
  });
});

describe("reviewRequestSchema — attested sets (EBATT-715)", () => {
  const BATTERY_COLUMNS = REVIEW_DESCRIPTORS.batteries.columns;

  function batteryAttested(overrides: Record<string, AttestedValue> = {}): Record<string, AttestedValue> {
    const values: Record<string, AttestedValue> = {};
    for (const column of BATTERY_COLUMNS) values[column.column] = column.kind === "number" ? 1 : "x";
    return { ...values, ...overrides };
  }

  const DISCHARGE = [
    [1.75, 60, 30.5],
    [1.8, 60, 27],
    [1.75, 180, 10],
  ];

  function batteryBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      table: "batteries",
      status: "verified",
      rows: [{ id: "7150101", attested: batteryAttested(), sets: { discharge_rates: DISCHARGE } }],
      evidence: EVIDENCE,
      ...overrides,
    };
  }

  function batteryRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return { id: "7150101", attested: batteryAttested(), sets: { discharge_rates: DISCHARGE }, ...overrides };
  }

  it("accepts a battery body with its discharge table", () => {
    expectAccepted(batteryBody());
  });

  it("refuses a battery body without its discharge set, naming the set", () => {
    const row = batteryRow();
    delete row.sets;
    const issues = issuesOf(batteryBody({ rows: [row] }));
    expect(issues.map((issue) => issue.path)).toContain("rows.0.sets.discharge_rates");
    expect(issues.some((issue) => issue.message === "missing attested set discharge_rates")).toBe(true);
  });

  it("refuses an unknown set key", () => {
    const issues = issuesOf(
      batteryBody({ rows: [batteryRow({ sets: { discharge_rates: DISCHARGE, bogus: [[1]] } })] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.sets.bogus");
  });

  it("refuses sets on a table that attests none", () => {
    const issues = issuesOf(
      validBody({ rows: [{ id: "pc-a", attested: attested(), sets: { discharge_rates: DISCHARGE } }] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.sets");
    expect(issues.some((issue) => issue.message === "power_components has no attested sets")).toBe(true);
  });

  it("refuses a tuple of two numbers", () => {
    const issues = issuesOf(
      batteryBody({ rows: [batteryRow({ sets: { discharge_rates: [[1.75, 60], ...DISCHARGE] } })] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.sets.discharge_rates.0");
  });

  it("refuses a repeated end voltage and duration pair", () => {
    const issues = issuesOf(
      batteryBody({
        rows: [batteryRow({ sets: { discharge_rates: [...DISCHARGE, [1.75, 60, 12.5]] } })],
      }),
    );
    const repeated = issues.filter((issue) => issue.message === "repeated end voltage and duration");
    expect(repeated.map((issue) => issue.path)).toEqual(["rows.0.sets.discharge_rates.3"]);
  });

  it("refuses a non-finite number in a tuple", () => {
    const issues = issuesOf(
      batteryBody({ rows: [batteryRow({ sets: { discharge_rates: [[1.75, 60, Number.POSITIVE_INFINITY]] } })] }),
    );
    expect(issues.map((issue) => issue.path)).toContain("rows.0.sets.discharge_rates.0.2");
  });

  it("refuses 501 tuples", () => {
    const tuples = Array.from({ length: 501 }, (_, index) => [1.5 + index / 1000, 60, 10]);
    const issues = issuesOf(batteryBody({ rows: [batteryRow({ sets: { discharge_rates: tuples } })] }));
    expect(issues.map((issue) => issue.path)).toContain("rows.0.sets.discharge_rates");
  });

  it("refuses a row id with a leading zero", () => {
    const issues = issuesOf(batteryBody({ rows: [batteryRow({ id: "05" })] }));
    expect(issues.map((issue) => issue.path)).toContain("rows.0.id");
    expect(
      issues.some((issue) => issue.message === "batteries row ids are positive integers without leading zeros"),
    ).toBe(true);
  });

  it("refuses a non-numeric battery row id", () => {
    const issues = issuesOf(batteryBody({ rows: [batteryRow({ id: "bat-a" })] }));
    expect(issues.map((issue) => issue.path)).toContain("rows.0.id");
  });
});
