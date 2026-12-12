/**
 * Secure PDF Download API
 *
 * Route: GET /api/download/[token]
 *
 * Verifies HMAC-signed download tokens and streams PDFs from R2.
 * Includes per-isolate rate limiting (see limitation note below).
 */

import { NextRequest, NextResponse } from "next/server";
import { verifyDownloadToken, getPDFStream } from "@/lib/delivery/pdf-storage";

// ── HTML Error Pages ────────────────────────────────────────────────────
//
// Generate user-friendly HTML error pages for email download links
// Browsers handle HTML responses properly vs JSON which causes navigation issues
function generateErrorPage(
  title: string,
  message: string,
  supportAction?: string,
): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${title} - eBatt.ai</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      margin: 0;
      padding: 0;
      background: linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%);
      color: #f1f5f9;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .container {
      max-width: 500px;
      text-align: center;
      padding: 2rem;
      background: rgba(15, 23, 42, 0.8);
      border-radius: 12px;
      border: 1px solid #334155;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.1);
    }
    .logo {
      display: inline-block;
      width: 48px;
      height: 48px;
      background: linear-gradient(135deg, #3b82f6, #1d4ed8);
      border-radius: 8px;
      margin-bottom: 1rem;
      font-weight: bold;
      font-size: 24px;
      color: white;
      line-height: 48px;
    }
    h1 { color: #ef4444; margin-bottom: 1rem; font-size: 1.5rem; }
    p { color: #94a3b8; line-height: 1.6; margin-bottom: 1.5rem; }
    .action {
      display: inline-block;
      background: #3b82f6;
      color: white;
      padding: 12px 24px;
      text-decoration: none;
      border-radius: 6px;
      font-weight: 500;
      transition: background 0.2s;
      margin: 0.5rem;
    }
    .action:hover { background: #2563eb; }
    .secondary {
      background: #475569;
      color: #f1f5f9;
    }
    .secondary:hover { background: #64748b; }
  </style>
</head>
<body>
  <div class="container">
    <div class="logo">e</div>
    <h1>${title}</h1>
    <p>${message}</p>
    ${supportAction ? `<a href="mailto:support@ebatt.ai" class="action">${supportAction}</a>` : ""}
    <a href="https://ebatt.ai/tools" class="action secondary">Return to Calculator</a>
  </div>
</body>
</html>`;
}

// ── Rate Limiting ────────────────────────────────────────────────────
//
// LIMITATION: CloudFlare Workers are stateless across isolates.
// This in-memory Map only tracks requests within a single isolate's
// lifetime. For production-grade rate limiting, use:
//   - CloudFlare Rate Limiting Rules (recommended, zero code)
//   - Workers KV with atomic counters
//   - D1 database
//
// The per-isolate approach still provides meaningful protection against
// rapid sequential requests within a single connection.

const RATE_LIMIT = {
  MAX_PER_IP: 10, // per hour per IP
  WINDOW_MS: 60 * 60 * 1000, // 1 hour
  MAX_ENTRIES: 1000, // trigger cleanup when Map exceeds this
};

const ipAttempts = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const record = ipAttempts.get(ip);

  if (!record || now > record.resetAt) {
    ipAttempts.set(ip, { count: 1, resetAt: now + RATE_LIMIT.WINDOW_MS });

    // Sweep expired entries when Map grows large
    if (ipAttempts.size > RATE_LIMIT.MAX_ENTRIES) {
      for (const [key, val] of ipAttempts) {
        if (now > val.resetAt) ipAttempts.delete(key);
      }
    }

    return false;
  }

  record.count++;
  return record.count > RATE_LIMIT.MAX_PER_IP;
}

// ── Helpers ──────────────────────────────────────────────────────────

function getClientIP(request: NextRequest): string {
  return (
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    request.headers.get("X-Real-IP") ||
    "unknown"
  );
}

// ── GET Handler ──────────────────────────────────────────────────────

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  const clientIP = getClientIP(request);
  const { token } = await params;

  // Rate limit
  if (isRateLimited(clientIP)) {
    const errorPage = generateErrorPage(
      "Too Many Requests",
      "You've made too many download attempts. Please wait an hour before trying again. If you continue to have issues, please contact support.",
      "Contact Support",
    );
    return new NextResponse(errorPage, {
      status: 429,
      headers: {
        "Content-Type": "text/html",
        "Retry-After": "3600",
      },
    });
  }

  // Validate token param
  if (!token) {
    const errorPage = generateErrorPage(
      "Invalid Download Link",
      "This download link appears to be incomplete or malformed. Please check your email for the correct link, or contact support for assistance.",
      "Contact Support",
    );
    return new NextResponse(errorPage, {
      status: 400,
      headers: { "Content-Type": "text/html" },
    });
  }

  // Verify HMAC token
  const verification = verifyDownloadToken(token);
  if (!verification.isValid) {
    const errorPage = generateErrorPage(
      "Download Link Expired",
      "This download link has expired or is invalid. Links are valid for 30 days from purchase. Please contact support for a new download link.",
      "Contact Support",
    );
    return new NextResponse(errorPage, {
      status: 401,
      headers: { "Content-Type": "text/html" },
    });
  }

  // Stream PDF from R2
  try {
    const pdfData = await getPDFStream(verification.fileKey);
    if (!pdfData) {
      const errorPage = generateErrorPage(
        "File Not Found",
        "Your PDF report could not be found on our servers. This may be a temporary issue. Please try again in a few minutes, or contact support if the problem persists.",
        "Contact Support",
      );
      return new NextResponse(errorPage, {
        status: 404,
        headers: { "Content-Type": "text/html" },
      });
    }

    const date = new Date().toISOString().split("T")[0];
    const filename = `ebatt-report-${date}.pdf`;

    return new NextResponse(pdfData.stream, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": pdfData.size.toString(),
        "Cache-Control": "private, no-cache, no-store, must-revalidate",
      },
    });
  } catch (_error) {
    const errorPage = generateErrorPage(
      "Server Error",
      "We're experiencing technical difficulties processing your download. Please try again in a few minutes. If the problem continues, please contact our support team.",
      "Contact Support",
    );
    return new NextResponse(errorPage, {
      status: 500,
      headers: { "Content-Type": "text/html" },
    });
  }
}

// ── Method Guards ────────────────────────────────────────────────────

export async function POST() {
  return NextResponse.json(
    { error: "Method not allowed" },
    { status: 405, headers: { Allow: "GET" } },
  );
}
