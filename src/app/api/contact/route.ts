import { NextRequest, NextResponse } from "next/server";
import { ContactFormSchema } from "@/lib/lead-pipeline/schemas";
import { captureLeadAsync } from "@/lib/lead-pipeline/capture";
import { PLATFORM_CONFIG } from "@/lib/lead-pipeline/platformConfig";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { sendResendEmail } from "@/lib/comms/resend";
import { scheduleBackground } from "@/lib/schedule-background";

const CACHE_HEADERS = { "Cache-Control": "no-store" } as const;

const FROM_ADDRESS = "eBatt.ai <noreply@ebatt.ai>";
const DEFAULT_ADMIN_RECIPIENT = "hello@ebatt.ai";
const SUCCESS_MESSAGE = "Thank you for your message. We'll be in touch shortly.";
const NOT_RECORDED_ERROR = "We couldn't record your message. Please email contact@ebatt.ai directly.";

type ContactEnv = { RESEND_API_KEY?: string; CONTACT_ADMIN_RECIPIENT?: string };

const RATE_LIMIT_WINDOW = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5;
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(ip);

  if (!record || now > record.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW });
    return true;
  }

  if (record.count >= RATE_LIMIT_MAX) {
    return false;
  }

  record.count++;
  return true;
}

function isHighIntent(interest: string): boolean {
  return (PLATFORM_CONFIG.contactForm.highIntentInterests as readonly string[]).includes(interest);
}

/** Resend key from the Workers env, falling back to process.env (as crm-alert.ts does). */
function resolveResendApiKey(env: ContactEnv | null): string | undefined {
  return env?.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
}

/**
 * Email the visitor's message to the admin inbox — the only place the free-text
 * message is kept. Returns true only when Resend returned 2xx; false on a missing
 * key, a non-2xx response or a network error. Never throws.
 */
async function sendAdminNotification(
  name: string,
  email: string,
  interest: string,
  message: string,
  company?: string,
): Promise<boolean> {
  const env = getCloudflareEnv<ContactEnv>();
  const apiKey = resolveResendApiKey(env);
  if (!apiKey) return false;

  const adminTo =
    env?.CONTACT_ADMIN_RECIPIENT || process.env.CONTACT_ADMIN_RECIPIENT || DEFAULT_ADMIN_RECIPIENT;

  const isHigh = isHighIntent(interest);
  const subject = isHigh
    ? `[HIGH-INTENT] Contact from ${name} — ${interest}`
    : `Contact from ${name} — ${interest}`;

  return sendResendEmail({
    apiKey,
    from: FROM_ADDRESS,
    to: adminTo,
    subject,
    text: [
      `Name: ${name}`,
      `Email: ${email}`,
      company ? `Company: ${company}` : null,
      `Interest: ${interest}`,
      isHigh ? "** HIGH-INTENT LEAD **" : null,
      "",
      "Message:",
      message,
    ]
      .filter(Boolean)
      .join("\n"),
  });
}

/** Confirmation to the visitor. Same return contract as sendAdminNotification. */
async function sendRequesterConfirmation(
  name: string,
  email: string,
  interest: string,
  message: string,
): Promise<boolean> {
  const apiKey = resolveResendApiKey(getCloudflareEnv<ContactEnv>());
  if (!apiKey) return false;

  return sendResendEmail({
    apiKey,
    from: FROM_ADDRESS,
    to: email,
    subject: `We received your message about ${interest}`,
    text: [
      `Hi ${name},`,
      "",
      `Thanks for reaching out about ${interest}. Someone from eBatt.ai will reach out within 2 business days.`,
      "",
      "For your records, the message you sent:",
      "",
      message,
    ].join("\n"),
  });
}

/**
 * Contact form submission. Owner decision 23 (5 Oct 2026): the route returns
 * 200 only when at least one durable record of the message succeeded — the CRM
 * Lead was written, or Resend accepted the (awaited) admin email. When neither
 * did, it returns 502 and tells the visitor to email contact@ebatt.ai directly.
 * The requester confirmation is sent only on the success path, via
 * scheduleBackground so it survives the response.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const ip = request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? "unknown";

  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { success: false, error: "Too many requests. Please try again later." },
      { status: 429, headers: CACHE_HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON payload" },
      { status: 400, headers: CACHE_HEADERS },
    );
  }

  const parsed = ContactFormSchema.safeParse(body);
  if (!parsed.success) {
    const messages = parsed.error.issues.map((i) => i.message);
    return NextResponse.json(
      { success: false, error: messages.join(", ") },
      { status: 400, headers: CACHE_HEADERS },
    );
  }

  const data = parsed.data;

  const highIntent = isHighIntent(data.interest);

  // Decision 23: both durable-record attempts run concurrently; latency = max, not sum.
  const [pipelineResult, adminEmailSent] = await Promise.all([
    // Capture as lead — maps contact form fields to lead pipeline
    captureLeadAsync(
      {
        email: data.email,
        fullName: data.name,
        company: data.company,
        calculatorType: "ieee-485", // Default — contact form isn't calculator-specific
        // OD-1: the contact form has no news box. `consent` is required by the schema's
        // output type, and the truthful value is false; `reportOnly` also forces it.
        consent: false,
        sourceType: "contact_form",
        leadStage: highIntent ? "MQL" : "New",
      },
      { reportOnly: true },
    ),
    sendAdminNotification(data.name, data.email, data.interest, data.message, data.company),
  ]);

  const crmLeadWritten = pipelineResult.erpnext.success;
  if (!crmLeadWritten && !adminEmailSent) {
    return NextResponse.json(
      { success: false, error: NOT_RECORDED_ERROR },
      { status: 502, headers: CACHE_HEADERS },
    );
  }
  if (!adminEmailSent) {
    // PII-free: event name only. The Lead exists but the message text was not delivered.
    console.warn(JSON.stringify({ event: "contact_admin_email_failed" }));
  }

  scheduleBackground(
    sendRequesterConfirmation(data.name, data.email, data.interest, data.message),
    "contact_confirmation_waituntil_failed",
  );

  return NextResponse.json(
    {
      success: true,
      message: SUCCESS_MESSAGE,
      pipeline: {
        erpnext: pipelineResult.erpnext.success,
        listmonk: pipelineResult.listmonk.success,
        webhook: pipelineResult.webhook.success,
      },
    },
    { headers: CACHE_HEADERS },
  );
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed" },
    { status: 405, headers: CACHE_HEADERS },
  );
}
