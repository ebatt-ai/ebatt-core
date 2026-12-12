/**
 * EBATT-701 (interview capture) Sprint 4 and EBATT-710 Sprint 3 — schema/definitions.json declares
 * the six interview records (three operator-side from EBATT-701, three respondent-side from
 * EBATT-710), in the §4.3 interface order, and their enums are the code vocabularies in
 * src/lib/interviews/vocab.ts. SPEC §5 Sprint 4 cases 1-5 (EBATT-701) and SPEC:494-515 with
 * amendments A3/A5(b) (EBATT-710), plus the generated/types.ts re-export checks.
 *
 * Reads the file with readFileSync + JSON.parse rather than a JSON import: it is ~30,223 lines / 904
 * $defs, and a TS JSON import would make tsc infer a 30k-line literal type. JSON.parse silently
 * collapses duplicate keys, so case 4 also counts the keys in the raw text.
 *
 * Proves: each def exists once, is a closed object, and its properties/required/types/enums match the
 * code; generated/types.ts re-exports all three blocks and declares none of the 27 names (#646).
 * Does NOT prove: that the database matches the schema (migration 0100's test and the spec §9 parity
 * queries do).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  InterviewCohort,
  InterviewGateConfirmation,
  InterviewInvitation,
} from "@/lib/interviews/types";
import type {
  InterviewAnswer,
  InterviewRespondent,
  InterviewResponse,
} from "@/lib/interviews/response-types";
import {
  INTERVIEW_ANSWER_DISPOSITIONS,
  INTERVIEW_ANSWER_SOURCES,
  INTERVIEW_CALL_MEDIA,
  INTERVIEW_CHANNEL_ROLES,
  INTERVIEW_COHORT_KINDS,
  INTERVIEW_COHORT_STATUSES,
  INTERVIEW_COMPLETION_BASES,
  INTERVIEW_GUIDE_IDS,
  INTERVIEW_INVITATION_STATUSES,
  INTERVIEW_RESPONDENT_SOURCES,
  INTERVIEW_RESPONDENT_STATUSES,
  INTERVIEW_RESPONSE_KINDS,
  INTERVIEW_RESPONSE_STATUSES,
  INTERVIEW_SECTORS,
} from "@/lib/interviews/vocab";

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const generatedSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

interface PropDef {
  type?: string | string[];
  enum?: (string | null)[];
  items?: PropDef;
  properties?: Record<string, PropDef>;
  required?: string[];
  additionalProperties?: unknown;
}
interface ObjectDef {
  type?: string;
  properties?: Record<string, PropDef>;
  required?: string[];
  additionalProperties?: unknown;
}
interface SchemaDoc {
  $defs?: Record<string, ObjectDef>;
}

const doc = JSON.parse(raw) as SchemaDoc;
const defs = doc.$defs ?? {};

/**
 * The interface field order, pinned. `satisfies Record<keyof T, true>` is the compile-time
 * exhaustiveness check: a field added to the interface with no entry here is a tsc error, and an entry
 * naming no field is an excess-property error. A bare `readonly (keyof T)[]` annotation would check
 * only that every entry is a key, never that every key is listed.
 */
const COHORT_FIELDS = {
  id: true, kind: true, guideId: true, name: true, aiEnabled: true, status: true,
  notes: true, createdBy: true, createdAt: true, updatedAt: true, closedAt: true,
} satisfies Record<keyof InterviewCohort, true>;
const GATE_FIELDS = {
  id: true, cohortId: true, checklistVersion: true, consentTextVersion: true, itemIds: true,
  confirmedBy: true, confirmedAt: true, revokedAt: true, revokedBy: true, revokeReason: true,
} satisfies Record<keyof InterviewGateConfirmation, true>;
const INVITATION_FIELDS = {
  id: true, cohortId: true, email: true, personName: true, organisationName: true,
  channelRole: true, status: true, gateConfirmationId: true, sendAttempts: true, claimedAt: true,
  sentAt: true, sentBy: true, firstOpenedAt: true, createdBy: true, createdAt: true, updatedAt: true,
} satisfies Record<keyof InterviewInvitation, true>;
const RESPONDENT_FIELDS = {
  id: true, invitationId: true, cohortId: true, source: true, userId: true,
  manufacturerUserId: true, email: true, personName: true, organisationName: true,
  roleTitle: true, channelRole: true, country: true, sectors: true, sectorOther: true,
  status: true, withdrawnAt: true, createdAt: true, updatedAt: true,
} satisfies Record<keyof InterviewRespondent, true>;
const RESPONSE_FIELDS = {
  id: true, respondentId: true, kind: true, guideId: true, bankVersion: true, mode: true,
  status: true, completionBasis: true, enteredBy: true, liveMeta: true, startedAt: true,
  completedAt: true, updatedAt: true, copyEmailStatus: true, copyEmailAddress: true,
  copyEmailAt: true,
} satisfies Record<keyof InterviewResponse, true>;
const ANSWER_FIELDS = {
  id: true, responseId: true, questionId: true, questionRev: true, disposition: true,
  answerText: true, structured: true, source: true, sourceMessageSeqs: true, aiSummary: true,
  aiSummaryModel: true, createdAt: true, updatedAt: true,
} satisfies Record<keyof InterviewAnswer, true>;

