/**
 * Same-origin open-redirect guard (CWE-601) for the `returnTo` deep-link.
 *
 * Extracted from CreditsPageClient.tsx by EBATT-BUGFIX-726 (#726) so the auth
 * magic-link flow (signup/login/verify) and the credits page share one guard.
 * Body unchanged from the EBATT-338 original.
 *
 * Accepts only a single-leading-slash relative path, then resolves it against a
 * throwaway base origin with the WHATWG `URL` parser and confirms the result is
 * still same-origin. Resolve-and-verify is what makes this robust: the `URL`
 * parser mirrors exactly how the browser resolves the rendered `href` at
 * navigation time — including stripping ASCII tab/newline/CR — so a control-char
 * payload like `/\t/evil.com` (which the browser would collapse to the
 * protocol-relative `//evil.com`) resolves off-origin here and is rejected.
 * Prefix-scanning (`!startsWith("//")`) alone missed this because char[1] is the
 * tab, not a slash. Protocol-relative (`//host`), backslash-protocol-relative
 * (`/\host` — the parser normalises `\`→`/`), and absolute (`https://…`) forms
 * are rejected the same way.
 */
export function isSafeReturnTo(v: string): boolean {
  if (!v.startsWith("/")) return false;
  try {
    const base = "https://x.invalid";
    return new URL(v, base).origin === base;
  } catch {
    return false;
  }
}

/**
 * Resolve a stored/incoming `returnTo` to a navigable path: the value itself when
 * it passes `isSafeReturnTo`, otherwise `fallback`. Null/undefined/empty → fallback.
 * Used at the navigation sites so an unsafe value can never reach `router.push`.
 */
export function safeReturnTo(
  v: string | null | undefined,
  fallback: string,
): string {
  return v && isSafeReturnTo(v) ? v : fallback;
}
