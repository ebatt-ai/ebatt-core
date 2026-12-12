/**
 * EBATT-727 Sprint 2 cases 11-13 and 11a (SPEC §5, plan S2.3 Phase 3): the upload and delete route
 * contracts. Amendment A6 makes `confirmShare: "true"` required on the upload fields, so `{}` is
 * refused; multi-part values are always strings, hence the boolean `true` is refused too.
 */
import { describe, expect, it } from "vitest";
import {
  ARTEFACT_DESCRIPTION_MAX_CHARS,
  ARTEFACT_ID,
  artefactDeleteSchema,
  artefactUploadFieldsSchema,
} from "@/lib/interviews/artefact-bodies";
import { newArtefactId } from "@/lib/interviews/artefact-queries";

const UUID = "5f0c7a76-3a8e-4f4f-9a3e-0f4f6a1b2c3d";

describe("EBATT-727 Sprint 2 — artefact route contracts", () => {
  it("case 11: accepts the shared fields and refuses every malformed one", () => {
    expect(artefactUploadFieldsSchema.safeParse({ confirmShare: "true" }).success).toBe(true);
    expect(artefactUploadFieldsSchema.safeParse({ questionId: "A4.03", confirmShare: "true" }).success).toBe(true);
    expect(
      artefactUploadFieldsSchema.safeParse({ questionId: "CC.01", description: "price list", confirmShare: "true" }).success,
    ).toBe(true);

    for (const body of [
      {},
      { confirmShare: "false" },
      { confirmShare: true },
      { questionId: "A9.01", confirmShare: "true" },
      { questionId: "NS.01", confirmShare: "true" },
      { description: "x".repeat(ARTEFACT_DESCRIPTION_MAX_CHARS + 1), confirmShare: "true" },
      { description: "   ", confirmShare: "true" },
      { confirmShare: "true", extra: "no" },
    ]) {
      expect(artefactUploadFieldsSchema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it("case 11a: accepts a description at the maximum length", () => {
    const description = "x".repeat(ARTEFACT_DESCRIPTION_MAX_CHARS);

    expect(artefactUploadFieldsSchema.safeParse({ description, confirmShare: "true" }).success).toBe(true);
  });

  it("case 12: the delete body takes an iart id only", () => {
    expect(artefactDeleteSchema.safeParse({ artefactId: `iart_${UUID}` }).success).toBe(true);

    expect(artefactDeleteSchema.safeParse({ artefactId: UUID }).success).toBe(false);
    expect(artefactDeleteSchema.safeParse({ artefactId: `iart_${UUID}`, extra: "no" }).success).toBe(false);
    expect(artefactDeleteSchema.safeParse({}).success).toBe(false);
  });

  it("case 13: newArtefactId matches ARTEFACT_ID", () => {
    expect(ARTEFACT_ID.test(newArtefactId())).toBe(true);
  });
});
