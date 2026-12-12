/**
 * §8.A EBATT-862 report/package download tokens carry no buyer email.
 *
 * WHY. A report download link is `GET /api/download/<token>`; the token used to be a Base64URL
 * JSON object whose signed payload carried the buyer's email. OD-3 forbids personal data in an
 * issued URL, so this spec removes `email` from `DownloadToken` and from the signed payload while
 * still verifying tokens minted before the change (their signature covers whatever keys they
 * carry). vitest mocks the Worker, so this probe exercises both the real token functions and,
 * when a secret is supplied, the real Workers preview.
 *
 *   RA-862s  Source: `interface DownloadToken` and `tokenPayload` carry no `email`, still carry
 *            `fileKey`/`purchaseId`/`expiresAt`, and `PurchaseMetadata` still declares `email`.
 *   RA-862g  With a secret set, a freshly minted token decodes to exactly
 *            `{ fileKey, purchaseId, expiresAt, signature }`, contains no `@`, and verifies.
 *   RA-862v  A hand-signed legacy token carrying `email` verifies; changing that email without
 *            re-signing fails.
 *   RA-862r  Against the real preview (only when SECRET_DOWNLOAD_KEY is supplied): a fresh
 *            no-email token and a legacy email token both reach R2 (404 File Not Found, i.e. the
 *            verifier accepted them and the Worker did not 500); a signature-tampered token is 401.
 *
 * RA-862s/g/v always record (they mint and verify locally with a throwaway secret), so a keyless
 * run — including the CI preview, which deliberately has no SECRET_DOWNLOAD_KEY — still exits 0.
 * RA-862r then prints `NOTE RA-862r NOT EXERCISED` and records no leg; the Tester runs it against
 * a local preview that shares the secret (SPEC §8.A).
 *
 * Usage: BASE_URL=http://localhost:8788 SECRET_DOWNLOAD_KEY=<preview secret> \
 *   npm run verify -- download-token-no-pii
 */
import { createHmac } from "crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import {
  generateDownloadToken,
  verifyDownloadToken,
  type PurchaseMetadata,
} from "../src/lib/delivery/pdf-storage";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SOURCE = "src/lib/delivery/pdf-storage.ts";
/** Throwaway secret for the local mint/verify legs; never the preview's. */
const LOCAL_SECRET = "ra-862-local-leg-secret";
/** The preview's secret, captured before the local legs override it. */
const previewSecret = process.env.SECRET_DOWNLOAD_KEY;
const FILE_KEY = "pdfs/ieee-485/standard/ra-862-missing.pdf";
const DOWNLOAD_PATH = "/api/download/";
const HTTP_UNAUTHORIZED = 401;
const HTTP_NOT_FOUND = 404;
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

process.env.SECRET_DOWNLOAD_KEY = LOCAL_SECRET;

const METADATA: PurchaseMetadata = {
  stripePaymentId: "pi_ra862_123",
  email: "ra-862@example.com",
  calculatorType: "ieee-485",
  tier: "standard",
  purchaseTimestamp: 0,
};

const probe = createProbe("[§8.A] EBATT-862 download token carries no buyer email");

