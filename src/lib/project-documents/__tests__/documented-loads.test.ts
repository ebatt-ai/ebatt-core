/**
 * EBATT-962 Sprint 5 (§4.8): the document-stated load read and the gap against the saved profile.
 * A fake D1 records the SQL and bound params; no network.
 */
import { describe, it, expect, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  calculateIeee485Guard,
  documentedLoadGaps,
  documentedLoadReview,
  loadDocumentedDutyCycle,
  missingLoadsRefusal,
  type DocumentedDutyCycle,
} from "@/lib/project-documents/documented-loads";

const T1_PARAMS = JSON.stringify({
  systemVoltage: 108,
  totalContinuousLoad: 23.15,
  loadScheduleSummary: "0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A",
  loadSummary: "CB tripping, momentary, 50A, 1min, 0",
});

const T1_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
];
const MISSING_STEPS = [
  { durationMinutes: 1, loadKw: 2.5002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
];

const T1_PERIODS: DocumentedDutyCycle["periods"] = [
  { label: "0-1min", startMinute: 0, endMinute: 1, amps: 73.15, loadKw: 7.9002 },
  { label: "1-479min", startMinute: 1, endMinute: 479, amps: 23.15, loadKw: 2.5002 },
  { label: "479-480min", startMinute: 479, endMinute: 480, amps: 123.15, loadKw: 13.3002 },
];
const T1_PERIOD_DOC: DocumentedDutyCycle = {
  voltageV: 108, continuousLoadKw: 2.5002, periods: T1_PERIODS, momentary: [],
};
const T1_FULL_DOC: DocumentedDutyCycle = {
  ...T1_PERIOD_DOC,
  momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
};

describe("documentedLoadGaps (EBATT-962 §4.8)", () => {
  it("should report no gap for the complete T1 profile", () => {
    expect(documentedLoadGaps(T1_STEPS, T1_FULL_DOC)).toEqual([]);
  });

  it("should report the 0-1 min window when the saved step carries the continuous load", () => {
    const gaps = documentedLoadGaps(MISSING_STEPS, T1_PERIOD_DOC);
    expect(gaps).toHaveLength(1);
    expect(gaps[0]).toMatchObject({ label: "0-1min", startMinute: 0, endMinute: 1 });
    expect(gaps[0].expectedAmps).toBeCloseTo(73.15, 5);
    expect(gaps[0].savedAmps).toBeCloseTo(23.15, 5);
  });

  it("should compare a periodic document only by its continuous and momentary values", () => {
    const summaryDoc: DocumentedDutyCycle = {
      voltageV: 108,
      continuousLoadKw: 2.5002,
      periods: [],
      momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
    };
    expect(documentedLoadGaps(T1_STEPS, summaryDoc)).toEqual([]);
    const gaps = documentedLoadGaps(MISSING_STEPS, summaryDoc);
    expect(gaps).toHaveLength(1);
    expect(gaps[0].label).toBe("CB tripping");
    expect(gaps[0].expectedAmps).toBeCloseTo(73.15, 5);
    expect(gaps[0].savedAmps).toBeCloseTo(23.15, 5);
  });

  it("should return no gap without a voltage, without steps or without a documented cycle", () => {
    expect(documentedLoadGaps(undefined, T1_FULL_DOC)).toEqual([]);
    expect(documentedLoadGaps([], T1_FULL_DOC)).toEqual([]);
    expect(documentedLoadGaps(T1_STEPS, null)).toEqual([]);
    expect(documentedLoadGaps(T1_STEPS, { ...T1_FULL_DOC, voltageV: null })).toEqual([]);
  });

  it("should treat a saved step whose label names the momentary load as present", () => {
    const doc: DocumentedDutyCycle = {
      voltageV: 108, continuousLoadKw: 2.5002, periods: [],
      momentary: [{ label: "breaker trip", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
    };
    const steps = [{ durationMinutes: 1, loadKw: 0.1, label: "breaker trip at 0 min" }];
    expect(documentedLoadGaps(steps, doc)).toEqual([]);
  });

  it("should treat a saved step whose label names the momentary load in another case as present", () => {
    const doc: DocumentedDutyCycle = {
      voltageV: 108, continuousLoadKw: 2.5002, periods: [],
      momentary: [{ label: "CB tripping", loadKw: 5.4, startMinute: 0, durationMinutes: 1 }],
    };
    const steps = [{ durationMinutes: 1, loadKw: 0.1, label: "cb tripping at 0 min" }];
    expect(documentedLoadGaps(steps, doc)).toEqual([]);
  });

  it("should not invent a minute for a momentary entry that states none", () => {
    const doc: DocumentedDutyCycle = {
      voltageV: 108, continuousLoadKw: 2.5002, periods: [],
      momentary: [{ label: "CB tripping", loadKw: 5.4, durationMinutes: 1 }],
    };
    expect(documentedLoadGaps(MISSING_STEPS, doc)).toEqual([]);
  });

  it("should refuse with the expected label and the missing amps", () => {
    const refusal = missingLoadsRefusal(documentedLoadGaps(MISSING_STEPS, T1_FULL_DOC)) as {
      needsInput: boolean; missing: string[]; error: string; detail: string;
    };
    expect(refusal.needsInput).toBe(true);
    expect(refusal.missing).toEqual(["documentedLoad"]);
    expect(refusal.error).toContain('"CB tripping"');
    expect(refusal.error).toContain("50.0 A missing");
    expect(refusal.error).toContain("Ask the user to add it");
    expect(refusal.detail).toContain('"CB tripping"');
    expect(refusal.detail).toContain("50.0 A missing");
    expect(refusal.detail).not.toContain("Ask the user");
    expect(missingLoadsRefusal([])).toBeNull();
  });
});

const WHATIF_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 359, loadKw: 2.5002, label: "1-360min" },
];
const WHATIF_DOC: DocumentedDutyCycle = {
  voltageV: 108, continuousLoadKw: 2.5002, periods: [],
  momentary: [{ label: "Breaker close", loadKw: 10.8, startMinute: 479, durationMinutes: 1 }],
};
const TRUNCATED_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
];

