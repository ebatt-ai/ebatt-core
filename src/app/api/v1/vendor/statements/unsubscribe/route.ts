/**
 * POST /api/v1/vendor/statements/unsubscribe — EBATT-885 Sprint 1.
 *
 * Session-less: the notice id in the already-sent email is the sole credential. A GET
 * never writes (mail scanners follow links); only this POST records the opt-out. Neither
 * statements switch gates the route, so a link in a sent email keeps working after either
 * is turned off. No response or log line carries an address, a vendor name or an id.
 */
import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api/response";
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";
import { recordOptOutByNotice } from "@/lib/statements/optouts";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

const IP_MAX = 30;
const IP_WINDOW_MS = 5 * 60 * 1000;

interface Env {
  DB: D1Database;
}

function resolveClientIp(request: NextRequest): string {
  const cfIp = request.headers.get("cf-connecting-ip");
  if (cfIp) return cfIp;
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "unknown";
}

export async function POST(request: NextRequest): Promise<Response> {
  // 1. Rate limit per IP before the body or the database is touched.
  const ip = resolveClientIp(request);
  const rl = checkRollingWindow("statement_unsubscribe_ip", ip, IP_MAX, IP_WINDOW_MS);
  if (!rl.allowed) {
    return apiError("rate_limit_exceeded", "Too many requests", { status: 429 });
  }
  recordHit("statement_unsubscribe_ip", ip);

  // 2. Workers binding through the opennextjs-cloudflare context.
  const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
  if (!env?.DB) {
    return apiError("internal_error", "Service unavailable", { status: 503 });
  }

  // 3. A malformed body is an invalid link, not a 400.
  const form = await request.formData().catch((): null => null);
  const raw = form?.get("n");
  const noticeId = typeof raw === "string" ? raw : "";

  // 4. Record, then log the result only (no notice id, IP, vendor or address).
  const result = await recordOptOutByNotice(env.DB, noticeId);
  console.log(JSON.stringify({ event: "statement_notice_optout", result }));

  const target =
    result === "invalid"
      ? "/vendor/statements/unsubscribe?invalid=1"
      : "/vendor/statements/unsubscribe?done=1";
  const response = NextResponse.redirect(new URL(target, request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
