/**
 * EBATT-371 Sprint 2 guard: a spec that clicks `+ Add Load` must FILL the row it
 * just created, and must AWAIT the compute it triggers.
 *
 * The load table is pre-seeded with one valid row
 * (`useIEEE485CalculatorState.ts:133-146`), so `+ Add Load` appends a SECOND row
 * at `power: 0` (`:501-516`) and every `.first()` fill lands on the pre-seeded
 * one. `loadStepSchema.power` is `.positive()` (`schemas.ts:14`), so the POST is
 * refused 400 at `loads.1.power`, the hook early-returns without calling
 * `setIeee485Result`, and every affordance inside `{ieee485Result && (` stays
 * unmounted — surfacing 60 s later as `element(s) not found` on a DOWNSTREAM
 * locator. That is registry rows 15/16/26 plus the `ebatt-363 [§8.A #4]` stray
 * (SPEC §2.3).
 *
 * `src/__tests__/hooks/useIEEE485CalculatorState.test.tsx:39-44` mocks
 * `@/lib/api/calculate-client`, which is exactly why vitest never caught this.
 * So this file mocks NOTHING: G1-G6 are static source reads, and G7/G8 run the
 * real classifier and the real `ieee485InputSchema` against the reconstructed
 * request bodies.
 *
 * Static assertions run over COMMENT-STRIPPED source, the
 * `ebatt-367-h2-fill-awaits-hydration.test.ts:73-78` idiom: the specs' headers
 * name the defect in prose to explain it, and a guard a comment alone can
 * satisfy is not a guard. Only BLOCK comments are stripped (stripping `//` to
 * end-of-line would corrupt `https://` literals), which is why the fill comments
 * added by this sprint must not quote the guarded call itself.
 */
import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

import {
  classifyComputeResponse,
  IEEE485_CALC_PATH,
} from "../../../e2e/fixtures/ieee485-compute";
import { ieee485InputSchema } from "@/lib/calculations/shared/schemas";

const REPO_ROOT = process.cwd();

/** The three specs that drive the Cosmic IEEE 485 calculator to a result. */
const OWNED = [
  "e2e/ebatt-328-save-chip.runtime.spec.ts",
  "e2e/ebatt-363-anon-quota.runtime.spec.ts",
  "e2e/ieee485-323-h2-bridge.runtime.spec.ts",
] as const;

const SHARED_FIXTURE = "e2e/fixtures/ieee485-compute.ts";
const A2_PROBE = "e2e/fixtures/ebatt-354-probe-rows.ts";
const H2_BRIDGE = "e2e/ieee485-323-h2-bridge.runtime.spec.ts";

const ADD_LOAD = /\+ Add Load/;
/** The appended row's power fill. `.last()`, not `.nth(1)` — SPEC D-4. */
const LAST_POWER_FILL =
  /load-power-[\s\S]{0,80}?\.last\(\)[\s\S]{0,60}?\.fill\(/;
const FIRST_POWER_FILL =
  /load-power-[\s\S]{0,80}?\.first\(\)[\s\S]{0,60}?\.fill\(/;
const HELPER_IMPORT =
  /import\s*\{[^}]*clickCalculateAndAssertAccepted[^}]*\}\s*from\s*["'][^"']*fixtures\/ieee485-compute["']/;
