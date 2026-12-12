/**
 * EBATT-771 (walkthrough Q1): the request bodies NewQuoteClient sends. Cases 1–5 of SPEC §5.
 * Case 2 pins the builder to the inline literal the form built before this spec, so the bare form
 * and the draft PATCH keep sending the same fields.
 */
import { describe, expect, it } from "vitest";
import {
  buildCreateQuoteBody,
  buildQuoteFieldsBody,
  DEFAULT_QUOTE_QUANTITY,
  readProjectIdParam,
  type NewQuoteFormValues,
} from "../new-quote-body";

const PROJECT_ID = "6f1c2a4e-1b2c-4d3e-8f90-0a1b2c3d4e5f";

/** The form's initial state with a title typed in (NewQuoteClient's useState defaults). */
const INITIAL: NewQuoteFormValues = {
  title: "X",
  chemistry: "",
  systemVoltage: "",
  minCapacityAh: "",
  quantity: "1",
  deliveryRegion: "",
  urgency: "standard",
  requirementsText: "",
};

describe("readProjectIdParam", () => {
  it("should return null when the parameter is absent, empty or blank", () => {
    expect(readProjectIdParam(null)).toBeNull();
    expect(readProjectIdParam("")).toBeNull();
    expect(readProjectIdParam("   ")).toBeNull();
  });

  it("should return the trimmed id when the parameter carries one", () => {
    expect(readProjectIdParam(` ${PROJECT_ID} `)).toBe(PROJECT_ID);
  });
});

describe("buildQuoteFieldsBody", () => {
  it("should equal the pre-EBATT-771 inline literal for the form's initial state", () => {
    expect(buildQuoteFieldsBody(INITIAL)).toEqual({
      title: "X",
      chemistry: undefined,
      systemVoltage: undefined,
      minCapacityAh: undefined,
      quantity: 1,
      deliveryRegion: undefined,
      urgency: "standard",
      requirementsText: undefined,
    });
  });

  it("should convert the numeric inputs and trim the title and requirements", () => {
    const body = buildQuoteFieldsBody({
      ...INITIAL,
      title: "  48V VRLA bank  ",
      systemVoltage: "125",
      minCapacityAh: "137.5",
      requirementsText: "  IEC 60896  ",
    });
    expect(body.title).toBe("48V VRLA bank");
    expect(body.systemVoltage).toBe(125);
    expect(body.minCapacityAh).toBe(137.5);
    expect(body.requirementsText).toBe("IEC 60896");
  });

  it("should fall back to the default quantity when the input is zero or empty", () => {
    expect(buildQuoteFieldsBody({ ...INITIAL, quantity: "0" }).quantity).toBe(DEFAULT_QUOTE_QUANTITY);
    expect(buildQuoteFieldsBody({ ...INITIAL, quantity: "" }).quantity).toBe(DEFAULT_QUOTE_QUANTITY);
    expect(DEFAULT_QUOTE_QUANTITY).toBe(1);
  });
});

describe("buildCreateQuoteBody", () => {
  it("should send no projectId key when the project is null", () => {
    const body = buildCreateQuoteBody(buildQuoteFieldsBody(INITIAL), null);
    expect(body.sourceType).toBe("manual");
    expect("projectId" in body).toBe(false);
    expect(JSON.stringify(body).includes("projectId")).toBe(false);
  });

  it("should carry the project id and leave every field unchanged when linked", () => {
    const fields = buildQuoteFieldsBody({ ...INITIAL, systemVoltage: "48", deliveryRegion: "EU" });
    const body = buildCreateQuoteBody(fields, PROJECT_ID);
    expect(body.projectId).toBe(PROJECT_ID);
    expect(body.sourceType).toBe("manual");
    expect(body).toEqual({ ...fields, sourceType: "manual", projectId: PROJECT_ID });
  });
});
