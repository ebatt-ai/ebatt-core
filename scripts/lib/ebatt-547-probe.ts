/**
 * HTTP, leg-report and fixture helpers for the EBATT-547 §8.A probe
 * (scripts/verify-ebatt-547-project-package-runtime.ts). Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-539-local-d1.ts).
 *
 * No request carries an `Origin` header: the preview mangles a same-origin Origin and the
 * session check then 403s (e2e-runtime-acceptance.yml). Node `fetch` sends none by default.
 */
import { createHash } from "node:crypto";
import { PDFDocument } from "pdf-lib";
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { probeFetch, type ProbeResponse } from "./probe-fetch";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
export const OWNER_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
export const NON_OWNER_COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.nonOwnerSessionId}`;
const HTTP_OK = 200;
/** First chars of an HTTP body quoted in a failure detail. */
const BODY_SLICE_CHARS = 300;
/** RA-547i unreadable fixture: a `%PDF-1.4` header padded to this many bytes of filler. */
const FILLER_PDF_BYTES = 64;
/** RA-547i readable fixture: pages in the pdf-lib-built IEEE485 document. */
export const FIXTURE_PDF_PAGES = 2;

const failures: string[] = [];
const emitted = new Set<string>();

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-` lines. */
export function check(name: string, ok: boolean, detail: string): boolean {
  emitted.add(name);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
  return ok;
}

/** FAILs every leg in `legs` not yet emitted; a leg never skips (SPEC §8.A). */
export function failRemaining(legs: readonly string[], detail: string): void {
  for (const leg of legs) if (!emitted.has(leg)) check(leg, false, detail);
}

/** Prints the summary; exits 1 on any FAIL. */
export function report(total: number): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`\nAll ${total} §8.A legs passed (real local D1 + R2 + preview route).`);
}

export function slice(text: string): string {
  return text.slice(0, BODY_SLICE_CHARS);
}

export interface Envelope {
  result?: Record<string, unknown> & { project?: { id?: string; stageStatuses?: Record<string, unknown> } };
  error?: { type?: string; message?: string; details?: Record<string, unknown> };
}

export function parse(text: string): Envelope {
  try {
    return JSON.parse(text || "{}") as Envelope;
  } catch {
    return {};
  }
}

/** `retries: 0` everywhere a request writes: a retried POST could file or charge twice. */
export async function http(
  path: string,
  init: { method?: string; cookie?: string; json?: unknown; form?: FormData } = {},
): Promise<ProbeResponse & { body: Envelope }> {
  const headers: Record<string, string> = {};
  if (init.cookie) headers.cookie = init.cookie;
  if (init.json !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method: init.method ?? "GET",
      headers,
      body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined),
    },
    { label: `§8.A EBATT-547 ${init.method ?? "GET"} ${path}`, retries: 0 },
  );
  return { ...res, body: parse(res.text) };
}

/** POST /api/v1/projects/{id}/package; logs the elapsed ms (spec §7). */
export async function postPackage(
  projectId: string,
  json: unknown,
  cookie: string | undefined,
  label: string,
): Promise<ProbeResponse & { body: Envelope }> {
  const started = Date.now();
  const res = await http(`/api/v1/projects/${encodeURIComponent(projectId)}/package`, { method: "POST", cookie, json });
  console.log(`[§8.A EBATT-547] ${label}: POST package → ${res.status} in ${Date.now() - started} ms`);
  return res;
}

/** The owner's GET /api/credits/balance total, or null on any non-200 / shape miss. */
export async function balance(): Promise<number | null> {
  const res = await http("/api/credits/balance", { cookie: OWNER_COOKIE });
  if (res.status !== HTTP_OK) return null;
  const body = JSON.parse(res.text) as { balance?: { total_credits?: unknown } };
  return typeof body.balance?.total_credits === "number" ? body.balance.total_credits : null;
}

/** A readable PDF of `pages` blank pages, built with pdf-lib. */
export async function readablePdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return doc.save();
}

/** Bytes that start `%PDF-1.4` but do not load as a PDF. */
export function unreadablePdf(): Uint8Array {
  const out = new Uint8Array(FILLER_PDF_BYTES).fill(0x20);
  out.set(new TextEncoder().encode("%PDF-1.4\n"));
  return out;
}

/**
 * Multipart POST /api/v1/doc-register/save as the owner (verify-doc-register-save-runtime.ts).
 * `status` defaults to S0; RA-547m files S3 rows so the Regenerate gate applies.
 */
export async function fileDoc(
  projectId: string,
  docType: string,
  bytes: Uint8Array,
  status = "S0",
): Promise<ProbeResponse & { body: Envelope }> {
  const form = new FormData();
  form.append("pdfBlob", new Blob([new Uint8Array(bytes)], { type: "application/pdf" }), `${docType}.pdf`);
  form.append("projectId", projectId);
  form.append("docType", docType);
  form.append("status", status);
  form.append("sha256", createHash("sha256").update(bytes).digest("hex"));
  form.append("title", `RA-547 ${docType}`);
  return http("/api/v1/doc-register/save", { method: "POST", cookie: OWNER_COOKIE, form });
}
