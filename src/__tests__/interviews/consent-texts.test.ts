/**
 * EBATT-705 Sprint 1: consent notice content pin (SPEC §5 Sprint 1 cases 5–7). consent@1 is the
 * PRD §9.5 draft word for word, legal status "draft" until legal review (gate item G-2).
 * EBATT-845 Sprint 1 adds the approved G-2 notices consent@2 and consent@2-live (SPEC §4.1 with the
 * binding operator amendments) and moves the active constant. EBATT-BUGFIX-2867 adds the consent@4
 * pin: consent@3 with only the AI-interviewer body replaced, exactly as the owner approved. The
 * literals below are the pin: editing a published version in place fails here.
 */
import { describe, expect, it } from "vitest";
import {
  INTERVIEW_ACTIVE_CONSENT_VERSION, INTERVIEW_CONSENT_TEXTS, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
  activeConsentText,
  type InterviewConsentText,
} from "@/lib/interviews/content/consent-texts";

/** PRD §9.5, heading (bold run including its full stop) and the rest of the line, in order. */
const CONSENT_V1_SECTIONS: InterviewConsentText["sections"] = [
    { heading: "Who is asking.",
      body: "eBatt Limited, a New Zealand company, which runs ebatt.ai." },
    { heading: "Why.",
      body: "We are deciding what to build next and want to understand how firms like yours work today." },
    { heading: "What we keep.",
      body: "Your answers, the sectors you serve, any file you choose to upload and, if you use the AI interviewer, that conversation." },
    { heading: "Who reads it.",
      body: "eBatt Limited's own staff. We do not publish your answers or show them to other users." },
    { heading: "The AI interviewer.",
      body: "If you choose it, what you type is sent to Anthropic, the United States company that supplies the AI model, so that it can ask the next question. If you choose the form, nothing you type is sent to Anthropic." },
    { heading: "Your account.",
      body: "To answer you signed in to ebatt.ai. Your name, email and company were recorded as a contact when you created the account." },
    { heading: "How to withdraw.",
      body: "Choose \"Withdraw my answers\" on this page at any time, or write to hello@ebatt.ai. We then delete your answers, any conversation and any file you uploaded." },
];

/** SPEC §4.1 with the binding operator amendments 1-2 (EBATT-845). */
const CONSENT_V2_SECTIONS: InterviewConsentText["sections"] = [
    { heading: "Who is asking.",
      body: "eBatt Limited (New Zealand company 9471791), which runs ebatt.ai. Contact: hello@ebatt.ai, eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand." },
    { heading: "Why.",
      body: "We are deciding what to build next and want to understand how firms like yours work today. We use your answers for that and nothing else: we will not use them to sell to you, and we do not sell or pass them to suppliers. Taking part is optional, and you can skip any question by choosing \"Prefer not to say\". Where EU or UK data-protection law applies, we rely on your consent." },
    { heading: "What we keep.",
      body: "Your name, email, firm, role and country; your answers and the sectors you serve; any file you upload; the AI interviewer conversation if you use it; and the notes our staff make about your answers. When you submit an interview, we email a copy of its questions and answers to the address you signed in with. Email is not encrypted end to end. We may later analyse the answers you give with AI, most likely Anthropic's models and possibly other suppliers' models or models we host ourselves." },
    { heading: "Who reads it, and where it is held.",
      body: "People who work for eBatt Limited. We do not publish your answers or show them to other users. Cloudflare stores the data and Resend sends our email, on our instructions only; the data may be held in the United States or elsewhere outside New Zealand and Australia." },
    { heading: "The AI interviewer.",
      body: "If you choose it, you are writing to an AI, not a person. What you type, and the role and sectors you chose, go to Anthropic, the United States company that supplies the AI model, so that it can ask the next question. We do not send it your name, email or firm. Anthropic keeps it for up to 30 days, longer if its safety checks flag it, and we cannot recall it. US law may not protect it in the way New Zealand or Australian law does. If you choose the form, what you type is not sent to an AI while you answer." },
    { heading: "Your account.",
      body: "You signed in to ebatt.ai to answer. When you created the account, your name, email and company went into our customer records. We send you only account and service emails unless you asked for news. Withdrawing from this interview does not remove that record; ask and we will." },
    { heading: "How long we keep it.",
      body: "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you." },
    { heading: "Your choices.",
      body: "Choose \"Withdraw my answers\" on this page at any time, or write to hello@ebatt.ai. We then delete your answers, any conversation, our notes and any file you uploaded; deleted data leaves our backups within 30 days. We cannot recall what Anthropic already holds, or the copy we emailed you. We keep a note that you withdrew and the address we invited, so that we do not ask you again; ask and we will erase the address too. You can ask to see or correct what we hold, and we reply within 20 working days. If you are unhappy with how we handle it, tell us first; you can also complain to the New Zealand Privacy Commissioner (privacy.org.nz), the Australian OAIC (oaic.gov.au), or the data-protection authority where you live." },
];

