/**
 * GET|POST /api/v1/admin/public-issues/[ref]/hide — the one-step hide link (EBATT-951, SPEC §4.5).
 * Browser-facing: every response is escaped HTML. GET never writes — a mail scanner follows the
 * link — and the confirmation form POSTs to this same path, which stores `hide`. The ref is
 * validated before authentication so a malformed ref is a 404 before any database read, and every
 * page (including the 404) escapes the ref. An operator session is required: an API-key caller is
 * refused because this surface is a browser page.
 */
import { NextRequest } from "next/server";
import type { AuthContext } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { getPublicIssue, hideLinkPath, setOperatorOverride } from "@/lib/public-issues/operator";
import { resolveAdminRequest, type OperatorRouteEnv } from "@/lib/public-issues/route-context";

export const dynamic = "force-dynamic";

const REF_PATTERN = /^[A-Za-z0-9-]{1,40}$/;
const ADMIN_PATH = "/admin-13";

/** Escape the five HTML-significant characters (SPEC §4.5). */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** One HTML shell for every status; `body` is caller-built from escaped values. */
function page(status: number, heading: string, body: string): Response {
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">` +
    `<meta name="robots" content="noindex"><title>${escapeHtml(heading)} - eBatt.ai</title></head>` +
    `<body><main><h1>${escapeHtml(heading)}</h1>${body}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex",
    },
  });
}

/** The 401 page carries a Continue link and a sign-in link that returns to this page. */
function authFailurePage(status: number, ref: string): Response {
  if (status === 401) {
    const path = hideLinkPath(ref);
    const login = `/auth/login?returnTo=${encodeURIComponent(path)}`;
    return page(
      401,
      "Sign in to hide this issue",
      `<p>Sign in to use this link.</p><p><a href="${escapeHtml(path)}">Continue</a></p>` +
        `<p><a href="${escapeHtml(login)}">Sign in</a></p>`,
    );
  }
  if (status === 403) {
    return page(403, "Not available", "<p>This link is limited to platform operator staff.</p>");
  }
  return page(status, "Temporarily unavailable", "<p>The service is temporarily unavailable.</p>");
}

interface HideTarget {
  env: OperatorRouteEnv;
  context: AuthContext;
  ref: string;
}

async function resolveHideRequest(
  request: NextRequest,
  params: Promise<{ ref: string }>,
  requestId: string,
): Promise<HideTarget | Response> {
  const { ref } = await params;
  if (!REF_PATTERN.test(ref)) {
    return page(404, "Unknown issue", `<p>No public issue matches ${escapeHtml(ref)}.</p>`);
  }
  const resolved = await resolveAdminRequest(request, requestId);
  if (resolved instanceof Response) return authFailurePage(resolved.status, ref);
  const authorization = requirePlatformRole(resolved.context, "admin");
  if (!authorization.authorized) return authFailurePage(403, ref);
  if (resolved.context.authMethod !== "session") return authFailurePage(403, ref);
  return { env: resolved.env, context: resolved.context, ref };
}

function logHideError(requestId: string, error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(JSON.stringify({ event: "public_issues_hide_error", requestId, error: message }));
}

function unknownIssue(ref: string): Response {
  return page(404, "Unknown issue", `<p>No public issue matches ${escapeHtml(ref)}.</p>`);
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ ref: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const target = await resolveHideRequest(request, params, requestId);
    if (target instanceof Response) return target;
    const issue = await getPublicIssue(target.env.DB, target.ref);
    if (issue === null) return unknownIssue(target.ref);
    return page(
      200,
      "Hide this issue",
      `<p>Reference: <strong>${escapeHtml(issue.ref)}</strong></p>` +
        `<p>Title: ${escapeHtml(issue.title_public)}</p>` +
        `<form method="post"><button type="submit">Hide issue</button></form>` +
        `<p><a href="${ADMIN_PATH}">Cancel</a></p>`,
    );
  } catch (error) {
    logHideError(requestId, error);
    return page(500, "Something went wrong", "<p>The issue could not be displayed.</p>");
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ ref: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const target = await resolveHideRequest(request, params, requestId);
    if (target instanceof Response) return target;
    const stored = await setOperatorOverride(target.env.DB, target.ref, "hide");
    if (!stored) return unknownIssue(target.ref);
    return page(
      200,
      "Hidden",
      `<p>${escapeHtml(target.ref)} is now hidden from the public issue log.</p>`,
    );
  } catch (error) {
    logHideError(requestId, error);
    return page(500, "Something went wrong", "<p>The issue could not be hidden.</p>");
  }
}
