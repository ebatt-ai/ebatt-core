/**
 * EBATT-349 Sprint 1 — shared auth-redirect assertion helper.
 *
 * On Next.js 15.5 App Router served through `@opennextjs/cloudflare`, a
 * `redirect()` raised from an async Server Component after streaming has begun
 * does NOT emit a raw HTTP 3xx. It emits HTTP 200 whose body carries the RSC
 * redirect digest (`NEXT_REDIRECT;replace;/auth/login?returnTo=…;307;`) plus a
 * `<meta http-equiv="refresh" …url=/auth/login…>` fallback. This is documented
 * as non-regressive and correct for this stack (CLAUDE.md:190, EBATT-321/322/326
 * as-built docs). Raw-HTTP probes (`maxRedirects: 0`) therefore see a 200, not a
 * 302/307, and a bare `expect([302, 307])` status assertion false-fails.
 *
 * This classifier accepts EITHER a raw 30x whose Location targets the login path,
 * OR the streaming-redirect 200 that carries the RSC digest / meta-refresh, and
 * rejects any 5xx (the never-500/503 safety property — the drawings-500 class
 * guard, #304). Sprint 2's additive raw-307 middleware is covered by the 30x
 * branch with no further test change.
 */
import type { APIResponse } from "@playwright/test"; // type-only ⇒ erased; safe to import under vitest (node)

const LOGIN_DEFAULT = "/auth/login";

export interface AuthRedirectResult {
  ok: boolean;
  reason: string;
}

/**
 * Pure classifier — no Playwright/runtime value imports, so vitest can unit-test
 * it. Accepts EITHER a raw 302/303/307/308 whose Location targets `/auth/login`,
 * OR a 200 whose body carries the App-Router streaming-redirect signal (RSC
 * `NEXT_REDIRECT` digest to `/auth/login`, or a `<meta http-equiv="refresh">`
 * whose url targets `/auth/login`). Rejects any 5xx (the never-500/503 safety
 * property) and a 200 with no redirect marker.
 */
export function classifyAuthRedirect(
  status: number,
  headers: Record<string, string>,
  bodyText: string,
  opts?: { loginPath?: string },
): AuthRedirectResult {
  const login = opts?.loginPath ?? LOGIN_DEFAULT;
  if (status >= 500) {
    return {
      ok: false,
      reason: `got ${status} — the never-500/503 safety property FAILED`,
    };
  }
  // (1) raw HTTP 30x with a Location header targeting the login path
  if (status === 302 || status === 307 || status === 308 || status === 303) {
    const loc = headers["location"] ?? "";
    return loc.includes(login)
      ? { ok: true, reason: `raw ${status} → ${loc}` }
      : {
          ok: false,
          reason: `${status} Location "${loc}" does not target ${login}`,
        };
  }
  // (2) App-Router streaming redirect: 200 whose body carries the RSC digest or a
  //     meta-refresh, both targeting the login path.
  if (status === 200) {
    const hasDigest =
      bodyText.includes("NEXT_REDIRECT") && bodyText.includes(login);
    const hasMetaRefresh =
      /http-equiv=["']?refresh/i.test(bodyText) && bodyText.includes(login);
    return hasDigest || hasMetaRefresh
      ? {
          ok: true,
          reason: `streaming-redirect 200 → ${login} (digest:${hasDigest} meta:${hasMetaRefresh})`,
        }
      : { ok: false, reason: `200 with no redirect signal targeting ${login}` };
  }
  return { ok: false, reason: `unexpected status ${status}` };
}

/**
 * Async Playwright wrapper: reads the response body, runs the pure classifier,
 * and throws a plain `Error` (NOT `@playwright/test`'s `expect` as a value) when
 * the response is not a valid auth-login redirect. Throwing an `Error` fails the
 * Playwright test identically while keeping the only Playwright import type-only,
 * so the module stays importable under the vitest (node) runner.
 */
export async function expectAuthLoginRedirect(
  res: APIResponse,
  opts?: { loginPath?: string },
): Promise<void> {
  const body = await res.text();
  const verdict = classifyAuthRedirect(res.status(), res.headers(), body, opts);
  if (!verdict.ok) {
    throw new Error(`expectAuthLoginRedirect: ${verdict.reason}`);
  }
}
