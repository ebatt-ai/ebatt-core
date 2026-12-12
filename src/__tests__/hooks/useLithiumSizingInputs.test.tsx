// @vitest-environment jsdom
/**
 * EBATT-914 Sprint 1 — useLithiumSizingInputs.
 *
 * The hook converts LFP-1 form strings into the `lithium` request object
 * (`LithiumSizingQuery`) and mirrors `lithiumInputSchema`'s refusals. These cases
 * cover the spec §4.1 table: percent conversion, tier pairs, query omission, the
 * absence of `designMarginSource`, and text trimming.
 */
import { describe, it, expect } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import {
  EMPTY_LITHIUM_FIELDS,
  buildLithiumQuery,
  useLithiumSizingInputs,
  type LithiumSizingFieldValues,
} from "@/hooks/useLithiumSizingInputs";
import { lithiumInputSchema } from "@/lib/calculations/shared/lithium-schema";

afterEach(() => {
  cleanup();
});

/** Build a form from the frozen blank fields plus overrides. */
function form(overrides: Partial<LithiumSizingFieldValues> = {}): LithiumSizingFieldValues {
  return { ...EMPTY_LITHIUM_FIELDS, ...overrides };
}

describe("buildLithiumQuery", () => {
  it("1. a blank form yields no query and no errors", () => {
    const { query, errors } = buildLithiumQuery(EMPTY_LITHIUM_FIELDS);
    expect(query).toBeUndefined();
    expect(errors).toEqual({});
  });

  it("2. cells accept a positive integer and reject 0 or a fraction", () => {
    expect(buildLithiumQuery(form({ cellsInSeries: 36 })).query).toEqual({
      cellsInSeries: 36,
    });

    expect(buildLithiumQuery(form({ cellsInSeries: 0 })).errors.cellsInSeries).toBeDefined();
    expect(buildLithiumQuery(form({ cellsInSeries: 2.5 })).errors.cellsInSeries).toBeDefined();
  });

  it("3. usable percent converts to a fraction; clearing removes the key", () => {
    const withCells = form({ cellsInSeries: 36 });
    expect(buildLithiumQuery({ ...withCells, usablePercent: 95 }).query).toEqual({
      cellsInSeries: 36,
      usableFraction: 0.95,
    });
    expect(buildLithiumQuery({ ...withCells, usablePercent: "" }).query).toEqual({
      cellsInSeries: 36,
    });
  });

  it("4. cold percent converts and a blank cold stays absent, never null", () => {
    const withCold = buildLithiumQuery(form({ coldPercent: 70 })).query;
    expect(withCold?.coldCapacityFraction).toBe(0.7);

    const withoutCold = buildLithiumQuery(form({ cellsInSeries: 36 })).query;
    expect(withoutCold).toBeDefined();
    expect(withoutCold && "coldCapacityFraction" in withoutCold).toBe(false);
  });

  it("5. two complete tiers return an ordered array; a half-filled slot sets tierN", () => {
    const fields = form({
      tiers: [
        { cRating: 2, durationSeconds: 15 },
        { cRating: 3, durationSeconds: 12 },
        { cRating: "", durationSeconds: "" },
      ] as const,
    });
    expect(buildLithiumQuery(fields).query?.shortTimeTiers).toEqual([
      { cRating: 2, durationSeconds: 15 },
      { cRating: 3, durationSeconds: 12 },
    ]);

    const halfFilled = form({
      tiers: [
        { cRating: 2, durationSeconds: "" },
        { cRating: "", durationSeconds: "" },
        { cRating: "", durationSeconds: "" },
      ] as const,
    });
    expect(buildLithiumQuery(halfFilled).errors.tier1).toBe(
      "Enter both the C rating and the duration, or leave both blank.",
    );
  });

  it("6. recovery 0 is sent; blank is omitted; a negative recovery is an error", () => {
    expect(buildLithiumQuery(form({ recoverySeconds: 0 })).query?.recoverySeconds).toBe(0);
    expect(buildLithiumQuery(form({ cellsInSeries: 36 })).query).not.toHaveProperty(
      "recoverySeconds",
    );
    expect(buildLithiumQuery(form({ recoverySeconds: -1 })).errors.recoverySeconds).toBe(
      "Recovery time cannot be negative.",
    );
  });

  it("7. text fields are trimmed; 201 characters is an error and 200 passes", () => {
    const trimmed = buildLithiumQuery(
      form({ manufacturer: "  Acme Cells  ", model: "  LFP-100  " }),
    ).query;
    expect(trimmed?.manufacturer).toBe("Acme Cells");
    expect(trimmed?.model).toBe("LFP-100");

    const tooLong = buildLithiumQuery(form({ manufacturer: "x".repeat(201) }));
    expect(tooLong.errors.manufacturer).toBe("Use 200 characters or fewer.");

    const atLimit = buildLithiumQuery(form({ manufacturer: "x".repeat(200) }));
    expect(atLimit.query?.manufacturer?.length).toBe(200);
  });

  it("8. the query never carries designMarginSource and is accepted by lithiumInputSchema", () => {
    const query = buildLithiumQuery(
      form({ cellsInSeries: 36, usablePercent: 95, coldPercent: 70 }),
    ).query;
    expect(query).toBeDefined();
    expect(query && "designMarginSource" in query).toBe(false);
    expect(lithiumInputSchema.safeParse(query).success).toBe(true);
  });
});

describe("useLithiumSizingInputs", () => {
  it("9. starts blank and setField produces the query on the next render", () => {
    const { result } = renderHook(() => useLithiumSizingInputs());

    expect(result.current.fields).toEqual(EMPTY_LITHIUM_FIELDS);
    expect(result.current.query).toBeUndefined();
    expect(result.current.hasErrors).toBe(false);

    act(() => {
      result.current.setField("cellsInSeries", 36);
    });

    expect(result.current.query).toEqual({ cellsInSeries: 36 });
  });

  it("10. setTier fills one slot and preserves the tuple shape", () => {
    const { result } = renderHook(() => useLithiumSizingInputs());

    act(() => {
      result.current.setTier(1, "cRating", 2);
    });
    act(() => {
      result.current.setTier(1, "durationSeconds", 15);
    });

    expect(result.current.fields.tiers).toHaveLength(3);
    expect(result.current.query?.shortTimeTiers).toEqual([
      { cRating: 2, durationSeconds: 15 },
    ]);
  });

  it("11. a zero percent makes hasErrors true and leaves query undefined", () => {
    const { result } = renderHook(() => useLithiumSizingInputs());

    act(() => {
      result.current.setField("usablePercent", 0);
    });

    expect(result.current.hasErrors).toBe(true);
    expect(result.current.query).toBeUndefined();
  });

  it("12. text fields trim through setField and a blank adds no key", () => {
    const { result } = renderHook(() => useLithiumSizingInputs());

    act(() => {
      result.current.setField("manufacturer", "  Acme  ");
    });
    expect(result.current.query?.manufacturer).toBe("Acme");

    act(() => {
      result.current.setField("manufacturer", "   ");
    });
    expect(result.current.query).toBeUndefined();
  });
});
