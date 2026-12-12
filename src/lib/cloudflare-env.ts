/**
 * Centralized Cloudflare Workers environment binding access.
 *
 * Replaces the per-route `getEnv()` pattern and adds dev-mode detection
 * so API routes can return informative errors when bindings are absent.
 */

/**
 * Retrieve Cloudflare Workers environment bindings.
 * Returns null when running outside of the Cloudflare runtime (e.g., `next dev`).
 */
export function getCloudflareEnv<T = Record<string, unknown>>(): T | null {
  const ctx = (globalThis as Record<string | symbol, unknown>)[
    Symbol.for('__cloudflare-context__')
  ] as { env?: T } | undefined;
  return ctx?.env ?? null;
}

/**
 * True when running under standard Next.js dev server (no Cloudflare bindings).
 */
export function isLocalDev(): boolean {
  return (
    process.env.NODE_ENV === 'development' &&
    getCloudflareEnv() === null
  );
}

/**
 * Dev-mode error message for API routes that require Cloudflare bindings.
 */
export const DEV_MODE_MESSAGE =
  'This API requires Cloudflare Workers bindings. Use `npm run dev:cf` instead of `npm run dev`.';
