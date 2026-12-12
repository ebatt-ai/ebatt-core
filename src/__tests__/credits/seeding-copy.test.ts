/**
 * EBATT-680 Sprint 2: the OD-14 seeding copy.
 *
 * Values are read from SEEDING_WINDOW / CREDIT_COSTS, never repeated as
 * literals, except in the custom-config case that proves the module carries no
 * literal 10/50/3.
 */
import { describe, expect, it, vi } from "vitest";

import { CREDIT_COSTS } from "@/lib/credits/types";
import {
  SEEDING_WINDOW,
  formatSeedingEndsOn,
} from "@/lib/credits/seeding-window";
import { buildSeedingCopy } from "@/lib/credits/seeding-copy";

vi.mock("server-only", () => ({}));

const OPEN_NOW = new Date("2027-03-31T23:59:59Z");
const CLOSED_NOW = new Date("2027-04-01T00:00:00Z");
const ENDS_ON_TEXT = formatSeedingEndsOn(SEEDING_WINDOW.endsOn);

describe("buildSeedingCopy (EBATT-680 Sprint 2)", () => {
  it("states the open window and both grant values from config", () => {
    const copy = buildSeedingCopy(OPEN_NOW);

    expect(copy.headline).toContain(`until ${ENDS_ON_TEXT} at the latest`);
    expect(copy.detail).toContain(String(SEEDING_WINDOW.inWindowStarterGrant));
    expect(copy.detail).toContain(String(SEEDING_WINDOW.maxActivePublishers));
    expect(copy.detail).toContain(String(CREDIT_COSTS.vendor_lead_starter_grant));
  });

  it("states the closed window on the day after endsOn", () => {
    const copy = buildSeedingCopy(CLOSED_NOW);

    expect(copy.headline).toBe(`The launch window ended on ${ENDS_ON_TEXT}.`);
    expect(copy.detail).toContain(
      `${CREDIT_COSTS.vendor_lead_starter_grant} promotional lead credits`,
    );
    expect(copy.headline).not.toContain("launch, until");
    expect(copy.detail).not.toContain("launch, until");
  });

  it("never promises a forever-free window and describes the unlatch", () => {
    const open = buildSeedingCopy(OPEN_NOW);
    const closed = buildSeedingCopy(CLOSED_NOW);

    expect(open.headline).not.toMatch(/forever/i);
    expect(open.detail).not.toMatch(/forever/i);
    expect(closed.headline).not.toMatch(/forever/i);
    expect(closed.detail).not.toMatch(/forever/i);
    expect(open.detail).toContain("falls back below");
    expect(closed.detail).not.toContain("falls back below");
  });

  it("renders a custom window without falling back to the configured values", () => {
    const copy = buildSeedingCopy(new Date("2029-12-01T00:00:00Z"), {
      endsOn: "2030-01-15",
      maxActivePublishers: 7,
      inWindowStarterGrant: 4,
    });

    expect(copy.headline).toContain("15 January 2030");
    expect(copy.detail).toContain("7");
    expect(copy.detail).toContain("4");
    expect(copy.detail).not.toMatch(
      new RegExp(`\\b${String(SEEDING_WINDOW.maxActivePublishers)}\\b`),
    );
    expect(copy.detail).not.toMatch(
      new RegExp(`\\b${String(SEEDING_WINDOW.inWindowStarterGrant)}\\b`),
    );
  });
});