describe("documentedLoadReview (EBATT-980 OD-2)", () => {
  it("should exclude the documented close beyond a 360-minute what-if and name the discharge", () => {
    const review = documentedLoadReview(WHATIF_STEPS, WHATIF_DOC, 360);
    expect(review.gaps).toEqual([]);
    expect(review.excluded).toHaveLength(1);
    expect(review.excluded[0]).toMatchObject({ label: "Breaker close", startMinute: 479, endMinute: 480 });
    expect(review.excluded[0].reason).toContain("360");
    expect(review.excluded[0].reason).toContain("excluded");
  });

  it("should keep the in-span periods and exclude the 479-480 period on a 360-minute profile", () => {
    const review = documentedLoadReview(WHATIF_STEPS, T1_PERIOD_DOC, 360);
    expect(review.gaps).toEqual([]);
    expect(review.excluded.map((e) => e.label)).toEqual(["479-480min"]);
  });

  it("should exclude a load at exactly the profile end and review one at 359 as in span", () => {
    const doc: DocumentedDutyCycle = {
      voltageV: 108, continuousLoadKw: 2.5002, periods: [],
      momentary: [
        { label: "at end", loadKw: 1, startMinute: 360, durationMinutes: 1 },
        { label: "before end", loadKw: 1, startMinute: 359, durationMinutes: 1 },
      ],
    };
    const review = documentedLoadReview(WHATIF_STEPS, doc, 360);
    expect(review.excluded.map((e) => e.label)).toEqual(["at end"]);
    expect(review.gaps.map((g) => g.label)).toContain("before end");
  });

  it("should keep an in-span under-carried momentary load as a gap (EBATT-962 safety)", () => {
    const review = documentedLoadReview(MISSING_STEPS, T1_FULL_DOC, 480);
    expect(review.excluded).toEqual([]);
    const trip = review.gaps.find((g) => g.label === "CB tripping");
    expect(trip).toMatchObject({ label: "CB tripping", startMinute: 0 });
    expect(trip?.expectedAmps).toBeCloseTo(73.15, 5);
    expect(trip?.savedAmps).toBeCloseTo(23.15, 5);
    expect(documentedLoadGaps(MISSING_STEPS, T1_FULL_DOC)).toEqual(review.gaps);
  });

  it("should refuse a truncated 479-minute profile sized at 480 minutes (amendment 1)", () => {
    const review = documentedLoadReview(TRUNCATED_STEPS, WHATIF_DOC, 480);
    expect(review.excluded).toEqual([]);
    expect(review.gaps).toHaveLength(1);
    expect(review.gaps[0]).toMatchObject({ label: "Breaker close", startMinute: 479, savedAmps: 0 });
    const sameWithoutBackup = documentedLoadReview(TRUNCATED_STEPS, WHATIF_DOC);
    expect(sameWithoutBackup.excluded).toEqual([]);
    expect(sameWithoutBackup.gaps).toHaveLength(1);
  });

  it("should review a load at 359 as a gap on a 359-minute profile sized at 360", () => {
    const steps = [
      { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
      { durationMinutes: 358, loadKw: 2.5002, label: "1-359min" },
    ];
    const doc: DocumentedDutyCycle = {
      voltageV: 108, continuousLoadKw: 2.5002, periods: [],
      momentary: [{ label: "at 359", loadKw: 10.8, startMinute: 359, durationMinutes: 1 }],
    };
    const review = documentedLoadReview(steps, doc, 360);
    expect(review.excluded).toEqual([]);
    expect(review.gaps).toHaveLength(1);
    expect(review.gaps[0]).toMatchObject({ label: "at 359", startMinute: 359, savedAmps: 0 });
  });
});

describe("calculateIeee485Guard (EBATT-980)", () => {
  it("should return a refusal for an in-span gap and no notes", () => {
    const verdict = calculateIeee485Guard({ loadProfileSteps: MISSING_STEPS, autonomyMinutes: 480 }, T1_FULL_DOC);
    expect(verdict?.refusal).toMatchObject({ needsInput: true, missing: ["documentedLoad"] });
    expect(verdict?.notes).toBeUndefined();
  });

  it("should return exclusion notes for a 360-minute what-if", () => {
    const verdict = calculateIeee485Guard({ loadProfileSteps: WHATIF_STEPS, autonomyMinutes: 360 }, WHATIF_DOC);
    expect(verdict?.refusal).toBeUndefined();
    const excluded = verdict?.notes?.documentedLoadExclusions as Array<Record<string, unknown>>;
    expect(excluded).toHaveLength(1);
    expect(excluded[0]).toMatchObject({ label: "Breaker close", startMinute: 479, endMinute: 480 });
    expect(String(verdict?.notes?.projectBasisNote)).toContain("Left out of this sizing");
  });

  it("should return null with no document, no steps or no voltage", () => {
    expect(calculateIeee485Guard({ loadProfileSteps: T1_STEPS, autonomyMinutes: 480 }, null)).toBeNull();
    expect(calculateIeee485Guard({ autonomyMinutes: 480 }, T1_FULL_DOC)).toBeNull();
    expect(calculateIeee485Guard(
      { loadProfileSteps: T1_STEPS, autonomyMinutes: 480 },
      { ...T1_FULL_DOC, voltageV: null },
    )).toBeNull();
  });
});

interface Capture { sql: string; params: unknown[] }
function fakeDb(rows: Array<{ extracted_params: string | null }>) {
  const calls: Capture = { sql: "", params: [] };
  const db = {
    prepare(sql: string) {
      calls.sql = sql;
      return {
        bind(...params: unknown[]) {
          calls.params = params;
          return { all: async () => ({ results: rows }) };
        },
      };
    },
  } as unknown as D1Database;
  return { db, calls };
}

describe("loadDocumentedDutyCycle (EBATT-962 §4.8)", () => {
  it("should return null when the project has no filed document", async () => {
    const { db } = fakeDb([]);
    expect(await loadDocumentedDutyCycle(db, "p-1", "u-1")).toBeNull();
  });

  it("should read the T1 params into three periods, one momentary entry and the continuous load", async () => {
    const { db } = fakeDb([{ extracted_params: T1_PARAMS }]);
    const cycle = await loadDocumentedDutyCycle(db, "p-1", "u-1");
    expect(cycle).not.toBeNull();
    expect(cycle?.voltageV).toBe(108);
    expect(cycle?.periods).toHaveLength(3);
    expect(cycle?.momentary).toHaveLength(1);
    expect(cycle?.momentary[0]).toMatchObject({ label: "CB tripping", startMinute: 0, durationMinutes: 1 });
    expect(cycle?.continuousLoadKw).toBeCloseTo(2.5002, 6);
  });

  it("should dedupe two identical filed rows", async () => {
    const { db } = fakeDb([{ extracted_params: T1_PARAMS }, { extracted_params: T1_PARAMS }]);
    const cycle = await loadDocumentedDutyCycle(db, "p-1", "u-1");
    expect(cycle?.periods).toHaveLength(3);
    expect(cycle?.momentary).toHaveLength(1);
  });

  it("should scope the query to the project, the user and filed statuses", async () => {
    const { db, calls } = fakeDb([]);
    await loadDocumentedDutyCycle(db, "p-1", "u-1");
    expect(calls.sql).toContain("project_id = ?");
    expect(calls.sql).toContain("user_id = ?");
    expect(calls.sql).toContain("status IN ('review','confirmed')");
    expect(calls.params).toEqual(["p-1", "u-1"]);
  });

  it("should skip an unparseable row", async () => {
    const { db } = fakeDb([{ extracted_params: "{not json" }]);
    expect(await loadDocumentedDutyCycle(db, "p-1", "u-1")).toBeNull();
    const mixed = fakeDb([{ extracted_params: "{not json" }, { extracted_params: T1_PARAMS }]);
    expect((await loadDocumentedDutyCycle(mixed.db, "p-1", "u-1"))?.periods).toHaveLength(3);
  });

  it("should return null and log documented_loads_read_error when the read throws", async () => {
    const db = { prepare: () => { throw new Error("D1 down"); } } as unknown as D1Database;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await loadDocumentedDutyCycle(db, "p-1", "u-1")).toBeNull();
      expect(String(log.mock.calls[0][0])).toContain("documented_loads_read_error");
    } finally {
      log.mockRestore();
    }
  });

  it("should return null when no row states a voltage", async () => {
    const { db } = fakeDb([{ extracted_params: JSON.stringify({ totalContinuousLoad: 23.15 }) }]);
    expect(await loadDocumentedDutyCycle(db, "p-1", "u-1")).toBeNull();
  });
});