const COHORT_KEYS = Object.keys(COHORT_FIELDS);
const GATE_KEYS = Object.keys(GATE_FIELDS);
const INVITATION_KEYS = Object.keys(INVITATION_FIELDS);
const RESPONDENT_KEYS = Object.keys(RESPONDENT_FIELDS);
const RESPONSE_KEYS = Object.keys(RESPONSE_FIELDS);
const ANSWER_KEYS = Object.keys(ANSWER_FIELDS);

const FIELDS: Record<string, string[]> = {
  InterviewCohort: COHORT_KEYS,
  InterviewGateConfirmation: GATE_KEYS,
  InterviewInvitation: INVITATION_KEYS,
  InterviewRespondent: RESPONDENT_KEYS,
  InterviewResponse: RESPONSE_KEYS,
  InterviewAnswer: ANSWER_KEYS,
};
const NAMES = Object.keys(FIELDS);

describe("EBATT-701, EBATT-710 — schema/definitions.json interview records", () => {
  it("should declare each interview record once, as a closed object, and nothing else Interview*", () => {
    for (const name of NAMES) {
      expect(defs[name], `${name} is missing from $defs`).toBeDefined();
      expect(defs[name].type).toBe("object");
      expect(defs[name].additionalProperties).toBe(false);
    }
    expect(Object.keys(defs).filter((name) => name.startsWith("Interview")).sort()).toEqual(
      [...NAMES].sort(),
    );
  });

  it("should list exactly the interface fields in properties and required, in interface order", () => {
    for (const name of NAMES) {
      expect(Object.keys(defs[name].properties ?? {})).toEqual(FIELDS[name]);
      expect(defs[name].required).toEqual(FIELDS[name]);
    }
  });

  it("should pin every enum to the code vocabulary, in array order", () => {
    expect(defs.InterviewCohort.properties?.kind.enum).toEqual([...INTERVIEW_COHORT_KINDS]);
    expect(defs.InterviewCohort.properties?.guideId.enum).toEqual([...INTERVIEW_GUIDE_IDS]);
    expect(defs.InterviewCohort.properties?.status.enum).toEqual([...INTERVIEW_COHORT_STATUSES]);
    expect(defs.InterviewInvitation.properties?.channelRole.enum).toEqual([...INTERVIEW_CHANNEL_ROLES]);
    expect(defs.InterviewInvitation.properties?.status.enum).toEqual([...INTERVIEW_INVITATION_STATUSES]);

    expect(defs.InterviewRespondent.properties?.source.enum).toEqual([...INTERVIEW_RESPONDENT_SOURCES]);
    expect(defs.InterviewRespondent.properties?.channelRole.enum).toEqual([
      ...INTERVIEW_CHANNEL_ROLES,
      null,
    ]);
    expect(defs.InterviewRespondent.properties?.sectors.items?.enum).toEqual([...INTERVIEW_SECTORS]);
    expect(defs.InterviewRespondent.properties?.status.enum).toEqual([...INTERVIEW_RESPONDENT_STATUSES]);

    expect(defs.InterviewResponse.properties?.kind.enum).toEqual([...INTERVIEW_RESPONSE_KINDS]);
    expect(defs.InterviewResponse.properties?.guideId.enum).toEqual([...INTERVIEW_GUIDE_IDS]);
    expect(defs.InterviewResponse.properties?.mode.enum).toEqual([...INTERVIEW_ANSWER_SOURCES]);
    expect(defs.InterviewResponse.properties?.status.enum).toEqual([...INTERVIEW_RESPONSE_STATUSES]);
    expect(defs.InterviewResponse.properties?.completionBasis.enum).toEqual([
      ...INTERVIEW_COMPLETION_BASES,
      null,
    ]);
    expect(defs.InterviewResponse.properties?.liveMeta.properties?.medium.enum).toEqual([
      ...INTERVIEW_CALL_MEDIA,
    ]);

    expect(defs.InterviewAnswer.properties?.disposition.enum).toEqual([
      ...INTERVIEW_ANSWER_DISPOSITIONS,
    ]);
    expect(defs.InterviewAnswer.properties?.source.enum).toEqual([...INTERVIEW_ANSWER_SOURCES]);
  });

  it("should still parse as JSON and declare each name exactly once in the raw file", () => {
    expect(doc.$defs).toBeTypeOf("object");
    for (const name of NAMES) {
      const keyLines = raw.split("\n").filter((line) => line === `    "${name}": {`);
      expect(keyLines, `"${name}" must appear exactly once as a $defs key`).toHaveLength(1);
    }
  });

  it("should give every property the §4.3 type", () => {
    expect(defs.InterviewCohort.properties?.notes.type).toEqual(["string", "null"]);
    expect(defs.InterviewCohort.properties?.aiEnabled.type).toBe("boolean");
    expect(defs.InterviewCohort.properties?.kind.type).toBe("string");
    expect(defs.InterviewCohort.properties?.closedAt.type).toEqual(["string", "null"]);

    expect(defs.InterviewGateConfirmation.properties?.itemIds).toEqual({
      type: "array",
      items: { type: "string" },
    });
    expect(defs.InterviewGateConfirmation.properties?.revokedAt.type).toEqual(["string", "null"]);
    expect(defs.InterviewGateConfirmation.properties?.revokedBy.type).toEqual(["string", "null"]);
    expect(defs.InterviewGateConfirmation.properties?.revokeReason.type).toEqual(["string", "null"]);

    expect(defs.InterviewInvitation.properties?.sendAttempts.type).toBe("integer");
    expect(defs.InterviewInvitation.properties?.email.type).toEqual(["string", "null"]);
    expect(defs.InterviewInvitation.properties?.createdBy.type).toBe("string");

    expect(defs.InterviewRespondent.properties?.email.type).toEqual(["string", "null"]);
    expect(defs.InterviewRespondent.properties?.sectors.type).toEqual(["array", "null"]);

    expect(defs.InterviewResponse.properties?.liveMeta.type).toEqual(["object", "null"]);
    expect(defs.InterviewResponse.properties?.liveMeta.additionalProperties).toBe(false);
    expect(defs.InterviewResponse.properties?.liveMeta.required).toEqual([
      "date",
      "medium",
      "presentNames",
    ]);
    expect(Object.keys(defs.InterviewResponse.properties?.liveMeta.properties ?? {})).toEqual([
      "date",
      "medium",
      "presentNames",
    ]);

    expect(defs.InterviewAnswer.properties?.questionRev.type).toBe("integer");
    expect(defs.InterviewAnswer.properties?.structured.type).toEqual(["object", "null"]);
    expect(defs.InterviewAnswer.properties?.sourceMessageSeqs).toEqual({
      type: ["array", "null"],
      items: { type: "integer" },
    });
    expect(defs.InterviewAnswer.properties?.aiSummaryModel.type).toEqual(["string", "null"]);
  });
});

