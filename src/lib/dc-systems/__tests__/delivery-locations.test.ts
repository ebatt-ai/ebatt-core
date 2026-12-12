/**
 * EBATT-678 §4.7 — every delivery location carries an ISO 3166-1 alpha-2
 * countryCode derived from its id prefix. The code is what `buildRecommendBody`
 * sends as `deliveryCountry`, so a wrong one silently filters the wrong market.
 */
import { describe, expect, it } from "vitest";
import { DC_DELIVERY_LOCATIONS } from "../delivery-locations";

describe("delivery-locations (EBATT-678)", () => {
  it("case 1: each countryCode is upper-case alpha-2 and matches the id prefix", () => {
    for (const location of DC_DELIVERY_LOCATIONS) {
      expect(location.countryCode).toMatch(/^[A-Z]{2}$/);
      expect(location.countryCode).toBe(location.id.split("-")[0].toUpperCase());
    }
  });

  it("case 2: the 12 ids are unique and the codes are the shipped set", () => {
    const ids = DC_DELIVERY_LOCATIONS.map((l) => l.id);
    expect(new Set(ids).size).toBe(12);
    const codes = [...new Set(DC_DELIVERY_LOCATIONS.map((l) => l.countryCode))].sort();
    expect(codes).toEqual(["AE", "AU", "GB", "ID", "MY", "NZ", "PH", "SG", "US"]);
  });
});
