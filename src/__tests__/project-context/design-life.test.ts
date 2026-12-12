/**
 * EBATT-652 (#1656; PRD ebatt-bugfix-2026-11b D2, amendment A1): the stored design life, its
 * source label, the shortfall warning via assessDesignLife, and the catalogue battery fetch.
 *
 * Cases T1, T2, T5–T10 (spec §5; T3, T4 and T11–T14 dropped by operator amendment A1).
 */
import { describe, it, expect, vi } from "vitest";
import {
  designLifeSaveWarning,
  designLifeSourceLabel,
  fetchBatteryDesignLife,
  storedDesignLife,
} from "@/lib/project-context/design-life";
import type { ProjectContext } from "@/lib/project-context/types";

/** Only the two fields storedDesignLife reads; hand-built fixtures keep the other fields out. */
function projectWith(
  sizingInputs: ProjectContext["sizingInputs"],
  requirementsProvenance: ProjectContext["requirementsProvenance"] = {},
): ProjectContext {
  return { sizingInputs, requirementsProvenance } as ProjectContext;
}

const SIZING = {
  agingFactor: null,
  endOfDischargeVpc: null,
  designMarginFactor: null,
  designLifeYears: null,
  sizingTemperatureC: null,
};

describe("storedDesignLife", () => {
  it("T1: returns the stored years and its provenance source", () => {
    const project = projectWith(
      { ...SIZING, designLifeYears: 10 },
      { designLifeYears: { source: "spec:abc", at: "2026-11-07T00:00:00Z", value: 10 } },
    );

    expect(storedDesignLife(project)).toEqual({ years: 10, source: "spec:abc" });
  });

  it("T2: returns null when the field is null, when sizingInputs is absent, and for a null project", () => {
    expect(storedDesignLife(projectWith({ ...SIZING, designLifeYears: null }))).toBeNull();
    expect(storedDesignLife(projectWith(undefined))).toBeNull();
    expect(storedDesignLife(null)).toBeNull();
  });

  it("T1b: keeps a stored value whose provenance entry was dropped, with a null source", () => {
    const project = projectWith({ ...SIZING, designLifeYears: 10 }, {});
    expect(storedDesignLife(project)).toEqual({ years: 10, source: null });
  });
});

describe("designLifeSourceLabel", () => {
  it("T5: labels each requirement source", () => {
    expect(designLifeSourceLabel(null)).toBe("project requirement");
    expect(designLifeSourceLabel("user")).toBe("set by you");
    expect(designLifeSourceLabel("spec:x")).toBe("from the spec");
    expect(designLifeSourceLabel("calculator:x")).toBe("from the calculator");
  });
});

describe("designLifeSaveWarning", () => {
  const stored = { years: 20, source: "spec:x" as const };

  it("T6: names the battery, its life, the requirement and the requirement's source", () => {
    const text = designLifeSaveWarning(stored, { name: "EverExceed ST-12100", designLifeYears: 10 });

    expect(text).not.toBeNull();
    expect(text).toContain("EverExceed ST-12100");
    expect(text).toContain("design life 10 years");
    expect(text).toContain("20-year design-life requirement");
    expect(text).toContain("(from the spec)");
  });

  it("T7: equal life meets, above meets, and 19 against 20 is non-null", () => {
    expect(designLifeSaveWarning(stored, { name: "B", designLifeYears: 20 })).toBeNull();
    expect(designLifeSaveWarning(stored, { name: "B", designLifeYears: 25 })).toBeNull();
    // Not vacuous: one year short of the same requirement does warn.
    expect(designLifeSaveWarning(stored, { name: "B", designLifeYears: 19 })).not.toBeNull();
  });

  it("T8: an unpublished life, or no stored requirement, gives no warning", () => {
    expect(designLifeSaveWarning(stored, { name: "B", designLifeYears: null })).toBeNull();
    expect(designLifeSaveWarning(null, { name: "B", designLifeYears: 10 })).toBeNull();
  });

  it("T8b: a stored value without provenance reads (project requirement)", () => {
    const text = designLifeSaveWarning({ years: 20, source: null }, { name: "B", designLifeYears: 10 });
    expect(text).toContain("(project requirement)");
  });
});

describe("fetchBatteryDesignLife", () => {
  const batteryBody = (battery: Record<string, unknown>): Response =>
    new Response(JSON.stringify({ success: true, result: { battery } }), { status: 200 });

  it("T9: calls the by-id route and maps the catalogue row", async () => {
    const fetchImpl = vi.fn(async () =>
      batteryBody({ manufacturer: "M", model_name: "X", design_life_years: 10 }),
    );

    await expect(fetchBatteryDesignLife("5", fetchImpl)).resolves.toEqual({ name: "M X", designLifeYears: 10 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/v1/batteries/5");
    expect(init.cache).toBe("no-store");
  });

  it("T9b: falls back to the model name, and to a null life when the row publishes none", async () => {
    const noManufacturer = vi.fn(async () => batteryBody({ model_name: "X", design_life_years: 10 }));
    await expect(fetchBatteryDesignLife("5", noManufacturer)).resolves.toEqual({
      name: "X", designLifeYears: 10,
    });

    const noLife = vi.fn(async () => batteryBody({ manufacturer: "M", model_name: "X", design_life_years: null }));
    await expect(fetchBatteryDesignLife("5", noLife)).resolves.toEqual({
      name: "M X", designLifeYears: null,
    });
  });

  it("T10: returns null for a 401, a failed envelope, a non-JSON body and a rejected fetch", async () => {
    const unauthorized = vi.fn(async () => new Response("{}", { status: 401 }));
    expect(await fetchBatteryDesignLife("5", unauthorized)).toBeNull();

    const failed = vi.fn(async () =>
      new Response(JSON.stringify({ success: false, result: { battery: { model_name: "X" } } }), { status: 200 }),
    );
    expect(await fetchBatteryDesignLife("5", failed)).toBeNull();

    const nonJson = vi.fn(async () => new Response("<html>oops</html>", { status: 200 }));
    expect(await fetchBatteryDesignLife("5", nonJson)).toBeNull();

    const rejected = vi.fn(async () => { throw new Error("network down"); });
    expect(await fetchBatteryDesignLife("5", rejected)).toBeNull();
  });
});
