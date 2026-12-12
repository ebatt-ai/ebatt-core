/**
 * EBATT-744 (programme a9g-deps, D1) Sprint 2: the schema walkers must see through zod 3 and zod 4
 * wrappers alike, so the census and the held-input wrapper keep the same behaviour on both APIs.
 * Cases 1-8 of spec §5 Sprint 2; they run on zod 3.25.76 in the repo and on zod 4.6.6 in the
 * scratch tree (gate steps 5-6).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { HELD_KEY_NOTE, modelFacingSchema } from "../held-input-model-facing";
import { collectIdKeys, effectInner } from "../tool-ownership-registry";

describe("collectIdKeys on both zod APIs (EBATT-744)", () => {
  it("1: walks through a refine wrapper", () => {
    const schema = z.object({ calc: z.object({ projectId: z.string() }).refine(() => true) });

    expect(collectIdKeys(schema)).toEqual([{ path: "calc.projectId", key: "projectId" }]);
  });

  it("2: walks through a transform wrapper", () => {
    const schema = z.object({ docId: z.string() }).transform((v) => v);

    expect(collectIdKeys(schema)).toEqual([{ path: "docId", key: "docId" }]);
  });

  it("3: walks through a preprocess wrapper", () => {
    const schema = z.preprocess((v) => v, z.object({ quoteId: z.string() }));

    expect(collectIdKeys(schema)).toEqual([{ path: "quoteId", key: "quoteId" }]);
  });

  it("4: walks a record value", () => {
    const schema = z.record(z.string(), z.object({ rfiId: z.string() }));

    expect(collectIdKeys(schema)).toEqual([{ path: "*.rfiId", key: "rfiId" }]);
  });

  it("5: walks through a default wrapper", () => {
    const schema = z.object({ projectId: z.string() }).default({ projectId: "p" });

    expect(collectIdKeys(schema)).toEqual([{ path: "projectId", key: "projectId" }]);
  });

  it("6: still fails closed on an unknown node kind", () => {
    expect(() => collectIdKeys(z.promise(z.string()))).toThrow(/collectIdKeys: unhandled zod node/);
  });

  it("7: effectInner is undefined for a plain schema", () => {
    expect(effectInner(z.string())).toBeUndefined();
  });
});

describe("modelFacingSchema on both zod APIs (EBATT-744)", () => {
  it("8: held key loses its default, gains the omit note; other keys are untouched", () => {
    const schema = z.object({
      a: z.number().default(1).describe("A (default 1)"),
      b: z.string(),
    });

    // zod 4 types a shape value as the core `$ZodType`; `.shape` holds classic schemas at runtime.
    const shape = modelFacingSchema(schema, ["a"]).shape as Record<string, z.ZodTypeAny>;

    expect(shape.a.safeParse(undefined).success).toBe(true);
    expect(shape.a.description).toBe(`A. ${HELD_KEY_NOTE}`);
    expect(shape.b.safeParse("x").success).toBe(true);
    expect(shape.b.safeParse(1).success).toBe(false);
  });
});
