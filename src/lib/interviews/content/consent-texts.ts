/**
 * Interview consent notices (EBATT-705 Sprint 1, PRD §7.3, §9.5; EBATT-845 adds consent@2;
 * EBATT-855 adds consent@3; EBATT-BUGFIX-2867 adds consent@4). A version map, the active version
 * and a legal-status label. consent@1 is the PRD §9.5 draft WORD FOR WORD, legal status "draft".
 * consent@2 is the approved G-2 harmonised notice; consent@3 is the approved notice that names the
 * 3-credit completion reward and says the AI understands the reply; consent@4 is the approved notice
 * that matches the design-B reader, which receives only the question text and the messages typed to
 * that question and only labels the reply. consent@4 is active. consent@2-live is the approved
 * phone-interview variant named by INTERVIEW_LIVE_ENTRY_CONSENT_VERSION for operator live entry.
 * New wording is a new entry; never edit a published one (consent-texts.test.ts pins every
 * version). Switching the active version un-confirms every cohort gate (gate-rules.ts). No import:
 * IC_S6 renders this client-side.
 */
export const INTERVIEW_CONSENT_LEGAL_STATUSES = ["draft", "approved"] as const;
export type InterviewConsentLegalStatus = (typeof INTERVIEW_CONSENT_LEGAL_STATUSES)[number];

/** One section of the notice: a bold heading and the rest of its line. */
export interface InterviewConsentSection {
  heading: string;
  body: string;
}

/** A published consent notice, keyed by its own version. */
export interface InterviewConsentText {
  version: string;
  legalStatus: InterviewConsentLegalStatus;
  sections: readonly InterviewConsentSection[];
}

