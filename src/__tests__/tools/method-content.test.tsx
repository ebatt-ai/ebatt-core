// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import {
  METHOD_CONTENT,
  type MethodKey,
} from "@/components/tools/method-content";

afterEach(() => cleanup());

const IEEE485_KEYS = [
  "ieee485-k-factor",
  "ieee485-aging-factor",
  "ieee485-design-margin",
  "ieee485-temperature-correction",
  "ieee485-duty-cycle-method",
] as const satisfies readonly MethodKey[];

const EN50272_KEYS = [
  "en50272-2-hydrogen-evolution",
  "en50272-2-ventilation-flow",
  "en50272-2-dilution-factor",
] as const satisfies readonly MethodKey[];

// EBATT-412 §2.2: the Legacy methodology panels asserted these; none is
// traceable to engine-ieee485.ts, so no body may reintroduce them.
const FORBIDDEN_CLAIMS = [
  "0.0043",
  "TRF",
  "Adjusted Peukert",
  "Effective Peukert",
  "Annex A",
  "datasheet",
  "manufacturer",
];

/**
 * EBATT-461 Sprint 4b — the ONE narrowly-scoped exemption, and why it is not a
 * weakening.
 *
 * `manufacturer` entered FORBIDDEN_CLAIMS for INVENTED PROVENANCE: the Legacy
 * accordion attributed fabricated arithmetic to a manufacturer datasheet
 * (EBATT-412 §2.2). The temperature body now makes the opposite claim — it
 * reports IEEE 485-2020 §6.3.2's OWN deferral, which declines to tabulate a
 * factor below Table 1's coldest row and sends the reader to the battery
 * manufacturer. ADR-018 (k) requires that disclosure, and the paid PDF already
 * ships it (IEEE485PDFReport.tsx:650-658).
 *
 * So the token is allowed in exactly one body, and `datasheet` stays banned in
 * every body including this one — nothing in the required copy needs it, and
 * the fabricated-datasheet claim is precisely what EBATT-412 removed. The
 * exemption is PAID FOR by `should_defer_below_range_temperatures_to_the_manufacturer`
 * below: the narrowed ban cannot now be satisfied by the sentence simply being
 * absent. Never discharge this by deleting an entry from FORBIDDEN_CLAIMS.
 */
const PER_KEY_ALLOWED_CLAIMS = {
  "ieee485-temperature-correction": ["manufacturer"],
} as const satisfies Partial<Record<MethodKey, readonly string[]>>;

function bodyText(key: MethodKey): string {
  const { container } = render(<>{METHOD_CONTENT[key].body}</>);
  return container.textContent ?? "";
}

