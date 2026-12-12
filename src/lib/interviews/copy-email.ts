/**
 * The copy@2 email (EBATT-851, programme consent-v2-2026-12 item C3; wording bumped by EBATT-877).
 * The second sanctioned interview email module: it and invitation-email.ts are the only modules
 * under src/lib/interviews/ that may reach the Resend sender (invitation-send-architecture.test.ts).
 * The wording is versioned (copy@2) and pinned by copy-email.test.ts; a change needs a new version.
 * copy@1 was introduced by EBATT-851 and copy@2 by EBATT-877 (the wording moved; the sender, subject
 * and idempotency key did not). A failed send never throws and never blocks the completion; the
 * outcome is persisted by markCopyEmailOutcome so the completed screen tells the truth after a reload.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { sendResendEmail } from "@/lib/comms/resend";
import type { CopyGuideSection, InterviewCopyContent } from "./copy-content";
import { markCopyEmailOutcome, type CopyEmailOutcome } from "./response-queries";

export const INTERVIEW_COPY_WORDING = { version: "copy@2" } as const;

export interface InterviewCopyMessage { subject: string; text: string; html: string }

/** Structurally satisfied by the route env; apiBase is the e2e capture server's loopback origin. */
export interface CopyEmailSender {
  apiKey: string | undefined;
  apiBase?: string;
  fromEmail: string;
}

const SUBJECT = "Your eBatt Limited interview: a copy of your answers";

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function guideParagraphs(guide: CopyGuideSection, heading: string | null): string[] {
  return [
    ...(heading === null ? [] : [heading]),
    ...guide.lines.map((line) => `Q: ${line.question}\nA: ${line.answer}`),
  ];
}

/** Pure: the subject and both parts for one submission. Never logs address or answer text. */
export function buildInterviewCopyMessage(content: InterviewCopyContent): InterviewCopyMessage {
  const parts: string[] = [
    content.recipientName === null ? "Hello," : `Hello ${content.recipientName},`,
    "Thank you for taking part in the eBatt Limited interview. This is the copy of your questions "
      + "and answers that we told you we would email.",
  ];
  const severalGuides = content.guides.length > 1;
  content.guides.forEach((guide, index) => {
    parts.push(...guideParagraphs(guide, severalGuides ? `Part ${index + 1}` : null));
  });
  if (content.fileNames.length > 0) {
    parts.push(`Files you uploaded: ${content.fileNames.join(", ")}.`);
  }
  if (content.noticeSections !== null && content.noticeSections.length > 0) {
    parts.push("The consent notice you accepted:");
    for (const section of content.noticeSections) parts.push(`${section.heading} ${section.body}`);
  }
  parts.push("If you did not take part in this interview, or you have any questions about this "
    + "email, write to hello@ebatt.ai.");
  return {
    subject: SUBJECT,
    text: parts.join("\n\n"),
    html: parts.map((part) => `<p>${escapeHtml(part).split("\n").join("<br>")}</p>`).join(""),
  };
}

export interface DeliverCopyInput {
  respondentId: string;
  to: string;
  content: InterviewCopyContent;
}

/** Send, then persist; never throws. Returns "sent" only when Resend accepted. */
export async function deliverInterviewCopy(
  db: D1Database, input: DeliverCopyInput, sender: CopyEmailSender,
): Promise<CopyEmailOutcome["status"]> {
  let status: CopyEmailOutcome["status"] = "failed";
  if (input.to !== "") {
    try {
      const message = buildInterviewCopyMessage(input.content);
      const accepted = await sendResendEmail({
        apiKey: sender.apiKey ?? "", apiBase: sender.apiBase, from: sender.fromEmail,
        to: input.to, subject: message.subject, text: message.text, html: message.html,
        idempotencyKey: `interview-copy/${input.respondentId}`,
      });
      status = accepted ? "sent" : "failed";
    } catch (error) {
      void error;
      status = "failed";
    }
  }
  try {
    await markCopyEmailOutcome(db, input.respondentId, {
      status, address: input.to === "" ? null : input.to,
    });
  } catch (error) {
    void error;
    console.error(JSON.stringify({ event: "interview_copy_persist_failed", respondentId: input.respondentId }));
  }
  if (status === "failed") {
    console.error(JSON.stringify({ event: "interview_copy_email_failed", respondentId: input.respondentId }));
  }
  return status;
}
