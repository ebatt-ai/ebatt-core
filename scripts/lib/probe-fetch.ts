/**
 * Bounded fetch for the runtime-verification probes (EBATT-397, #557).
 *
 * Node's built-in `fetch` has a ~300 s headers timeout and NO body timeout, so a
 * stalled Workers preview hangs a probe until the job-level limit kills it with no
 * usable diagnostic. `probeFetch` puts connect + headers + body under one
 * `AbortSignal` window and fails with a message that names the probe and #557.
 *
 * `undici` is not a declared dependency and Node's `fetch` uses an internal copy a
 * userland `setGlobalDispatcher` cannot reach, so the bound has to be per call.
 */

import { SYNTHETIC_HEADER } from "../../src/lib/usage/synthetic";

/** Buffered response. The body is read INSIDE the timeout window (see SPEC §4.2). */
export interface ProbeResponse {
  status: number;
  headers: Headers;
  /** Full body, already buffered. Callers `JSON.parse` this; they never re-read a stream. */
  text: string;
  /**
   * Wire byte count of the body — `arrayBuffer().byteLength`, NOT `text.length`.
   * The two diverge on any non-ASCII body: a UTF-8 BOM costs 3 bytes and 0
   * characters, and a binary run decodes to `U+FFFD` at no fixed ratio. Probes
   * asserting "the file actually came back" (EBATT-333 §8.A#2/#4) need the wire
   * count; publishing a character count under a `bytes=` label would misreport
   * the effect being claimed.
   *
   * Note: Node's `fetch` transparently decodes `content-encoding`, so on a
   * compressed response this is the decoded body length, not the compressed
   * octet count on the socket.
   */
  bytes: number;
  /**
   * The exact body octets, from the same single read as `text` and `bytes`
   * (`rawBody.byteLength === bytes`). For binary assets `text` is lossy (invalid
   * UTF-8 decodes to U+FFFD), so a probe pinning a hash or a magic number over
   * a binary file reads this view instead of re-fetching with a bare `fetch`.
   */
  rawBody: Uint8Array;
}

export interface ProbeFetchOptions {
  /** Per-attempt ceiling covering connect + headers + body. Default DEFAULT_TIMEOUT_MS. */
  timeoutMs?: number;
  /**
   * Transport-failure retries. Default 0.
   * MUST stay 0 for any non-idempotent request — see SPEC §4.3.
   */
  retries?: number;
  /** Human label used in the thrown message so a CI log names the probe. */
  label?: string;
  /**
   * Send `x-ebatt-synthetic: 1` (default true). Set false only for a leg that
   * must prove unmarked traffic, such as the CM_S3 control POST.
   */
  synthetic?: boolean;
}

/** Value used when PROBE_TIMEOUT_MS is absent or unusable. */
export const FALLBACK_TIMEOUT_MS = 20_000;

/**
 * Defensive parse of PROBE_TIMEOUT_MS. An empty or non-numeric value must NOT collapse
 * to 0 ms: `Number("")` is 0 — the normal result of an unset-but-declared `env:` key in
 * a GitHub Actions step — and `setTimeout(abort, 0)` would abort every probe on the next
 * tick, reddening the required check with the very "preview stall" message this helper
 * exists to make trustworthy. Exported so it is unit-testable without module reset.
 */
export function resolveTimeoutMs(raw: string | undefined): number {
  if (raw === undefined) return FALLBACK_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : FALLBACK_TIMEOUT_MS;
}

/** Default 20 000 ms; override per-run with PROBE_TIMEOUT_MS. */
export const DEFAULT_TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);

/** Fixed 500 ms linear backoff between retry attempts. */
export const RETRY_BACKOFF_MS = 500;

/**
 * Every probe request opens its own connection and asks the server to close it
 * (ebatt#1029). Node's `fetch` pools keep-alive sockets; when the local workerd
 * preview closes an idle one just as the next probe request is written to it,
 * the request dies `fetch failed … SocketError: other side closed`
 * (UND_ERR_SOCKET) — measured on legs 0100 and 0750 in 3 of 4 runs on the
 * self-hosted runners, never on GitHub-hosted ones. Retrying is not an option
 * for mutating probes (SPEC §4.3), so the race is removed instead: with no
 * reuse there is no stale socket to write to. A caller's own `connection`
 * header wins.
 */
export function withConnectionClose(headers: HeadersInit | undefined): Headers {
  const h = new Headers(headers);
  if (!h.has("connection")) h.set("connection", "close");
  return h;
}

/**
 * Fetch `url` with a hard per-attempt deadline, returning a fully buffered response.
 *
 * Retries fire only on transport failure (abort/timeout, ECONNREFUSED, ECONNRESET);
 * an HTTP response — including a 500 — is returned as-is and never retried, because a
 * retry of a mutating probe corrupts the acceptance job's order-dependent fixtures
 * (SPEC §4.3).
 */
export async function probeFetch(
  url: string,
  init: RequestInit = {},
  opts: ProbeFetchOptions = {},
): Promise<ProbeResponse> {
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retries = opts.retries ?? 0;
  const label = opts.label ?? `${init.method ?? "GET"} ${url}`;
  let lastErr: unknown;

  // Computed once, outside the retry loop: every attempt sends the same headers.
  // An explicit caller value wins; `synthetic: false` is the control-request opt-out.
  const headers = withConnectionClose(init.headers);
  if (opts.synthetic === false) headers.delete(SYNTHETIC_HEADER);
  else if (!headers.has(SYNTHETIC_HEADER)) headers.set(SYNTHETIC_HEADER, "1");

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        headers,
        signal: controller.signal,
      });
      // Buffer INSIDE the armed window — see SPEC §4.2. Returning `res` here
      // would leave the body read unbounded and silently restore the 300 s hang.
      // ONE read, two views (EBATT-398): `arrayBuffer()` is the only body accessor
      // that preserves the wire byte count, and `text` is decoded from that same
      // buffer, so the body is still consumed exactly once and `bytes` can never
      // disagree with `text` about which response it describes.
      const buf = await res.arrayBuffer();
      const text = new TextDecoder().decode(buf);
      return { status: res.status, headers: res.headers, text, bytes: buf.byteLength, rawBody: new Uint8Array(buf) };
    } catch (err) {
      lastErr = controller.signal.aborted
        ? new Error(
            `${label}: no response within ${timeoutMs} ms ` +
              `(attempt ${attempt + 1}/${retries + 1}) — preview stall signature (#557)`,
          )
        : err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, RETRY_BACKOFF_MS * (attempt + 1)));
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
