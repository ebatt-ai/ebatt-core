/**
 * EBATT-874 Sprint 4 — the deployed config and the ADR amendment.
 *
 * Pins the fourth daily cron (Sprint 6 wires its branch) and proves ADR-057 gained the EBATT-874
 * amendment without rewriting the accepted decision or its header. Reading repo files from a test
 * follows `preview-local-config.test.ts` and `generated-adr-content-drift.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSON5 from "json5";

const WRANGLER_PATH = join(process.cwd(), "wrangler.jsonc");
const ADR_PATH = join(process.cwd(), "adr", "ADR-057-generic-quote-acceptance-ee.md");

interface WranglerLike {
  triggers?: { crons?: string[] };
  [key: string]: unknown;
}

describe("EBATT-874 Sprint 4 config", () => {
  it("should pin the fourth daily cron after the three existing expressions", () => {
    const wrangler = JSON5.parse(readFileSync(WRANGLER_PATH, "utf8")) as WranglerLike;

    expect(wrangler.triggers?.crons).toEqual([
      "30 4 * * *",
      "0 4 * * *",
      "0 3 * * *",
      "0 5 * * *",
    ]);
  });

  it("should not commit the Letter of Intent switch to wrangler vars", () => {
    const wrangler = JSON5.parse(readFileSync(WRANGLER_PATH, "utf8")) as WranglerLike;

    expect(JSON.stringify(wrangler)).not.toContain("LETTER_OF_INTENT_ENABLED");
  });

  it("should record the EBATT-874 amendment without rewriting the decision", () => {
    const adr = readFileSync(ADR_PATH, "utf8");

    expect(adr).toContain("EBATT-874");
    expect(adr).toContain("clause 7");
    expect(adr).toContain("lead_releases");
    expect(adr).toContain("| **Status** | Accepted |");
    expect(adr).toContain("| **Date** | 2026-11-08 |");
  });
});
