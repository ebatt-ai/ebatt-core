/**
 * POST /api/v1/feedback — Submit bug reports and feature suggestions.
 * Auth-gated, rate-limited (3/hr/user), creates GitHub Issue + R2 screenshot + admin email.
 */
import { NextRequest, NextResponse } from "next/server";
import { authenticateRequest, type AuthResult } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { FeedbackSubmissionSchema, type FeedbackSubmission } from "@/lib/feedback/schemas";
import { createGitHubIssue } from "@/lib/feedback/github-client";
import { publishSubmission } from "@/lib/feedback/publish";
import { uploadScreenshot } from "@/lib/feedback/screenshot-storage";
import { hideLinkPath } from "@/lib/public-issues/operator";

export const dynamic = "force-dynamic";

const RATE_LIMIT_WINDOW = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 3;
/** A7: the operator's hide link always points at the host where their session is valid. */
const CANONICAL_ORIGIN = "https://ebatt.ai";
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const record = rateLimitMap.get(userId);

  if (!record || now > record.resetTime) {
    rateLimitMap.set(userId, { count: 1, resetTime: now + RATE_LIMIT_WINDOW });
    return true;
  }

  if (record.count >= RATE_LIMIT_MAX) {
    return false;
  }

  record.count++;
  return true;
}

function generateFeedbackId(): string {
  const array = new Uint8Array(12);
  crypto.getRandomValues(array);
  return Array.from(array, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sendAdminNotification(
  type: string,
  title: string,
  category: string,
  priority: string,
  userEmail: string,
  pageUrl: string,
  issueUrl?: string,
  publicRef?: string | null,
  siteOrigin?: string,
): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return;

  const prefix = priority === "critical" || priority === "high"
    ? `[${priority.toUpperCase()}] `
    : "";
  const subject = `${prefix}${type === "bug" ? "Bug Report" : "Suggestion"}: ${title}`;

  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: "eBatt.ai <noreply@ebatt.ai>",
      to: "hello@ebatt.ai",
      subject,
      text: [
        `Type: ${type}`,
        `Priority: ${priority}`,
        `Category: ${category}`,
        `Page: ${pageUrl}`,
        `Reporter: ${userEmail}`,
        issueUrl ? `GitHub Issue: ${issueUrl}` : null,
        publicRef && siteOrigin
          ? `Hide from the public list: ${siteOrigin}${hideLinkPath(publicRef)}`
          : null,
        "",
        `Title: ${title}`,
      ]
        .filter(Boolean)
        .join("\n"),
    }),
  });
}

type AuthOutcome =
  | { ok: true; auth: Extract<AuthResult, { success: true }>; db: D1Database | null }
  | { ok: false; response: NextResponse };

type SubmissionOutcome =
  | { ok: true; data: FeedbackSubmission }
  | { ok: false; response: NextResponse };

async function resolveAuth(request: NextRequest): Promise<AuthOutcome> {
  const cfCtx = (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env?: { DB?: unknown } } | undefined;
  const db = (cfCtx?.env?.DB ?? null) as D1Database | null;
  const auth = await authenticateRequest(request, { DB: db } as { DB: D1Database });
  if (!auth.success) {
    return {
      ok: false,
      response: apiError("authentication_error", auth.error, { status: auth.status }),
    };
  }
  return { ok: true, auth, db };
}

async function resolveSubmission(request: NextRequest): Promise<SubmissionOutcome> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { ok: false, response: apiError("validation_error", "Invalid JSON payload") };
  }
  const parsed = FeedbackSubmissionSchema.safeParse(body);
  if (!parsed.success) {
    const messages = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    return {
      ok: false,
      response: apiError("validation_error", messages.join("; "), {
        details: { issues: parsed.error.issues },
      }),
    };
  }
  return { ok: true, data: parsed.data };
}

async function resolveScreenshot(
  data: FeedbackSubmission,
  feedbackId: string,
  origin: string,
): Promise<string | undefined> {
  if (!data.screenshotBase64) return undefined;
  const upload = await uploadScreenshot(data.screenshotBase64, feedbackId);
  if (!upload.success || !upload.key) return undefined;
  return `${origin}/api/v1/admin/feedback/screenshots/${feedbackId}`;
}

async function notifyOperator(
  data: FeedbackSubmission,
  userEmail: string,
  issueUrl: string | undefined,
  publicRef: string | null,
): Promise<void> {
  try {
    await sendAdminNotification(
      data.type, data.title, data.category, data.priority,
      userEmail, data.pageUrl, issueUrl, publicRef, CANONICAL_ORIGIN,
    );
  } catch (emailError) {
    console.error("[feedback] Admin notification failed:", emailError);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const resolved = await resolveAuth(request);
  if (!resolved.ok) return resolved.response;

  if (
    resolved.auth.context.role !== "super_admin" &&
    !checkRateLimit(resolved.auth.context.userId)
  ) {
    return apiError("rate_limit_exceeded", "Maximum 3 feedback submissions per hour.", {
      status: 429,
    });
  }

  const submission = await resolveSubmission(request);
  if (!submission.ok) return submission.response;
  const data = submission.data;

  const feedbackId = generateFeedbackId();
  const startTime = Date.now();
  const screenshotUrl = await resolveScreenshot(data, feedbackId, resolved.auth.tenant.corsOrigin);
  const issueResult = await createGitHubIssue(data, resolved.auth.context.email, screenshotUrl);
  const published = await publishSubmission(resolved.db, data, issueResult);
  await notifyOperator(
    data, resolved.auth.context.email, issueResult.issueUrl, published.publicRef,
  );

  return apiSuccess(
    {
      feedbackId,
      githubIssue: issueResult.success
        ? { number: issueResult.issueNumber, url: issueResult.issueUrl }
        : null,
      screenshotUploaded: !!screenshotUrl,
      publicRef: published.publicRef,
      listed: published.listed,
    },
    { standard: "feedback-v1", responseTimeMs: Date.now() - startTime },
  );
}

export async function GET(): Promise<NextResponse> {
  return apiError("validation_error", "Method not allowed", { status: 405 });
}
