/**
 * EBATT-317 Sprint 2 — serial reviewer-document mirror for Atlas→Catalog promotion.
 *
 * `mirrorDocuments` fetches reviewer-selected URLs and streams the bytes into
 * content-addressed R2 via the deployed `uploadAndFinalize` helper. It processes
 * candidates SERIALLY (peak isolate memory = one in-flight doc) and THROWS NOTHING:
 * each candidate → `MirrorSuccess | MirrorFailure`, so the Sprint 5 route can 422
 * naming exactly which refs failed while writing nothing to D1.
 *
 * `mode:"mirror"` hardening (NORMATIVE — every item tested): (1) https-only;
 * (2) reject URL credentials; (3) reject own-zone hosts (`ebatt.ai`, `*.ebatt.ai`,
 * `*.workers.dev`) + private/loopback/link-local IP literals — IPv4
 * `0/8,10/8,127/8,169.254/16,172.16/12,192.168/16` and bracketed IPv6 `::1`,`::`,
 * `fc00::/7`,`fe80::/10`,`::ffff:<private-v4>`; (4) `redirect:"manual"` — ANY non-2xx
 * (incl. a 3xx and the status-0 opaqueredirect) is a failure, not followed;
 * (5) `AbortController` 10_000 ms/doc; (6) stream-read with a running byte cap,
 * aborting past `MAX_UPLOAD_BYTES` (50 MB, storage.ts — helper does NOT self-enforce;
 * `Content-Length` is NOT trusted); (7) content-type allowlist `application/pdf` |
 * `application/octet-stream` (`text/html`/missing → failure); (8) on success buffer →
 * `uploadAndFinalize` (head-dedup inside the helper). `mode:"link_only"` short-circuits:
 * no fetch, `r2Key/sha256/sizeBytes/mimeType` all `null` (source_url stored, not fetched).
 *
 * DARK this sprint: only its own test imports it until the Sprint 5 route wires
 * gates→mirror→writer→flip→bump. Interface transcribed verbatim from SPEC.md §4.
 *
 * SSRF hardening notes (super_admin-only sink; Sprint 5 route is the first caller):
 *   - FIXED this sprint (R5): the `::ffff:<private-v4>` IPv4-mapped-IPv6 bypass —
 *     WHATWG serializes `[::ffff:127.0.0.1]` to the hex form `::ffff:7f00:1`, which
 *     `ipv4FromMappedHex` now decodes back to a dotted quad before the private-IP
 *     block (the old dotted-only branch never matched the hex serialization).
 *   - Residual (below-gate, flag-forward): exotic IPv4 encodings (octal, decimal,
 *     hex) are canonicalized to a dotted quad by WHATWG URL normalization before
 *     `assertSafeUrl` reads `hostname`, so they are already blocked; DNS-rebinding
 *     (a public hostname resolving to a private IP) stays architecturally
 *     unmitigated on Workers (no resolve-and-pin primitive) — a route-level egress
 *     allowlist or CF SSRF controls are the mitigation, out of scope for this leaf.
 */
import type { R2Bucket } from "@/lib/cloudflare-types";
import { uploadAndFinalize, MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";

/** Per-doc fetch/download budget (connect + full body). */
const FETCH_TIMEOUT_MS = 10_000;
/** Content-type allowlist (media type only, lowercased). */
const ALLOWED_MEDIA_TYPES: readonly string[] = ["application/pdf", "application/octet-stream"];

export interface MirrorCandidate {
  ref: string; // atlas certificate_id, or the literal "product_datasheet"
  mode: "mirror" | "link_only";
  url: string; // resolved: cert.document_url ?? citation.source_url ?? product.source_url
  documentType: string; // per the NORMATIVE mapping table (§2)
  certStandard: string | null;
  title: string | null;
  issuer: string | null;
  issuedDate: string | null;
  expiresDate: string | null;
  atlasCertificateId: string | null;
  atlasCitationId: string | null;
  scope: "battery" | "manufacturer"; // cert.product_id NULL => manufacturer
}
export interface MirrorSuccess {
  candidate: MirrorCandidate;
  r2Key: string | null;
  sha256: string | null;
  sizeBytes: number | null;
  mimeType: string | null;
}
export interface MirrorFailure {
  candidate: MirrorCandidate;
  error: string;
}

/** Numeric range check for a validated IPv4 dotted-quad host (guard 3). */
function isBlockedIpv4(host: string): boolean {
  const [a, b] = host.split(".").map(Number);
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  return false;
}

/** Standard dotted-quad shape test (four 0–255 octets). */
function isIpv4Literal(host: string): boolean {
  const parts = host.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}

/**
 * Decode the `h:h` hex tail of an `::ffff:`-prefixed IPv4-mapped IPv6 to a dotted
 * quad (EBATT-317 Sprint 5, R5 fix). WHATWG serializes `[::ffff:127.0.0.1]` to the
 * hex form `::ffff:7f00:1`, so the dotted-form guard above never sees it — decode
 * the two trailing 16-bit hex groups back to 4 octets. Returns null if the tail is
 * not exactly two hex groups.
 */
function ipv4FromMappedHex(tail: string): string | null {
  const groups = tail.split(":");
  if (groups.length !== 2) return null;
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return null;
  const hi = parseInt(groups[0], 16);
  const lo = parseInt(groups[1], 16);
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

/** Private/loopback/link-local test for the inner (unbracketed) IPv6 literal (guard 3). */
function isBlockedIpv6(inner: string): boolean {
  const a = inner.toLowerCase();
  if (a === "::1" || a === "::") return true; // loopback / unspecified
  if (a.startsWith("::ffff:")) {
    const mapped = a.slice("::ffff:".length);
    if (isIpv4Literal(mapped)) return isBlockedIpv4(mapped); // dotted IPv4-mapped form
    const decoded = ipv4FromMappedHex(mapped); // hex-serialized form (::ffff:7f00:1)
    if (decoded !== null && isBlockedIpv4(decoded)) return true;
  }
  const first = a.split(":")[0];
  if (first.startsWith("fc") || first.startsWith("fd")) return true; // fc00::/7 unique-local
  if (/^fe[89ab]/.test(first)) return true; // fe80::/10 link-local
  return false;
}

/** Own-zone hostnames + private/loopback/link-local IP literals (guard 3, §4-Detail). */
function isBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "ebatt.ai" || host.endsWith(".ebatt.ai") || host.endsWith(".workers.dev")) {
    return true; // own zone (incl. deployed preview host)
  }
  if (host.startsWith("[") && host.endsWith("]")) return isBlockedIpv6(host.slice(1, -1));
  if (isIpv4Literal(host)) return isBlockedIpv4(host);
  return false;
}

