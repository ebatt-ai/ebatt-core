/**
 * EBATT-701 Sprint 2: src/lib/interviews/vocab.ts owns every interview vocabulary because migrations
 * 0100 and 0101 carry no CHECK constraint (migrations/0081:4). SPEC §5 Sprint 2 cases 3–5: the exact
 * PRD §7.2 values in PRD order, no duplicate value, every constant name prefixed INTERVIEW_, and
 * isRegistrationCohortKind's two true values.
 */
import { describe, expect, it } from "vitest";
import * as vocab from "@/lib/interviews/vocab";
import { isRegistrationCohortKind } from "@/lib/interviews/vocab";

/** Every vocabulary array and its exact §4.1 value, in PRD/§4.1 order. */
const EXPECTED_VOCABULARIES: Record<string, readonly string[]> = {
  INTERVIEW_GUIDE_IDS: ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "NS"],
  INTERVIEW_COHORT_KINDS: ["invited", "registration_users", "registration_vendors"],
  INTERVIEW_REGISTRATION_COHORT_KINDS: ["registration_users", "registration_vendors"],
  INTERVIEW_COHORT_STATUSES: ["open", "closed"],
  INTERVIEW_CHANNEL_ROLES: [
    "oem_publisher", "distributor", "integrator", "installer", "bess_oem", "specifier", "buyer",
  ],
  INTERVIEW_SECTORS: [
    "telecom_standby", "utility_substation", "data_centre_ups", "industrial_mining", "solar_hybrid",
    "off_grid_rural", "grid_scale_storage",
  ],
  INTERVIEW_INVITATION_STATUSES: ["draft", "sending", "sent", "send_failed", "revoked", "withdrawn"],
  INTERVIEW_RESPONDENT_SOURCES: [
    "invitation", "user_registration", "vendor_registration", "operator_entry",
  ],
  INTERVIEW_RESPONDENT_STATUSES: ["active", "withdrawn"],
  INTERVIEW_CONSENT_MODES: ["form", "ai", "upload"],
  INTERVIEW_CONSENT_METHODS: ["self", "operator_attested"],
  INTERVIEW_NOTICE_GIVEN_METHODS: ["read_aloud", "emailed"],
  INTERVIEW_RESPONSE_KINDS: ["interview", "needs_survey"],
  INTERVIEW_RESPONSE_STATUSES: ["in_progress", "complete"],
  INTERVIEW_COMPLETION_BASES: ["respondent_submitted", "operator_entry"],
  INTERVIEW_ANSWER_DISPOSITIONS: ["answered", "declined", "not_applicable"],
  INTERVIEW_ANSWER_SOURCES: ["form", "ai", "operator_entry"],
  INTERVIEW_VERDICT_VALUES: ["supports", "contradicts", "no_evidence"],
  INTERVIEW_PAYMENT_FORMS: ["yearly_fee", "per_lead", "percent_of_orders", "none", "other"],
  INTERVIEW_CALL_MEDIA: ["phone", "video", "in_person", "other"],
  INTERVIEW_MESSAGE_ROLES: ["respondent", "interviewer"],
  INTERVIEW_INTERVIEWER_MESSAGE_KINDS: ["ask", "re_ask", "skip_offer", "close"],
  INTERVIEW_RESPONDENT_MESSAGE_KINDS: [
    "answer", "refusal", "not_applicable", "other", "unread", "choice",
  ],
  INTERVIEW_MESSAGE_KINDS: [
    "ask", "re_ask", "skip_offer", "close", "answer", "refusal", "not_applicable", "other",
    "unread", "choice",
  ],
  INTERVIEW_ARTEFACT_STATUSES: ["stored", "delete_pending", "deleted"],
};

describe("interview vocabularies (EBATT-701)", () => {
  it("1: holds exactly the PRD §7.2 values, in PRD order", () => {
    const exported = Object.fromEntries(Object.entries(vocab));
    for (const [name, expected] of Object.entries(EXPECTED_VOCABULARIES)) {
      expect(exported[name], name).toEqual(expected);
    }
    expect(vocab.INTERVIEW_REGISTRATION_GUIDE_ID).toBe("NS");
  });

  it("2: has no duplicate value in any vocabulary and no duplicate vocabulary name", () => {
    for (const [name, value] of Object.entries(EXPECTED_VOCABULARIES)) {
      expect(new Set(value).size, name).toBe(value.length);
    }
    const exportedArrayNames = Object.entries(vocab)
      .filter(([, value]) => Array.isArray(value))
      .map(([name]) => name);
    expect(exportedArrayNames.sort()).toEqual(Object.keys(EXPECTED_VOCABULARIES).sort());
  });

  it("3: prefixes every exported constant name with INTERVIEW_ (types are erased)", () => {
    const constantNames = Object.keys(vocab).filter((name) => /^[A-Z0-9_]+$/.test(name));
    expect(constantNames.length).toBeGreaterThanOrEqual(22);
    for (const name of constantNames) expect(name).toMatch(/^INTERVIEW_/);
    expect(constantNames).toContain("INTERVIEW_REGISTRATION_GUIDE_ID");
    expect("isRegistrationCohortKind" in vocab).toBe(true);
  });

  it("4: isRegistrationCohortKind is true for the two registration kinds only", () => {
    expect(isRegistrationCohortKind("registration_users")).toBe(true);
    expect(isRegistrationCohortKind("registration_vendors")).toBe(true);
    expect(isRegistrationCohortKind("invited")).toBe(false);
  });

  it("5: INTERVIEW_MESSAGE_KINDS is the two role partitions concatenated, in order", () => {
    expect([...vocab.INTERVIEW_MESSAGE_KINDS]).toEqual([
      ...vocab.INTERVIEW_INTERVIEWER_MESSAGE_KINDS,
      ...vocab.INTERVIEW_RESPONDENT_MESSAGE_KINDS,
    ]);
  });
});
