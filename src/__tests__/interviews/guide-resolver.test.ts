/**
 * EBATT-710 Sprint 5, SPEC:558-562 cases 1-4. The table under test is PRD §9.1's draft under open
 * owner ruling R-7 (amendment A1); this test pins the resolver's rule (amendment A2): the role's own
 * guide is listed first only when a picked sector maps to it, and is not added otherwise.
 */
import { describe, expect, it } from "vitest";
import { INTERVIEW_CAPTURE_CONFIG } from "@/lib/interviews/config";
import { INTERVIEW_BANK_GUIDE_IDS } from "@/lib/interviews/content/question-bank";
import { resolveGuides } from "@/lib/interviews/guide-resolver";
import {
  INTERVIEW_CHANNEL_ROLES, INTERVIEW_SECTORS, type InterviewChannelRole, type InterviewSector,
} from "@/lib/interviews/vocab";

describe("EBATT-710 Sprint 5 — role-plus-sectors guide resolver", () => {
  it("maps each of the 49 single-sector picks to the PRD §9.1 cell", () => {
    let checked = 0;
    for (const role of INTERVIEW_CHANNEL_ROLES) {
      for (const sector of INTERVIEW_SECTORS) {
        expect(resolveGuides(role, [sector], false), `${role}/${sector}`)
          .toEqual([INTERVIEW_CAPTURE_CONFIG.roleSectorGuides[role][sector]]);
        checked += 1;
      }
    }
    expect(checked).toBe(49);
    // Hard-coded exceptional and representative cells, so a self-consistent config edit still fails.
    const cells: ReadonlyArray<[InterviewChannelRole, InterviewSector, string]> = [
      ["oem_publisher", "grid_scale_storage", "A5"],
      ["integrator", "solar_hybrid", "A4"],
      ["integrator", "off_grid_rural", "A4"],
      ["installer", "telecom_standby", "A4"],
    ];
    for (const [role, sector, guide] of cells) {
      expect(resolveGuides(role, [sector], false), `${role}/${sector}`).toEqual([guide]);
    }
  });

  it("puts the own guide first when a picked sector maps to it", () => {
    expect(resolveGuides("integrator", ["solar_hybrid", "telecom_standby"], false)).toEqual(["A3", "A4"]);
    expect(resolveGuides("oem_publisher", ["grid_scale_storage", "utility_substation"], false))
      .toEqual(["A1", "A5"]);
  });

  it("does not add the own guide when no picked sector maps to it", () => {
    expect(resolveGuides("integrator", ["solar_hybrid"], false)).toEqual(["A4"]);
    expect(resolveGuides("oem_publisher", ["grid_scale_storage"], false)).toEqual(["A5"]);
    expect(resolveGuides("installer", [...INTERVIEW_SECTORS], false)).toEqual(["A4"]);
  });

  it("resolves 'other' alone to the own guide and never returns more than two guides", () => {
    expect(resolveGuides("buyer", [], true)).toEqual(["A7"]);
    expect(resolveGuides("buyer", [], false)).toEqual([]);
    for (const role of INTERVIEW_CHANNEL_ROLES) {
      const guides = resolveGuides(role, [...INTERVIEW_SECTORS], true);
      expect(guides.length, role).toBeLessThanOrEqual(2);
      for (const guide of guides) {
        expect(INTERVIEW_BANK_GUIDE_IDS as readonly string[]).toContain(guide);
      }
    }
  });
});