function base64UrlEncode(value: unknown): string {
  return Buffer.from(JSON.stringify(value))
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function base64UrlDecode(token: string): Record<string, unknown> {
  const padded = token + "===".slice((token.length + 3) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  return JSON.parse(Buffer.from(base64, "base64").toString("utf-8"));
}

/** The source slice from `start` to the first `end` after it, inclusive. */
function slice(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  if (from < 0) return "";
  const to = source.indexOf(end, from);
  if (to < 0) return "";
  return source.slice(from, to + end.length);
}

/** A legacy token: the pre-change key order, signed over exactly what the old signer signed. */
function mintLegacyToken(secret: string): string {
  const payload = {
    fileKey: FILE_KEY,
    purchaseId: METADATA.stripePaymentId,
    email: METADATA.email,
    expiresAt: Date.now() + THIRTY_DAYS_MS,
  };
  const signature = createHmac("sha256", secret)
    .update(JSON.stringify(payload))
    .digest("hex");
  return base64UrlEncode({ ...payload, signature });
}

/** RA-862s: the shipped source no longer serialises email, but still accepts it as input. */
function legSource(): boolean {
  const source = readFileSync(join(process.cwd(), SOURCE), "utf-8");
  const tokenInterface = slice(source, "interface DownloadToken {", "}");
  const tokenPayload = slice(source, "const tokenPayload", "};");
  const metadataInterface = slice(
    source,
    "export interface PurchaseMetadata {",
    "}",
  );

  const problems: string[] = [];
  if (tokenInterface.includes("email")) problems.push("DownloadToken still declares email");
  if (tokenPayload.includes("email:")) problems.push("tokenPayload still copies email");
  if (!tokenInterface.includes("fileKey")) problems.push("DownloadToken lost fileKey");
  if (!tokenPayload.includes("fileKey")) problems.push("tokenPayload lost fileKey");
  if (!tokenInterface.includes("purchaseId")) problems.push("DownloadToken lost purchaseId");
  if (!tokenPayload.includes("metadata.stripePaymentId")) {
    problems.push("tokenPayload lost purchaseId");
  }
  if (!tokenInterface.includes("expiresAt")) problems.push("DownloadToken lost expiresAt");
  if (!tokenPayload.includes("expiresAt")) problems.push("tokenPayload lost expiresAt");
  if (!metadataInterface.includes("email: string;")) {
    problems.push("PurchaseMetadata no longer declares email: string");
  }

  return probe.check(
    "862s",
    problems.length === 0,
    problems.length === 0 ? "source carries no email in the token payload" : problems.join("; "),
  );
}

/** RA-862g: a fresh token has no email, no `@`, and verifies. */
function legGenerated(): boolean {
  try {
    const token = generateDownloadToken(FILE_KEY, METADATA);
    const decoded = base64UrlDecode(token);
    const keys = Object.keys(decoded).sort();
    const expectedKeys = ["expiresAt", "fileKey", "purchaseId", "signature"];
    const verification = verifyDownloadToken(token);

    const problems: string[] = [];
    if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
      problems.push(`keys=${keys.join(",")}`);
    }
    if (JSON.stringify(decoded).includes("@")) problems.push("decoded token contains @");
    if (!verification.isValid) problems.push("fresh token did not verify");
    if (verification.fileKey !== FILE_KEY) problems.push(`fileKey=${verification.fileKey}`);

    return probe.check(
      "862g",
      problems.length === 0,
      problems.length === 0
        ? "fresh token has no email and verifies"
        : problems.join("; "),
    );
  } catch (error) {
    return probe.check("862g", false, `threw: ${errorText(error)}`);
  }
}

/** RA-862v: legacy email-bearing tokens verify; a changed email does not. */
function legLegacy(): boolean {
  try {
    const legacyToken = mintLegacyToken(LOCAL_SECRET);
    const legacy = verifyDownloadToken(legacyToken);

    const original = base64UrlDecode(legacyToken);
    const mutated = base64UrlEncode({ ...original, email: "attacker@evil.com" });
    const tampered = verifyDownloadToken(mutated);

    const problems: string[] = [];
    if (!legacy.isValid) problems.push("legacy token did not verify");
    if (legacy.fileKey !== FILE_KEY) problems.push(`legacy fileKey=${legacy.fileKey}`);
    if (tampered.isValid) problems.push("legacy token with changed email still verified");

    return probe.check(
      "862v",
      problems.length === 0,
      problems.length === 0
        ? "legacy email token verifies; changed email fails"
        : problems.join("; "),
    );
  } catch (error) {
    return probe.check("862v", false, `threw: ${errorText(error)}`);
  }
}

/** RA-862r: the real preview accepts both token generations; a tampered signature is 401. */
async function legPreview(): Promise<void> {
  if (!previewSecret) {
    console.log(
      "NOTE RA-862r NOT EXERCISED — SECRET_DOWNLOAD_KEY is not set (keyless preview)",
    );
    return;
  }

  try {
    process.env.SECRET_DOWNLOAD_KEY = previewSecret;

    const freshToken = generateDownloadToken(FILE_KEY, METADATA);
    const fresh = await probeFetch(
      `${BASE_URL}${DOWNLOAD_PATH}${freshToken}`,
      {},
      { timeoutMs: TIMEOUT_MS },
    );

    const legacy = await probeFetch(
      `${BASE_URL}${DOWNLOAD_PATH}${mintLegacyToken(previewSecret)}`,
      {},
      { timeoutMs: TIMEOUT_MS },
    );

    const decoded = base64UrlDecode(freshToken);
    const signature = String(decoded.signature);
    const flipped = (signature[0] === "a" ? "b" : "a") + signature.slice(1);
    const tamperedToken = base64UrlEncode({ ...decoded, signature: flipped });
    const tampered = await probeFetch(
      `${BASE_URL}${DOWNLOAD_PATH}${tamperedToken}`,
      {},
      { timeoutMs: TIMEOUT_MS },
    );

    const ok =
      fresh.status === HTTP_NOT_FOUND &&
      legacy.status === HTTP_NOT_FOUND &&
      tampered.status === HTTP_UNAUTHORIZED;

    probe.check(
      "862r",
      ok,
      `fresh=${fresh.status} legacy=${legacy.status} tampered=${tampered.status}`,
    );
  } catch (error) {
    probe.fail("862r", `threw: ${errorText(error)}`);
  } finally {
    process.env.SECRET_DOWNLOAD_KEY = LOCAL_SECRET;
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-862 download-token probe → ${BASE_URL}`);
  legSource();
  legGenerated();
  legLegacy();
  await legPreview();
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(
    `[§8.A] EBATT-862 probe crashed: ${error instanceof Error ? error.stack : String(error)}`,
  );
  process.exitCode = 1;
});