describe("EBATT-701, EBATT-710 — generated/types.ts re-exports the interview contract", () => {
  const vocabBlock = generatedSource.match(
    /export type \{([^}]*)\} from "@\/lib\/interviews\/vocab";/,
  );
  const recordsBlock = generatedSource.match(
    /export type \{([^}]*)\} from "@\/lib\/interviews\/types";/,
  );
  const responseBlock = generatedSource.match(
    /export type \{([^}]*)\} from "@\/lib\/interviews\/response-types";/,
  );

  const namesIn = (source: string | undefined): string[] =>
    (source ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);

  it("should re-export all 20 vocabulary types from @/lib/interviews/vocab", () => {
    expect(vocabBlock).not.toBeNull();
    expect(namesIn(vocabBlock?.[1]).sort()).toEqual(
      [
        "InterviewGuideId", "InterviewCohortKind", "InterviewCohortStatus", "InterviewChannelRole",
        "InterviewSector", "InterviewInvitationStatus", "InterviewRespondentSource",
        "InterviewRespondentStatus", "InterviewConsentMode", "InterviewConsentMethod",
        "InterviewResponseKind", "InterviewResponseStatus", "InterviewCompletionBasis",
        "InterviewAnswerDisposition", "InterviewAnswerSource", "InterviewVerdictValue",
        "InterviewPaymentForm", "InterviewCallMedium", "InterviewMessageRole", "InterviewArtefactStatus",
      ].sort(),
    );
  });

  it("should re-export exactly the three operator-side records from @/lib/interviews/types", () => {
    expect(recordsBlock).not.toBeNull();
    expect(namesIn(recordsBlock?.[1]).sort()).toEqual(
      ["InterviewCohort", "InterviewGateConfirmation", "InterviewInvitation"].sort(),
    );
  });

  it("should re-export exactly the four respondent-side records from @/lib/interviews/response-types", () => {
    expect(responseBlock).not.toBeNull();
    expect(namesIn(responseBlock?.[1]).sort()).toEqual(
      ["InterviewRespondent", "InterviewResponse", "InterviewAnswer", "InterviewArtefact"].sort(),
    );
  });

  it("should declare none of the 27 names in generated/types.ts (#646)", () => {
    for (const name of [
      ...namesIn(vocabBlock?.[1]),
      ...namesIn(recordsBlock?.[1]),
      ...namesIn(responseBlock?.[1]),
    ]) {
      expect(generatedSource).not.toMatch(
        new RegExp(`^export (?:interface|type) ${name}\\b`, "m"),
      );
    }
  });
});