describe("METHOD_CONTENT", () => {
  it("should_provide_a_non_null_body_for_every_ieee485_entry", () => {
    for (const key of IEEE485_KEYS) {
      expect(METHOD_CONTENT[key].body, `${key} body`).not.toBeNull();
    }
  });

  it("should_leave_en50272_2_bodies_null_so_scope_was_not_widened", () => {
    for (const key of EN50272_KEYS) {
      expect(METHOD_CONTENT[key].body, `${key} body`).toBeNull();
    }
  });

  it("should_resolve_MethodKey_for_all_eight_keys", () => {
    // Compile-time exhaustiveness: a missing or extra key fails `tsc`.
    const ALL: Record<MethodKey, true> = {
      "ieee485-k-factor": true,
      "ieee485-aging-factor": true,
      "ieee485-design-margin": true,
      "ieee485-temperature-correction": true,
      "ieee485-duty-cycle-method": true,
      "en50272-2-hydrogen-evolution": true,
      "en50272-2-ventilation-flow": true,
      "en50272-2-dilution-factor": true,
    };
    expect(Object.keys(ALL)).toHaveLength(8);
    expect(Object.keys(METHOD_CONTENT)).toHaveLength(8);
  });

  it("should_not_repeat_any_false_legacy_claim_in_an_ieee485_body", () => {
    for (const key of IEEE485_KEYS) {
      const text = bodyText(key).toLowerCase();
      const allowed: readonly string[] =
        (PER_KEY_ALLOWED_CLAIMS as Partial<Record<MethodKey, readonly string[]>>)[
          key
        ] ?? [];
      for (const claim of FORBIDDEN_CLAIMS) {
        if (allowed.includes(claim)) continue;
        expect(text, `${key} body contains "${claim}"`).not.toContain(
          claim.toLowerCase(),
        );
      }
    }
  });

  it("should_keep_the_forbidden_claim_exemption_minimal", () => {
    // The relaxation above is only defensible while it stays this small. If a
    // later sprint widens it, this case fires and forces the widening to be
    // argued rather than absorbed. It also fails if the exempted key is
    // renamed, which would otherwise silently make the exemption dead code
    // while the ban it relaxes stayed relaxed for nobody.
    expect(Object.keys(PER_KEY_ALLOWED_CLAIMS)).toEqual([
      "ieee485-temperature-correction",
    ]);
    expect(
      PER_KEY_ALLOWED_CLAIMS["ieee485-temperature-correction"],
      "`datasheet` must stay banned in every body — the fabricated-datasheet " +
        "provenance is exactly what EBATT-412 removed",
    ).toEqual(["manufacturer"]);
  });

  it("should_defer_below_range_temperatures_to_the_manufacturer", () => {
    // PAYS FOR the PER_KEY_ALLOWED_CLAIMS exemption. Without this, narrowing
    // the ban would be a pure weakening: the body could drop the disclosure
    // ADR-018 (k) requires and every case here would still be green.
    const text = bodyText("ieee485-temperature-correction").toLowerCase();
    expect(
      text,
      "the temperature body no longer defers to the manufacturer. IEEE " +
        "485-2020 §6.3.2 tabulates no factor below Table 1's coldest row, and " +
        "the clamped 1.300 the engine substitutes is not an IEEE 485 value — " +
        "ADR-018 (k) requires that disclosure and the paid PDF ships it",
    ).toContain("manufacturer");
  });

  it("should_state_the_table_1_lookup_the_engine_actually_performs", () => {
    // Positive pin, retargeted by EBATT-461 Sprint 4b. Sprint 3 replaced the
    // closed-form correction with the IEEE 485-2020 Table 1 lookup:
    // getTemperatureFactor (engine-ieee485.ts:262) delegates to
    // evaluateTemperatureCorrection, which interpolates the tabulated rows and
    // clamps at 1.300 below 4.4 °C. The absence test above cannot prove this.
    const text = bodyText("ieee485-temperature-correction");
    for (const token of ["Table 1", "4.4", "1.300"]) {
      expect(text, `temperature body is missing "${token}"`).toContain(token);
    }
    for (const retired of ["1 - 0.01", "1 / (1 -"]) {
      expect(
        text,
        `the temperature body has gone back to the retired closed-form ` +
          `correction ("${retired}"). Sprint 3 made that arithmetic false — ` +
          "the engine reads Table 1",
      ).not.toContain(retired);
    }
  });

  it("should_not_cite_a_standard_clause_in_any_ieee485_kicker", () => {
    // Scoped to ieee485-*: the three en50272-2-* kickers legitimately carry
    // "ANNEX C" / "§8.2" and are out of scope for EBATT-412.
    for (const key of IEEE485_KEYS) {
      expect(METHOD_CONTENT[key].kicker, `${key} kicker`).not.toMatch(
        /§\s*\d|TABLE\s+\d|Annex/i,
      );
    }
  });

  it("should_not_claim_duty_cycle_completeness_that_the_engine_lacks", () => {
    // The engine walks every section with signed terms (EBATT-437); the body
    // must not claim clause completeness.
    const text = bodyText("ieee485-duty-cycle-method");
    expect(text).not.toContain("Section 6");
    // EBATT-788: the body describes that walk, with Kt in hours.
    expect(text).toContain("ΔI × Kt (h)");
    expect(text).toContain("subtracts");
    expect(text).not.toContain("time remaining in the cycle");
  });

  it("should_title_the_k_factor_entry_as_the_capacity_rating_factor", () => {
    expect(METHOD_CONTENT["ieee485-k-factor"].title).toBe(
      "Capacity rating factor (Kt)",
    );
  });
});
