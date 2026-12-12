/**
 * EBATT-925 — Runtime Acceptance probe RA 4980 (W1-4): the uploaded PDF's page
 * text is stored at upload and read back through the stored-pages route.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare build && npm run guard:opennext-patch
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-assistant-page-text.ts
 *
 * Browser-free and same-origin. It uploads T1 as the shared fixture user, reads
 * the stored pages back through GET /api/v1/project-documents/{id}/pages, and
 * deletes its own rows child-first in a finally so local D1 is left as it was.
 * Sprint 4 adds the evidence legs (`quote-present`, `quote-absent`, `scope`).
 * A missing session is a failure, never a skip; the kit owns the tally and exit.
 */
import { readFileSync } from "node:fs";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER_SESSION = process.env.E2E_NONOWNER_SESSION ?? "";
const T1 = "e2e/fixtures/zero-reentry/2026-09-21-remote-substation-108vdc-dc-power-spec.pdf";
const PREVIEW_CHARS = 200;
const QUOTE_LOG_CHARS = 120;
const EXPECTED_PAGE_COUNT = 8;

const probe = createProbe("EBATT-925");

interface StoredPage {
  page: number;
  text: string;
  hasTextLayer: boolean;
}

interface Json {
  success?: boolean;
  result?: {
    uploadId?: string;
    status?: string;
    intake?: string;
    pageCount?: number;
    pages?: StoredPage[];
    quote_verified?: boolean;
    page?: number;
  };
  error?: {
    type?: string;
    message?: string;
    details?: Record<string, unknown>;
  };
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the caller reports the raw status.
    return null;
  }
}

/** One upload as the fixture user; throws so the leg records FAIL with the reason. */
async function uploadT1(session: string): Promise<string> {
  const pdf = readFileSync(T1);
  const form = new FormData();
  form.append("file", new File([pdf], "ra-925-spec.pdf", { type: "application/pdf" }));

  const res = await probeFetch(
    `${BASE_URL}/api/v1/project-documents/upload`,
    {
      method: "POST",
      headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}` },
      body: form,
    },
    { retries: 0, label: "ebatt-925 upload" },
  );
  if (res.status !== 200) {
    throw new Error(`upload ${res.status} — ${res.text.slice(0, 200)}`);
  }

  const body = parseJson(res.text);
  const uploadId = body?.result?.uploadId;
  if (typeof uploadId !== "string" || uploadId === "") {
    throw new Error(`upload 200 without result.uploadId — ${res.text.slice(0, 200)}`);
  }
  const status = typeof body?.result?.status === "string" ? body.result.status : "unknown";
  console.log(`[925] upload ${uploadId} result.status=${status}`);
  if (status === "extracting") {
    console.log(
      "[925] WARNING: result.status=extracting — an Anthropic key is bound, so the no-model condition is not met",
    );
  }
  return uploadId;
}

function pagesUrl(uploadId: string): string {
  return `${BASE_URL}/api/v1/project-documents/${uploadId}/pages`;
}

function sessionCookie(session: string): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
}

/** Asserts the stored-page contract on the pages route and returns the pages it read. */
async function checkPages(
  session: string,
  uploadId: string,
): Promise<{ failure: string | null; pages: StoredPage[] }> {
  const res = await probeFetch(
    pagesUrl(uploadId),
    { headers: { cookie: sessionCookie(session) } },
    { retries: 0, label: "ebatt-925 pages" },
  );
  if (res.status !== 200) {
    const body = parseJson(res.text);
    const details = body ? JSON.stringify(body.error ?? body) : res.text.slice(0, 300);
    return { failure: `pages ${res.status} — ${details}`, pages: [] };
  }

  const result = parseJson(res.text)?.result;
  if (!result) {
    return { failure: `pages 200 without result — ${res.text.slice(0, 200)}`, pages: [] };
  }

  const pages = result.pages ?? [];
  console.log(`[925] pageCount=${String(result.pageCount)} intake=${String(result.intake)}`);
  for (const page of pages) {
    console.log(
      `[925] page ${page.page}: hasTextLayer=${String(page.hasTextLayer)} ` +
        `text=${JSON.stringify(page.text.slice(0, PREVIEW_CHARS))}`,
    );
  }

  if (result.intake !== "complete") {
    return { failure: `intake=${String(result.intake)}, expected complete`, pages };
  }
  const pageCount = typeof result.pageCount === "number" ? result.pageCount : -1;
  if (pageCount !== EXPECTED_PAGE_COUNT) {
    return { failure: `pageCount=${pageCount}, expected ${EXPECTED_PAGE_COUNT}`, pages };
  }
  if (!pages.every((page) => page.hasTextLayer === true)) {
    return { failure: "a page reported hasTextLayer=false", pages };
  }
  if (!pages.some((page) => page.text.includes("108"))) {
    return { failure: 'no page text contains the literal "108"', pages };
  }
  return { failure: null, pages };
}

/** POSTs one quote check as the given session; returns the raw probe response. */
function postEvidence(
  session: string,
  uploadId: string,
  body: { page: number; quote: string },
) {
  return probeFetch(
    `${BASE_URL}/api/v1/project-documents/${uploadId}/evidence`,
    {
      method: "POST",
      headers: { cookie: sessionCookie(session), "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    { retries: 0, label: "ebatt-925 evidence" },
  );
}

const CLEANUP_TABLES = [
  { table: "project_document_page_texts", column: "upload_id" },
  { table: "doc_extractions", column: "upload_id" },
  { table: "project_document_uploads", column: "id" },
] as const;

/** Deletes the probe's own rows child-first and returns the failure reason or null. */
function cleanupRows(uploadId: string): string | null {
  const id = sqlLit(uploadId);
  runSqlite(
    CLEANUP_TABLES.map(({ table, column }) => `DELETE FROM ${table} WHERE ${column} = ${id};`).join(
      "\n",
    ),
  );
  const counts = CLEANUP_TABLES.map(({ table, column }) => {
    const rows = runSqlite(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ${id};`);
    return Number(rows[0]?.n ?? -1);
  });
  const summary = CLEANUP_TABLES.map(
    ({ table }, index) => `${table}=${String(counts[index])}`,
  ).join(" ");
  console.log(`[925] cleanup counts ${summary}`);
  return counts.every((count) => count === 0)
    ? null
    : `post-delete counts ${counts.join("/")}, expected 0/0/0`;
}