const HELPER_CALL = /await\s+clickCalculateAndAssertAccepted\(\s*page\s*\)/;
/** The un-awaited click this sprint replaces. */
const BARE_CALCULATE_CLICK =
  /"Calculate Battery Capacity"[\s\S]{0,40}?\}\s*\)?\s*\n?\s*\.?\s*click\(/;

function rawSourceOf(path: string): string {
  const full = join(REPO_ROOT, path);
  expect(existsSync(full), `${path} is missing — renamed or deleted?`).toBe(
    true,
  );
  return readFileSync(full, "utf-8");
}

/** Block comments only — see the header for why `//` is deliberately kept. */
function executableSourceOf(path: string): string {
  return rawSourceOf(path).replace(/\/\*[\s\S]*?\*\//g, "");
}

/**
 * Every Playwright-collected spec under `e2e/`.
 *
 * `fixtures/`, `mocks/` and `reporters/` are EXCLUDED, and that is measured, not
 * stylistic: `playwright.preview.config.ts` sets `testMatch:
 * ["**\/*.runtime.spec.ts"]`, so those directories hold helpers that Playwright
 * never collects — and `e2e/fixtures/ebatt-354-probe-rows.ts` deliberately
 * mirrors the DEFECTIVE journey byte-verbatim as the EBATT-354 A2 probe's
 * historical baseline (SPEC D-6). Sweeping it would make this guard red on
 * correct work the day it lands; G4 below pins it positively instead.
 */
function collectedSpecs(dir = "e2e"): string[] {
  const SKIP = new Set(["fixtures", "mocks", "reporters"]);
  const out: string[] = [];
  for (const entry of readdirSync(join(REPO_ROOT, dir), {
    withFileTypes: true,
  })) {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!SKIP.has(entry.name)) out.push(...collectedSpecs(rel));
    } else if (/\.(spec|e2e)\.ts$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}

describe("EBATT-371: a spec that adds a load row must fill it (G1-G6, static)", () => {
  for (const path of OWNED) {
    const executable = executableSourceOf(path);

    it(`G1 ${path} fills the row \`+ Add Load\` appended`, () => {
      expect(ADD_LOAD.test(executable), `${path} no longer adds a row`).toBe(
        true,
      );
      expect(
        LAST_POWER_FILL.test(executable),
        `${path} clicks "+ Add Load" but never fills the appended row's power ` +
          "in executable code (a comment does not count). The POST is refused " +
          "400 at loads.1.power and no affordance can render — SPEC §2.3.",
      ).toBe(true);
    });

    it(`G2 ${path} awaits the compute through the shared assertion`, () => {
      expect(
        HELPER_IMPORT.test(executable),
        `${path} must import clickCalculateAndAssertAccepted from ${SHARED_FIXTURE}`,
      ).toBe(true);
      expect(
        HELPER_CALL.test(executable),
        `${path} imports the shared assertion but never calls it — SPEC §2.6`,
      ).toBe(true);
      expect(
        BARE_CALCULATE_CLICK.test(executable),
        `${path} still has an un-awaited "Calculate Battery Capacity" click. ` +
          "A bare click resolves before the fetch returns, so a refusal only " +
          "surfaces 60 s later on a downstream locator — SPEC §2.5.",
      ).toBe(false);
    });
  }

  it("G3 no collected spec under e2e/ adds a load row without filling it", () => {
    const specs = collectedSpecs();
    expect(
      specs.length,
      "the e2e/ sweep found no specs at all",
    ).toBeGreaterThan(0);
    const offenders = specs.filter((path) => {
      const executable = executableSourceOf(path);
      return ADD_LOAD.test(executable) && !LAST_POWER_FILL.test(executable);
    });
    expect(
      offenders,
      `these specs click "+ Add Load" without filling the appended row's ` +
        `power: ${offenders.join(", ")}. Each one drives a body the server ` +
        "refuses at loads.1.power (SPEC §2.3). fixtures/, mocks/ and " +
        "reporters/ are out of scope by design — see collectedSpecs().",
    ).toHaveLength(0);
  });

  it("G4 the EBATT-354 A2 probe is left byte-verbatim (SPEC D-6)", () => {
    const executable = executableSourceOf(A2_PROBE);
    expect(ADD_LOAD.test(executable), `${A2_PROBE} no longer adds a row`).toBe(
      true,
    );
    expect(
      FIRST_POWER_FILL.test(executable),
      `${A2_PROBE} lost its .first() power fill — it must mirror the OWNING ` +
        "test's journey verbatim, not a corrected one",
    ).toBe(true);
    expect(
      LAST_POWER_FILL.test(executable),
      `${A2_PROBE} acquired the appended-row fill. It is the A2 diagnostic ` +
        "probe and its mirror of the defective journey is the historical " +
        "baseline this diagnosis rests on (SPEC D-6). Probing a fixed-up " +
        "journey measures a different system. Revert it.",
    ).toBe(false);
    expect(
      HELPER_IMPORT.test(executable),
      `${A2_PROBE} must not adopt the shared accept-assertion either (D-6)`,
    ).toBe(false);
  });

  it("G5 the H₂ bridge label keeps its U+2082 subscript (SPEC §4.4)", () => {
    // RAW source on purpose: the label is a user-visible locator string, and
    // normalising it to "H2" silently un-matches the button.
    const raw = rawSourceOf(H2_BRIDGE);
    expect(
      raw.includes("Derive H₂ ventilation from this sizing"),
      `${H2_BRIDGE} lost the U+2082 label — getByRole would stop matching ` +
        "CosmicIEEE485SizingCalculator.tsx:781",
    ).toBe(true);
    expect(
      raw.includes("H2 ventilation"),
      `${H2_BRIDGE} normalised H₂ to "H2" somewhere — SPEC §4.4 forbids it`,
    ).toBe(false);
  });

  it("G6 the shared fixture awaits the response and stays vitest-importable", () => {
    const executable = executableSourceOf(SHARED_FIXTURE);
    expect(
      executable,
      `${SHARED_FIXTURE} must await the compute POST, not poll a banner ` +
        "(plan §3.1: toBeHidden() passes at t≈0 on a not-yet-existing element)",
    ).toMatch(/waitForResponse/);
    expect(executable).toContain("IEEE485_CALC_PATH");
    const playwrightImports = executable
      .split("\n")
      .filter((line) => line.includes("@playwright/test"));
    expect(
      playwrightImports.length,
      `${SHARED_FIXTURE} no longer imports @playwright/test at all`,
    ).toBe(1);
    expect(
      playwrightImports.every((line) => /^import type /.test(line.trim())),
      `${SHARED_FIXTURE} took a VALUE import from @playwright/test. That ` +
        "breaks vitest collection for every file importing it — including this " +
        "one. Keep it `import type`, which erases at compile time.",
    ).toBe(true);
  });
});

/**
 * The 400 body the route actually emits for the as-driven request, assembled
 * from `apiError` (`src/lib/api/response.ts:83-97`) and the validation branch
 * (`src/app/api/v1/calculate/ieee485/route.ts:97-109`), which joins the Zod
 * issue path with "." BEFORE serialising.
 */
const REAL_400_BODY = JSON.stringify({
  success: false,
  error: {
    type: "validation_error",
    message: "Input validation failed",
    details: {
      issues: [
        { path: "loads.1.power", message: "Power must be greater than 0" },
      ],
    },
  },
  metadata: { apiVersion: "v1", requestId: "req_ebatt371_guard" },
});

describe("EBATT-371: the accept-verdict classifier (G7, unmocked)", () => {
  it("G7 accepts a 200 and refuses a real 400, naming the offending path", () => {
    expect(classifyComputeResponse(200, "").accepted).toBe(true);

    const refused = classifyComputeResponse(400, REAL_400_BODY);
    expect(refused.accepted).toBe(false);
    expect(refused.reason).toContain("REFUSED with 400");
    expect(
      refused.reason,
      "the refusal message must carry the server's own issue path — that is " +
        "the whole diagnostic gain over the 60 s locator timeout",
    ).toContain("loads.1.power");
    expect(refused.reason).toContain(IEEE485_CALC_PATH);
  });
});

/** SPEC §2.3's reconstruction: the body the browser suite POSTs today.
 *  Row 1 = the pre-seeded row after the `.first()` fills
 *  (`useIEEE485CalculatorState.ts:133-146` + `updateLoad:531-553` deriving
 *  `duration` from the endTime fill); row 2 = `addLoad`'s defaults (`:502-516`).
 *  Byte-equal to the R7a/R7b literals in
 *  `scripts/verify-ebatt-363-anon-quota-runtime.ts` — that script cannot be
 *  imported here because it runs `void main()` at module scope. */
const UI_BODY_AS_TESTS_DRIVE_IT = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 10,
      current: 208.33,
      startTime: 0,
      endTime: 180,
      duration: 180,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "Main DC Load",
    },
    {
      id: 2,
      type: "dc",
      power: 0,
      current: 0,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/** The same duty cycle with the appended row filled — what Phase 2 now drives.
 *  Spread, not retyped, so `loads[1].power` stays the ONLY difference. */
const UI_BODY_WITH_BOTH_ROWS_FILLED = {
  ...UI_BODY_AS_TESTS_DRIVE_IT,
  loads: [
    UI_BODY_AS_TESTS_DRIVE_IT.loads[0],
    { ...UI_BODY_AS_TESTS_DRIVE_IT.loads[1], power: 10, current: 208.33 },
  ],
} as const;

describe("EBATT-371: offline replay through the REAL ieee485InputSchema (G8)", () => {
  it("G8 rejects the as-driven body at loads.1.power and accepts the filled one", () => {
    const asDriven = ieee485InputSchema.safeParse(UI_BODY_AS_TESTS_DRIVE_IT);
    expect(
      asDriven.success,
      "the schema ACCEPTED the body the tests drive today — then a 400 is not " +
        "why rows 15/16/26 fail and SPEC §2.3's diagnosis is wrong",
    ).toBe(false);
    const paths = asDriven.success
      ? []
      : asDriven.error.issues.map((issue) => issue.path.join("."));
    expect(
      paths,
      `expected an issue at loads.1.power, got ${JSON.stringify(paths)}`,
    ).toContain("loads.1.power");

    const filled = ieee485InputSchema.safeParse(UI_BODY_WITH_BOTH_ROWS_FILLED);
    expect(
      filled.success,
      "the appended-row fill does NOT make the body acceptable — Sprint 2's " +
        "whole premise is void. Report which field the schema rejects; do NOT " +
        "tune the literal until it passes (plan §10): " +
        (filled.success
          ? ""
          : JSON.stringify(
              filled.error.issues.map((i) => ({
                path: i.path.join("."),
                message: i.message,
              })),
            )),
    ).toBe(true);
  });
});