/** Guards 1–3: parse + https-only + no-credentials + not-blocked-host. Throws on any violation. */
function assertSafeUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`invalid URL: ${rawUrl}`);
  }
  if (parsed.protocol !== "https:") throw new Error(`non-https URL rejected: ${parsed.protocol}`);
  if (parsed.username !== "" || parsed.password !== "") throw new Error("URL credentials rejected");
  if (isBlockedHost(parsed.hostname)) throw new Error(`blocked host rejected: ${parsed.hostname}`);
  return parsed;
}

/** Guard 7: media-type allowlist. Returns the normalized media type. */
function assertAllowedContentType(res: Response): string {
  const raw = res.headers.get("content-type");
  const mediaType = (raw ?? "").split(";")[0].trim().toLowerCase();
  if (!ALLOWED_MEDIA_TYPES.includes(mediaType)) {
    throw new Error(`content-type not allowed: ${raw ?? "(missing)"}`);
  }
  return mediaType;
}

/** Guard 6: stream-read with a running byte cap; throws past MAX_UPLOAD_BYTES (Content-Length ignored). */
async function readCappedBody(res: Response): Promise<ArrayBuffer> {
  if (!res.body) throw new Error("empty response body");
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > MAX_UPLOAD_BYTES) {
      await reader.cancel();
      throw new Error(`body exceeds MAX_UPLOAD_BYTES (${MAX_UPLOAD_BYTES})`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out.buffer;
}

/** Orchestrates guards 1–8 for one `mode:"mirror"` candidate; throws → MirrorFailure upstream. */
async function mirrorOne(bucket: R2Bucket, candidate: MirrorCandidate): Promise<MirrorSuccess> {
  const url = assertSafeUrl(candidate.url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url.toString(), { redirect: "manual", signal: controller.signal });
    if (res.status < 200 || res.status >= 300) throw new Error(`upstream status ${res.status}`);
    const mediaType = assertAllowedContentType(res);
    const buffer = await readCappedBody(res);
    const { sha256, r2Key, fileSizeBytes } = await uploadAndFinalize(
      bucket,
      candidate.ref, // vestigial in the combined path; key is objects/{sha256}
      buffer,
      mediaType,
    );
    return { candidate, r2Key, sha256, sizeBytes: fileSizeBytes, mimeType: mediaType };
  } finally {
    clearTimeout(timer);
  }
}

/** Serial; throws nothing — returns per-doc outcomes so the route can 422 with names. */
export async function mirrorDocuments(
  bucket: R2Bucket,
  candidates: MirrorCandidate[],
): Promise<{ ok: MirrorSuccess[]; failed: MirrorFailure[] }> {
  const ok: MirrorSuccess[] = [];
  const failed: MirrorFailure[] = [];
  for (const candidate of candidates) {
    if (candidate.mode === "link_only") {
      // Short-circuit: record the source_url as a link-only row; no fetch, null bytes.
      ok.push({ candidate, r2Key: null, sha256: null, sizeBytes: null, mimeType: null });
      continue;
    }
    try {
      ok.push(await mirrorOne(bucket, candidate));
    } catch (err) {
      failed.push({ candidate, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { ok, failed };
}