/** Finds the first stored line holding the value "108" with its unit. */
function findVoltageLine(pages: StoredPage[]): { page: number; line: string } | null {
  for (const page of pages) {
    for (const raw of page.text.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.includes("108") && /vdc/i.test(line)) return { page: page.page, line };
    }
  }
  return null;
}

async function main(): Promise<void> {
  let uploadId: string | null = null;
  let storedPages: StoredPage[] = [];
  let quotePage: number | null = null;
  try {
    await probe.leg("4980-upload", async () => {
      if (!SESSION) {
        return "E2E_SESSION_COOKIE is unset — the shared fixture session is required (a missing fixture fails, never skips)";
      }
      uploadId = await uploadT1(SESSION);
      return null;
    });

    await probe.leg("4980-pages", async () => {
      if (!SESSION) {
        return "E2E_SESSION_COOKIE is unset — the upload leg could not run";
      }
      if (!uploadId) {
        return "no uploadId — the upload leg did not store a row";
      }
      const checked = await checkPages(SESSION, uploadId);
      storedPages = checked.pages;
      return checked.failure;
    });

    await probe.leg("4980-quote-present", async () => {
      if (!SESSION) {
        return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      }
      if (!uploadId) {
        return "no uploadId — the evidence leg could not run";
      }
      const match = findVoltageLine(storedPages);
      if (!match) {
        return 'no stored line contains "108" with its unit — cannot check a present quote';
      }
      quotePage = match.page;
      console.log(
        `[925] evidence quote-present page=${match.page} quote=${JSON.stringify(
          match.line.slice(0, QUOTE_LOG_CHARS),
        )}`,
      );
      const res = await postEvidence(SESSION, uploadId, { page: match.page, quote: match.line });
      const body = parseJson(res.text);
      if (res.status !== 200) {
        return `evidence ${res.status} — ${res.text.slice(0, 300)}`;
      }
      if (body?.result?.quote_verified !== true) {
        return `evidence 200 without quote_verified=true — ${res.text.slice(0, 200)}`;
      }
      if (body.result.page !== match.page) {
        return `evidence page=${String(body.result.page)}, expected ${match.page}`;
      }
      return null;
    });

    await probe.leg("4980-quote-absent", async () => {
      if (!SESSION) {
        return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      }
      if (!uploadId) {
        return "no uploadId — the evidence leg could not run";
      }
      const page = quotePage ?? storedPages[0]?.page;
      if (page === undefined) {
        return "no stored page — cannot check an absent quote";
      }
      const quote = "This sentence does not appear in the uploaded document.";
      const res = await postEvidence(SESSION, uploadId, { page, quote });
      const details = parseJson(res.text)?.error?.details ?? {};
      if (res.status !== 422) {
        return `evidence ${res.status}, expected 422 — ${res.text.slice(0, 300)}`;
      }
      if (details.quote_verified !== false || details.reason !== "quote_not_found") {
        return `evidence 422 details ${JSON.stringify(details)}, expected quote_verified=false reason=quote_not_found`;
      }
      return null;
    });

    await probe.leg("4980-scope", async () => {
      if (!SESSION) {
        return "E2E_SESSION_COOKIE is unset — the scope leg could not run";
      }
      if (!uploadId) {
        return "no uploadId — the scope leg could not run";
      }
      if (!NONOWNER_SESSION) {
        return "E2E_NONOWNER_SESSION is unset — the seeded non-owner session is required (a missing fixture fails, never skips)";
      }
      const anonymous = await probeFetch(
        pagesUrl(uploadId),
        { method: "GET" },
        { retries: 0, label: "ebatt-925 pages (anonymous)" },
      );
      if (anonymous.status !== 401) {
        return `anonymous pages ${anonymous.status}, expected 401`;
      }
      const nonOwner = await probeFetch(
        pagesUrl(uploadId),
        { headers: { cookie: sessionCookie(NONOWNER_SESSION) } },
        { retries: 0, label: "ebatt-925 pages (non-owner)" },
      );
      if (nonOwner.status !== 404) {
        return `non-owner pages ${nonOwner.status}, expected 404`;
      }
      return null;
    });
  } finally {
    await probe.leg("4980-cleanup", async () => {
      if (!uploadId) {
        return "nothing uploaded — no rows to clean up";
      }
      try {
        return cleanupRows(uploadId);
      } catch (err) {
        return `cleanup failed: ${errorText(err)}`;
      }
    });
  }
  probe.finish();
}

void main();
