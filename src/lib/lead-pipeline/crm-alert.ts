/**
 * CRM write-failure alert (EBATT-591, #1385).
 *
 * When captureLeadAsync could not write a lead to the CRM the visitor still
 * sees success (the submission was received), so a human must be told. One
 * plain-text email on the Resend admin channel the contact route already uses
 * (src/app/api/contact/route.ts sendAdminNotification: RESEND_API_KEY, and
 * CONTACT_ADMIN_RECIPIENT falling back to hello@ebatt.ai).
 *
 * The email may carry the lead's details — the contact admin email already
 * does. Logs may not: the one console call here carries only an event name and
 * an error class, never PII.
 *
 * Never throws and never delays the caller. The send goes to the Workers
 * execution context's waitUntil when present (Workers drop un-awaited work
 * after the response), otherwise fire-and-forget.
 */
import { getCloudflareEnv } from "../cloudflare-env";
import { sendResendEmail } from "../comms/resend";
import { scheduleBackground } from "../schedule-background";
import { leadCrmLabel, resolveLeadCrmTarget, type LeadCrmTarget } from "./crm-target";
import { PLATFORM_CONFIG } from "./platformConfig";
import type { LeadCaptureInput } from "./schemas";

/** "CRM write failed — lead not saved to ERPNext" on the ERPNext target (unchanged). */
export function crmFailureSubject(target: LeadCrmTarget = resolveLeadCrmTarget()): string {
  return `CRM write failed — lead not saved to ${leadCrmLabel(target)}`;
}

const DEFAULT_ADMIN_RECIPIENT = "hello@ebatt.ai";

type AlertEnv = { RESEND_API_KEY?: string; CONTACT_ADMIN_RECIPIENT?: string };

/** Builds and sends the alert. sendResendEmail is reached with no await before it. */
async function sendCrmFailureAlert(data: LeadCaptureInput, detail: string): Promise<boolean> {
  const env = getCloudflareEnv<AlertEnv>();
  const apiKey = env?.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  const target = resolveLeadCrmTarget();
  const label = leadCrmLabel(target);

  return sendResendEmail({
    apiKey,
    from: PLATFORM_CONFIG.fromEmail,
    to: env?.CONTACT_ADMIN_RECIPIENT || process.env.CONTACT_ADMIN_RECIPIENT || DEFAULT_ADMIN_RECIPIENT,
    subject: crmFailureSubject(target),
    text: [
      `This lead was NOT saved to ${label}. The visitor was shown a success message.`,
      `Enter it in the CRM by hand, then check the ${label} integration.`,
      "",
      `${target === "frappe-crm" ? "CRM" : "ERPNext"} error: ${detail}`,
      `Source: ${data.sourceType ?? "calculator_export"} (${data.calculatorType})`,
      `Lead stage: ${data.leadStage ?? "New"}`,
      "",
      `Name: ${data.fullName}`,
      `Email: ${data.email}`,
      data.company ? `Company: ${data.company}` : null,
      data.projectName ? `Project: ${data.projectName}` : null,
      `Marketing consent: ${data.consent ? "yes" : "no"}`,
    ]
      .filter((line) => line !== null)
      .join("\n"),
  });
}

/** Tell a human that `data` was not written to the CRM. Returns immediately. */
export function alertCrmWriteFailure(data: LeadCaptureInput, detail: string): void {
  scheduleBackground(sendCrmFailureAlert(data, detail), "crm_alert_waituntil_failed");
}