/** SPEC §4.1 live-entry variant with the binding operator amendment 3 (EBATT-845). */
const CONSENT_V2_LIVE_SECTIONS: InterviewConsentText["sections"] = [
    { heading: "Who is asking.",
      body: "eBatt Limited (New Zealand company 9471791), which runs ebatt.ai. Contact: hello@ebatt.ai, eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand." },
    { heading: "Why.",
      body: "We are deciding what to build next and want to understand how firms like yours work today. We use your answers for that and nothing else: we will not use them to sell to you, and we do not sell or pass them to suppliers. Taking part is optional, and you can skip any question by choosing \"Prefer not to say\". Where EU or UK data-protection law applies, we rely on your consent." },
    { heading: "What we keep.",
      body: "Your name, email, firm, role and country; your answers and the sectors you serve; any file you upload; and the notes our staff make about your answers. If you gave the operator an email address, we email a copy of your questions and answers to it after the interview. Email is not encrypted end to end. We may later analyse the answers you give with AI, most likely Anthropic's models and possibly other suppliers' models or models we host ourselves." },
    { heading: "Who reads it, and where it is held.",
      body: "People who work for eBatt Limited. We do not publish your answers or show them to other users. Cloudflare stores the data and Resend sends our email, on our instructions only; the data may be held in the United States or elsewhere outside New Zealand and Australia." },
    { heading: "How we record this.",
      body: "We type up your answers ourselves and record that you agreed to take part." },
    { heading: "How long we keep it.",
      body: "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you." },
    { heading: "Your choices.",
      body: "To withdraw, write to hello@ebatt.ai at any time. We then delete your answers, any conversation, our notes and any file you uploaded; deleted data leaves our backups within 30 days. We cannot recall what Anthropic already holds, or the copy we emailed you. We keep a note that you withdrew and the address we invited, so that we do not ask you again; ask and we will erase the address too. You can ask to see or correct what we hold, and we reply within 20 working days. If you are unhappy with how we handle it, tell us first; you can also complain to the New Zealand Privacy Commissioner (privacy.org.nz), the Australian OAIC (oaic.gov.au), or the data-protection authority where you live." },
];

/** consent@2 with exactly the two EBATT-855 changes (SPEC §2.3): sections 5 and 6. */
const CONSENT_V3_SECTIONS: InterviewConsentText["sections"] = CONSENT_V2_SECTIONS.map(
  (section, index) => {
    if (index === 4) {
      return {
        heading: section.heading,
        body: section.body.replace(
          "so that it can ask the next question",
          "so that it can understand your reply and ask the next question",
        ),
      };
    }
    if (index === 5) {
      return {
        heading: section.heading,
        body: `${section.body} When you submit an interview, we add 3 free report credits to your ebatt.ai account, whatever your answers.`,
      };
    }
    return section;
  },
);

/** EBATT-BUGFIX-2867: consent@3 with only the AI-interviewer body replaced, exactly as approved. */
const CONSENT_V4_AI_BODY =
  "If you choose it, you are writing to an AI, not a person. What you type, and the question you are answering, go to Anthropic, the United States company that supplies the AI model, so that it can tell whether your reply answers the question. The questions and the interviewer's other words are written in advance, not by the AI. We do not send it your name, email, firm, role or sectors unless you type them yourself. Anthropic keeps it for up to 30 days, longer if its safety checks flag it, and we cannot recall it. US law may not protect it in the way New Zealand or Australian law does. If you choose the form, what you type is not sent to an AI while you answer.";
const CONSENT_V4_SECTIONS: InterviewConsentText["sections"] = CONSENT_V3_SECTIONS.map(
  (section, index) => (index === 4 ? { heading: section.heading, body: CONSENT_V4_AI_BODY } : section),
);

