/**
 * EBATT-BUGFIX-2299: zod 4 reports one issue per bad element of an array with no maximum, so a
 * flooded request body was echoed back as megabytes of JSON. Two layers are pinned here:
 *
 *   - `apiError` cuts `details.issues` to MAX_VALIDATION_ISSUES and adds `issueCount` /
 *     `issuesTruncated`; anything at or below the cap passes through byte-identical.
 *   - `createSimulationSchema.battery.currents` / `.times` carry `.max(MAX_DISCHARGE_POINTS)`, so
 *     zod 4 short-circuits an oversized array with one `too_big` issue.
 *
 * Cases 2, 4 and 8 pass on main by design: they are regression guards that the pass-through
 * (and the accepted body) stays unchanged.
 */
import { describe, expect, it } from "vitest";
import { apiError, MAX_VALIDATION_ISSUES } from "@/lib/api/response";
import { createSimulationSchema, MAX_DISCHARGE_POINTS } from "@/lib/hybrid-calculator/schemas";
import { MAX_DISCHARGE_ROWS } from "@/components/hybrid/BatteryInputPanel";

const FLOOD = 100_000;
const HTTP_BAD_REQUEST = 400;

interface ErrorEnvelope {
  success: boolean;
  error: { type: string; message: string; details?: Record<string, unknown> };
}

interface Issue {
  path: number[];
  message: string;
}

/** `count` synthetic issues, each distinguishable so the slice can be compared exactly. */
function syntheticIssues(count: number): Issue[] {
  return Array.from({ length: count }, (_, i) => ({ path: [i], message: `issue ${i}` }));
}

async function errorDetails(details: Record<string, unknown>): Promise<{
  status: number;
  body: ErrorEnvelope;
  details: Record<string, unknown>;
}> {
  const res = apiError("validation_error", "Invalid input", { details });
  const body = (await res.json()) as ErrorEnvelope;
  return { status: res.status, body, details: body.error.details ?? {} };
}

const SIMULATION = {
  topology: 1,
  latitude: -33.8,
  load: {
    summerLoad: Array(24).fill(40),
    winterLoad: Array(24).fill(35),
    summerSigma: 0.1,
    winterSigma: 0.1,
    hemisphere: "south",
  },
  generator: { nGen: 1, pGen: 60, lMin: 0.4, eFuel: 0.27, chgEff: 0.95, cFuel: 1.5 },
};

const BATTERY = {
  nBatt: 4,
  vDc: 48,
  socMin: 0.3,
  socCyc: 0.8,
  soc0: 0.1,
  effConv: 0.95,
  pSet: 0,
  tSet: [0, 0],
};

/** The valid body with the given discharge arrays: anything else about it is unchanged. */
function simulationBody(currents: unknown[], times: unknown[]): unknown {
  return { ...SIMULATION, battery: { ...BATTERY, currents, times } };
}

function issueList(result: ReturnType<typeof createSimulationSchema.safeParse>): {
  code: string;
  path: PropertyKey[];
}[] {
  return result.success ? [] : result.error.issues.map((i) => ({ code: i.code, path: i.path }));
}

describe("apiError validation-issue cap (EBATT-BUGFIX-2299)", () => {
  it("should cut 100,000 issues to the cap and report the original count", async () => {
    const issues = syntheticIssues(FLOOD);
    const { status, details } = await errorDetails({ issues });

    expect(MAX_VALIDATION_ISSUES).toBe(20);
    expect(status).toBe(HTTP_BAD_REQUEST);
    expect(details.issues).toEqual(issues.slice(0, MAX_VALIDATION_ISSUES));
    expect((details.issues as unknown[]).length).toBe(MAX_VALIDATION_ISSUES);
    expect(details.issueCount).toBe(FLOOD);
    expect(details.issuesTruncated).toBe(true);
  });

  it("should pass exactly the cap through unchanged, with no extra keys", async () => {
    const details = { issues: syntheticIssues(MAX_VALIDATION_ISSUES) };
    const { body } = await errorDetails(details);

    expect(body.error.details).toEqual(details);
    expect("issueCount" in (body.error.details ?? {})).toBe(false);
    expect("issuesTruncated" in (body.error.details ?? {})).toBe(false);
  });

  it("should truncate one issue over the cap and report that count", async () => {
    const count = MAX_VALIDATION_ISSUES + 1;
    const issues = syntheticIssues(count);
    const { details } = await errorDetails({ issues });

    expect((details.issues as unknown[]).length).toBe(MAX_VALIDATION_ISSUES);
    expect(details.issueCount).toBe(count);
    expect(details.issuesTruncated).toBe(true);
  });

  it("should pass details without an issues array through unchanged", async () => {
    const withoutIssues = { code: "invitation_exists", emails: ["a@example.test"] };
    const notAnArray = { issues: "x" };

    const first = await errorDetails(withoutIssues);
    const second = await errorDetails(notAnArray);

    expect(first.body.error.details).toEqual(withoutIssues);
    expect(second.body.error.details).toEqual(notAnArray);
  });

  it("should keep the other details keys when it truncates", async () => {
    const issues = syntheticIssues(MAX_VALIDATION_ISSUES + 5);
    const { details } = await errorDetails({ code: "invalid_body", issues });

    expect(details.code).toBe("invalid_body");
    expect((details.issues as unknown[]).length).toBe(MAX_VALIDATION_ISSUES);
    expect(details.issueCount).toBe(MAX_VALIDATION_ISSUES + 5);
  });
});

describe("createSimulationSchema discharge-point cap (EBATT-BUGFIX-2299)", () => {
  it("should refuse one current too many with a single too_big issue", () => {
    const result = createSimulationSchema.safeParse(
      simulationBody(Array(MAX_DISCHARGE_POINTS + 1).fill(1), [5, 10, 20]),
    );

    expect(issueList(result)).toEqual([{ code: "too_big", path: ["battery", "currents"] }]);
  });

  it("should refuse one time too many with a single too_big issue", () => {
    const result = createSimulationSchema.safeParse(
      simulationBody([5, 10, 20], Array(MAX_DISCHARGE_POINTS + 1).fill(1)),
    );

    expect(issueList(result)).toEqual([{ code: "too_big", path: ["battery", "times"] }]);
  });

  it("should accept exactly the cap of currents and times", () => {
    const points = Array(MAX_DISCHARGE_POINTS).fill(1);
    const result = createSimulationSchema.safeParse(simulationBody(points, points));

    expect(result.success).toBe(true);
  });

  it("should keep the cap at or above the form's row cap", () => {
    expect(MAX_DISCHARGE_POINTS).toBeGreaterThanOrEqual(MAX_DISCHARGE_ROWS);
  });
});
