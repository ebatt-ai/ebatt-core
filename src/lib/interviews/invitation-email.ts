/**
 * The interview invitation email (EBATT-707 Sprint 2, PRD §7.5, §7.6, §8 IC_S3).
 *
 * No token (owner decision S-8): the reader signs in, or creates an account, with the invited
 * address, so the only URL here is the plain https://ebatt.ai/interview entry point — no query
 * string, no token, no question text. A1: the wording is versioned and pinned by
 * `invitation-email.test.ts`; it is never edited in place, because a confirmed gate would then
 * cover text nobody reviewed — new wording needs a new version AND a bump of the active
 * consent-text version, which un-confirms every gate. `invitation@2` is the approved G2-5 wording
 * (address source, 3-credit reward, postal address) and the default every new send uses;
 * `invitation@1` stays pinned and buildable. A8(c): a true return means Resend accepted
 * the message, never that it was delivered.
 *
 * Known limits this module does not close: the email promises neither a phone form nor withdrawal
 * (IC_S6/IC_S7 not shipped), and it names no duration (no measured figure exists).
 */
import { sendResendEmail } from "@/lib/comms/resend";
import type { ClaimedInvitation } from "./invitation-send";

/** The respondent entry point (PRD §7.5). No token, no query string. */
export const INTERVIEW_URL = "https://ebatt.ai/interview";

/** The published invitation wordings. A published version is never edited in place. */
export const INTERVIEW_INVITATION_WORDINGS = {
  "invitation@1": { version: "invitation@1", legalStatus: "draft" },
  "invitation@2": { version: "invitation@2", legalStatus: "approved" },
} as const;

export type InterviewInvitationVersion = keyof typeof INTERVIEW_INVITATION_WORDINGS;

/**
 * The wording every new send uses (G2-5, owner ruling 2026-12-02).
 * A1: to change so much as a comma, add a new version AND bump the active consent-text version.
 * D-1 (interview-fixes-2026-12, #2641): rendering an existing address as a link is MARKUP, not
 * wording, so it did not need a wording or consent bump.
 */
export const INTERVIEW_INVITATION_WORDING = INTERVIEW_INVITATION_WORDINGS["invitation@2"];

const ADDRESS_SOURCE_AND_REWARD =
  "We found your address on your company's public website. If you complete the interview, " +
  "we add 3 free report credits to your ebatt.ai account.";
const POSTAL_ADDRESS = "eBatt Limited, 2 Brookside, Nelson, Nelson 7010, New Zealand.";

export interface InterviewInvitationMessage {
  subject: string;
  text: string;
  html: string;
}

/** Structurally satisfied by SendContext: the send route's extra `sentBy` is allowed. */
export interface InvitationSender {
  apiKey: string | undefined;
  apiBase?: string;
  fromEmail: string;
}

const SUBJECT = "eBatt Limited: an invitation to answer some questions";

/** The five entities that may reach the HTML part (src/lib/orgs/invitation-email.ts:23-30). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The four sentences of invitation@1, greeting first; every version starts with them unchanged. */
function baseParagraphs(invitation: ClaimedInvitation): string[] {
  return [
    invitation.personName === null ? "Hello," : `Hello ${invitation.personName},`,
    "eBatt Limited, the company behind ebatt.ai, would like to ask you some questions about how " +
      "your business works with batteries, its suppliers and its customers. Your answers help us " +
      "decide what ebatt.ai should do. Taking part is optional.",
    `To start, open ${INTERVIEW_URL} and sign in, or create an account, with this email address.`,
    `If you create an account, confirm your email address and then open ${INTERVIEW_URL} again. ` +
      "The confirmation link may open in a different browser, which does not bring you back to the questions.",
  ];
}

/** The published paragraphs for one version; invitation@1 is byte-identical to the old text. */
function paragraphs(
  invitation: ClaimedInvitation, version: InterviewInvitationVersion,
): string[] {
  const base = baseParagraphs(invitation);
  return version === "invitation@1"
    ? base
    : [...base, ADDRESS_SOURCE_AND_REWARD, POSTAL_ADDRESS];
}

/** One paragraph as HTML: each INTERVIEW_URL is an anchor, every other segment is escaped. */
function paragraphHtml(part: string): string {
  const anchor = `<a href="${INTERVIEW_URL}">${INTERVIEW_URL}</a>`;
  return part.split(INTERVIEW_URL).map((segment) => escapeHtml(segment)).join(anchor);
}

/** Pure: the subject and both parts for one claimed invitation. Never logs address or name. */
export function buildInvitationMessage(
  invitation: ClaimedInvitation,
  version: InterviewInvitationVersion = INTERVIEW_INVITATION_WORDING.version,
): InterviewInvitationMessage {
  const parts = paragraphs(invitation, version);
  return {
    subject: SUBJECT,
    text: parts.join("\n\n"),
    html: parts.map((part) => `<p>${paragraphHtml(part)}</p>`).join(""),
  };
}

/**
 * Layer 2: a ClaimedInvitation is the only thing this accepts. Returns `sendResendEmail`'s boolean
 * unchanged; a missing key answers false before any fetch (the sender never throws).
 */
export async function sendInterviewInvitationEmail(
  invitation: ClaimedInvitation, sender: InvitationSender,
): Promise<boolean> {
  if (!sender.apiKey) return false;
  const message = buildInvitationMessage(invitation);
  return sendResendEmail({
    apiKey: sender.apiKey,
    apiBase: sender.apiBase,
    from: sender.fromEmail,
    to: invitation.email,
    subject: message.subject,
    text: message.text,
    html: message.html,
    idempotencyKey: `interview-invitation/${invitation.id}`,
  });
}