export const INTERVIEW_CONSENT_TEXTS: Readonly<Record<string, InterviewConsentText>> = {
  "consent@1": {
    version: "consent@1",
    legalStatus: "draft",
    sections: [
      { heading: "Who is asking.", body: "eBatt Limited, a New Zealand company, which runs ebatt.ai." },
      { heading: "Why.", body: "We are deciding what to build next and want to understand how firms like yours work today." },
      { heading: "What we keep.", body: "Your answers, the sectors you serve, any file you choose to upload and, if you use the AI interviewer, that conversation." },
      { heading: "Who reads it.", body: "eBatt Limited's own staff. We do not publish your answers or show them to other users." },
      { heading: "The AI interviewer.", body: "If you choose it, what you type is sent to Anthropic, the United States company that supplies the AI model, so that it can ask the next question. If you choose the form, nothing you type is sent to Anthropic." },
      { heading: "Your account.", body: "To answer you signed in to ebatt.ai. Your name, email and company were recorded as a contact when you created the account." },
      { heading: "How to withdraw.", body: "Choose \"Withdraw my answers\" on this page at any time, or write to hello@ebatt.ai. We then delete your answers, any conversation and any file you uploaded." },
    ],
  },
  "consent@2": {
    version: "consent@2",
    legalStatus: "approved",
    sections: [
      { heading: "Who is asking.", body: "eBatt Limited (New Zealand company 9471791), which runs ebatt.ai. Contact: hello@ebatt.ai, eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand." },
      { heading: "Why.", body: "We are deciding what to build next and want to understand how firms like yours work today. We use your answers for that and nothing else: we will not use them to sell to you, and we do not sell or pass them to suppliers. Taking part is optional, and you can skip any question by choosing \"Prefer not to say\". Where EU or UK data-protection law applies, we rely on your consent." },
      { heading: "What we keep.", body: "Your name, email, firm, role and country; your answers and the sectors you serve; any file you upload; the AI interviewer conversation if you use it; and the notes our staff make about your answers. When you submit an interview, we email a copy of its questions and answers to the address you signed in with. Email is not encrypted end to end. We may later analyse the answers you give with AI, most likely Anthropic's models and possibly other suppliers' models or models we host ourselves." },
      { heading: "Who reads it, and where it is held.", body: "People who work for eBatt Limited. We do not publish your answers or show them to other users. Cloudflare stores the data and Resend sends our email, on our instructions only; the data may be held in the United States or elsewhere outside New Zealand and Australia." },
      { heading: "The AI interviewer.", body: "If you choose it, you are writing to an AI, not a person. What you type, and the role and sectors you chose, go to Anthropic, the United States company that supplies the AI model, so that it can ask the next question. We do not send it your name, email or firm. Anthropic keeps it for up to 30 days, longer if its safety checks flag it, and we cannot recall it. US law may not protect it in the way New Zealand or Australian law does. If you choose the form, what you type is not sent to an AI while you answer." },
      { heading: "Your account.", body: "You signed in to ebatt.ai to answer. When you created the account, your name, email and company went into our customer records. We send you only account and service emails unless you asked for news. Withdrawing from this interview does not remove that record; ask and we will." },
      { heading: "How long we keep it.", body: "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you." },
      { heading: "Your choices.", body: "Choose \"Withdraw my answers\" on this page at any time, or write to hello@ebatt.ai. We then delete your answers, any conversation, our notes and any file you uploaded; deleted data leaves our backups within 30 days. We cannot recall what Anthropic already holds, or the copy we emailed you. We keep a note that you withdrew and the address we invited, so that we do not ask you again; ask and we will erase the address too. You can ask to see or correct what we hold, and we reply within 20 working days. If you are unhappy with how we handle it, tell us first; you can also complain to the New Zealand Privacy Commissioner (privacy.org.nz), the Australian OAIC (oaic.gov.au), or the data-protection authority where you live." },
    ],
  },
  "consent@2-live": {
    version: "consent@2-live",
    legalStatus: "approved",
    sections: [
      { heading: "Who is asking.", body: "eBatt Limited (New Zealand company 9471791), which runs ebatt.ai. Contact: hello@ebatt.ai, eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand." },
      { heading: "Why.", body: "We are deciding what to build next and want to understand how firms like yours work today. We use your answers for that and nothing else: we will not use them to sell to you, and we do not sell or pass them to suppliers. Taking part is optional, and you can skip any question by choosing \"Prefer not to say\". Where EU or UK data-protection law applies, we rely on your consent." },
      { heading: "What we keep.", body: "Your name, email, firm, role and country; your answers and the sectors you serve; any file you upload; and the notes our staff make about your answers. If you gave the operator an email address, we email a copy of your questions and answers to it after the interview. Email is not encrypted end to end. We may later analyse the answers you give with AI, most likely Anthropic's models and possibly other suppliers' models or models we host ourselves." },
      { heading: "Who reads it, and where it is held.", body: "People who work for eBatt Limited. We do not publish your answers or show them to other users. Cloudflare stores the data and Resend sends our email, on our instructions only; the data may be held in the United States or elsewhere outside New Zealand and Australia." },
      { heading: "How we record this.", body: "We type up your answers ourselves and record that you agreed to take part." },
      { heading: "How long we keep it.", body: "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you." },
      { heading: "Your choices.", body: "To withdraw, write to hello@ebatt.ai at any time. We then delete your answers, any conversation, our notes and any file you uploaded; deleted data leaves our backups within 30 days. We cannot recall what Anthropic already holds, or the copy we emailed you. We keep a note that you withdrew and the address we invited, so that we do not ask you again; ask and we will erase the address too. You can ask to see or correct what we hold, and we reply within 20 working days. If you are unhappy with how we handle it, tell us first; you can also complain to the New Zealand Privacy Commissioner (privacy.org.nz), the Australian OAIC (oaic.gov.au), or the data-protection authority where you live." },
    ],
  },
  "consent@3": {
    version: "consent@3",
    legalStatus: "approved",
    sections: [
      { heading: "Who is asking.", body: "eBatt Limited (New Zealand company 9471791), which runs ebatt.ai. Contact: hello@ebatt.ai, eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand." },
      { heading: "Why.", body: "We are deciding what to build next and want to understand how firms like yours work today. We use your answers for that and nothing else: we will not use them to sell to you, and we do not sell or pass them to suppliers. Taking part is optional, and you can skip any question by choosing \"Prefer not to say\". Where EU or UK data-protection law applies, we rely on your consent." },
      { heading: "What we keep.", body: "Your name, email, firm, role and country; your answers and the sectors you serve; any file you upload; the AI interviewer conversation if you use it; and the notes our staff make about your answers. When you submit an interview, we email a copy of its questions and answers to the address you signed in with. Email is not encrypted end to end. We may later analyse the answers you give with AI, most likely Anthropic's models and possibly other suppliers' models or models we host ourselves." },
      { heading: "Who reads it, and where it is held.", body: "People who work for eBatt Limited. We do not publish your answers or show them to other users. Cloudflare stores the data and Resend sends our email, on our instructions only; the data may be held in the United States or elsewhere outside New Zealand and Australia." },
      { heading: "The AI interviewer.", body: "If you choose it, you are writing to an AI, not a person. What you type, and the role and sectors you chose, go to Anthropic, the United States company that supplies the AI model, so that it can understand your reply and ask the next question. We do not send it your name, email or firm. Anthropic keeps it for up to 30 days, longer if its safety checks flag it, and we cannot recall it. US law may not protect it in the way New Zealand or Australian law does. If you choose the form, what you type is not sent to an AI while you answer." },
      { heading: "Your account.", body: "You signed in to ebatt.ai to answer. When you created the account, your name, email and company went into our customer records. We send you only account and service emails unless you asked for news. Withdrawing from this interview does not remove that record; ask and we will. When you submit an interview, we add 3 free report credits to your ebatt.ai account, whatever your answers." },
      { heading: "How long we keep it.", body: "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you." },
      { heading: "Your choices.", body: "Choose \"Withdraw my answers\" on this page at any time, or write to hello@ebatt.ai. We then delete your answers, any conversation, our notes and any file you uploaded; deleted data leaves our backups within 30 days. We cannot recall what Anthropic already holds, or the copy we emailed you. We keep a note that you withdrew and the address we invited, so that we do not ask you again; ask and we will erase the address too. You can ask to see or correct what we hold, and we reply within 20 working days. If you are unhappy with how we handle it, tell us first; you can also complain to the New Zealand Privacy Commissioner (privacy.org.nz), the Australian OAIC (oaic.gov.au), or the data-protection authority where you live." },
    ],
  },
  "consent@4": {
    version: "consent@4",
    legalStatus: "approved",
    sections: [
      { heading: "Who is asking.", body: "eBatt Limited (New Zealand company 9471791), which runs ebatt.ai. Contact: hello@ebatt.ai, eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand." },
      { heading: "Why.", body: "We are deciding what to build next and want to understand how firms like yours work today. We use your answers for that and nothing else: we will not use them to sell to you, and we do not sell or pass them to suppliers. Taking part is optional, and you can skip any question by choosing \"Prefer not to say\". Where EU or UK data-protection law applies, we rely on your consent." },
      { heading: "What we keep.", body: "Your name, email, firm, role and country; your answers and the sectors you serve; any file you upload; the AI interviewer conversation if you use it; and the notes our staff make about your answers. When you submit an interview, we email a copy of its questions and answers to the address you signed in with. Email is not encrypted end to end. We may later analyse the answers you give with AI, most likely Anthropic's models and possibly other suppliers' models or models we host ourselves." },
      { heading: "Who reads it, and where it is held.", body: "People who work for eBatt Limited. We do not publish your answers or show them to other users. Cloudflare stores the data and Resend sends our email, on our instructions only; the data may be held in the United States or elsewhere outside New Zealand and Australia." },
      { heading: "The AI interviewer.", body: "If you choose it, you are writing to an AI, not a person. What you type, and the question you are answering, go to Anthropic, the United States company that supplies the AI model, so that it can tell whether your reply answers the question. The questions and the interviewer's other words are written in advance, not by the AI. We do not send it your name, email, firm, role or sectors unless you type them yourself. Anthropic keeps it for up to 30 days, longer if its safety checks flag it, and we cannot recall it. US law may not protect it in the way New Zealand or Australian law does. If you choose the form, what you type is not sent to an AI while you answer." },
      { heading: "Your account.", body: "You signed in to ebatt.ai to answer. When you created the account, your name, email and company went into our customer records. We send you only account and service emails unless you asked for news. Withdrawing from this interview does not remove that record; ask and we will. When you submit an interview, we add 3 free report credits to your ebatt.ai account, whatever your answers." },
      { heading: "How long we keep it.", body: "Until this research ends, and no more than 36 months after the round closes. Then we delete it or remove anything that identifies you." },
      { heading: "Your choices.", body: "Choose \"Withdraw my answers\" on this page at any time, or write to hello@ebatt.ai. We then delete your answers, any conversation, our notes and any file you uploaded; deleted data leaves our backups within 30 days. We cannot recall what Anthropic already holds, or the copy we emailed you. We keep a note that you withdrew and the address we invited, so that we do not ask you again; ask and we will erase the address too. You can ask to see or correct what we hold, and we reply within 20 working days. If you are unhappy with how we handle it, tell us first; you can also complain to the New Zealand Privacy Commissioner (privacy.org.nz), the Australian OAIC (oaic.gov.au), or the data-protection authority where you live." },
    ],
  },
};

export const INTERVIEW_ACTIVE_CONSENT_VERSION = "consent@4";

/** The notice a phone interview is recorded against (the G-2 live-entry variant). */
export const INTERVIEW_LIVE_ENTRY_CONSENT_VERSION = "consent@2-live";

/** The active notice; throws if the constant names a missing version (a deploy-time bug). */
export function activeConsentText(): InterviewConsentText {
  const text = INTERVIEW_CONSENT_TEXTS[INTERVIEW_ACTIVE_CONSENT_VERSION];
  if (!text) throw new Error(`active consent version ${INTERVIEW_ACTIVE_CONSENT_VERSION} is not defined`);
  return text;
}