describe("interview consent texts (EBATT-705)", () => {
  it("5: pins consent@1 to the seven PRD §9.5 sections, legal status draft", () => {
    expect(INTERVIEW_CONSENT_TEXTS["consent@1"].legalStatus).toBe("draft");
    expect(INTERVIEW_CONSENT_TEXTS["consent@1"].sections).toEqual(CONSENT_V1_SECTIONS);
  });

  it("6: activeConsentText() returns the entry named by INTERVIEW_ACTIVE_CONSENT_VERSION", () => {
    expect(INTERVIEW_ACTIVE_CONSENT_VERSION).toBe("consent@4");
    expect(activeConsentText()).toBe(INTERVIEW_CONSENT_TEXTS[INTERVIEW_ACTIVE_CONSENT_VERSION]);
  });

  it("7: keys every entry by its own version", () => {
    for (const [key, entry] of Object.entries(INTERVIEW_CONSENT_TEXTS)) {
      expect(entry.version, key).toBe(key);
    }
  });

  it("8: consent@2 is approved with the eight amended sections", () => {
    const text = INTERVIEW_CONSENT_TEXTS["consent@2"];
    expect(text.version).toBe("consent@2");
    expect(text.legalStatus).toBe("approved");
    expect(text.sections).toEqual(CONSENT_V2_SECTIONS);
    expect(text.sections).toHaveLength(8);
    expect(text.sections[0].body).toContain(
      "eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand",
    );
    expect(text.sections[6].body).toContain("no more than 36 months after the round closes");
    expect(text.sections[2].body).toContain("We may later analyse the answers you give with AI");
    expect(text.sections[4].body.endsWith("what you type is not sent to an AI while you answer."))
      .toBe(true);
  });

  it("9: consent@2-live is approved with the seven amended sections", () => {
    const text = INTERVIEW_CONSENT_TEXTS["consent@2-live"];
    expect(text.version).toBe("consent@2-live");
    expect(text.legalStatus).toBe("approved");
    expect(text.sections).toEqual(CONSENT_V2_LIVE_SECTIONS);
    expect(text.sections).toHaveLength(7);
    expect(text.sections.map((section) => section.heading)).toContain("How we record this.");
    expect(text.sections.map((section) => section.heading)).not.toContain("The AI interviewer.");
    expect(text.sections[2].body).not.toContain("AI interviewer conversation");
    expect(text.sections[2].body).toContain(
      "If you gave the operator an email address, we email a copy of your questions and answers to it after the interview.",
    );
  });

  it("10: the live constant names consent@2-live", () => {
    expect(INTERVIEW_LIVE_ENTRY_CONSENT_VERSION).toBe("consent@2-live");
    expect(INTERVIEW_LIVE_ENTRY_CONSENT_VERSION).not.toBe(INTERVIEW_ACTIVE_CONSENT_VERSION);
  });

  it("T8: consent@3 is the approved two-change copy of consent@2", () => {
    const text = INTERVIEW_CONSENT_TEXTS["consent@3"];
    expect(text.version).toBe("consent@3");
    expect(text.legalStatus).toBe("approved");
    expect(text.sections).toHaveLength(8);
    expect(text.sections).toEqual(CONSENT_V3_SECTIONS);
    expect(text.sections[4].body).toContain("so that it can understand your reply and ask the next question");
    expect(text.sections[5].body).toContain(
      "When you submit an interview, we add 3 free report credits to your ebatt.ai account, whatever your answers.",
    );
  });

  it("T9: the published pins still hold and consent@4 is active, consent@2-live the live entry", () => {
    expect(INTERVIEW_CONSENT_TEXTS["consent@1"].sections).toEqual(CONSENT_V1_SECTIONS);
    expect(INTERVIEW_CONSENT_TEXTS["consent@2"].sections).toEqual(CONSENT_V2_SECTIONS);
    expect(INTERVIEW_CONSENT_TEXTS["consent@2-live"].sections).toEqual(CONSENT_V2_LIVE_SECTIONS);
    expect(INTERVIEW_ACTIVE_CONSENT_VERSION).toBe("consent@4");
    expect(INTERVIEW_LIVE_ENTRY_CONSENT_VERSION).toBe("consent@2-live");
  });

  it("T10: consent@4 is the approved one-change copy of consent@3", () => {
    const text = INTERVIEW_CONSENT_TEXTS["consent@4"];
    expect(text.version).toBe("consent@4");
    expect(text.legalStatus).toBe("approved");
    expect(text.sections).toHaveLength(8);
    expect(text.sections).toEqual(CONSENT_V4_SECTIONS);
    expect(text.sections[4].body).toBe(CONSENT_V4_AI_BODY);
    expect(text.sections[4].body).toContain(
      "The questions and the interviewer's other words are written in advance",
    );
    expect(text.sections[4].body).not.toContain("the role and sectors you chose, go to Anthropic");
  });
});
