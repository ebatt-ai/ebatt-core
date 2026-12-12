/**
 * EBATT-954 — Runtime Acceptance probe RA-954 (W3): the document locator cites
 * p.1/p.3/p.5/p.5 for T1's system voltage, standing load, design margin and
 * temperature-correction basis, and the evidence route serves the map read-only.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-extraction-locator.ts
 *
 * Browser-free and same-origin. It uploads T1 as the shared fixture user, asks
 * the evidence route for the T1 params map, and deletes its own rows child-first
 * in a finally so local D1 is left as it was. Key-less: no model runs, so legs
 * 954a–954g and 954z hold without an ANTHROPIC_API_KEY.
 *
 * Leg B (RA-954h, two-upload drift) runs only with `--leg-b` on a preview
 * started with ANTHROPIC_API_KEY; without the flag the probe prints
 * `NOTE RA-954h NOT EXERCISED` and records no 954h leg (CI runs key-less). Leg
 * B uploads T1 twice, waits for both extractions to settle, compares the seven
 * raw fields and the derived gap/load counts with exact equality, and checks
 * each run's p.5/p.5/p.3 evidence. A missing session is a failure, never a
 * skip; the kit owns the tally and exit.
 */
import { readFileSync } from "node:fs";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { normaliseForMatch } from "../src/lib/project-documents/page-text/quote-locator";
import { analyzeGaps } from "../src/lib/project-documents/gap-analyzer";
import { parseLoadSchedule } from "../src/lib/project-documents/load-bridge";
import type { ProjectType } from "../src/lib/project-documents/types";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER_SESSION = process.env.E2E_NONOWNER_SESSION ?? "";
const LEG_B = process.argv.includes("--leg-b");
const T1 = "e2e/fixtures/zero-reentry/2026-09-21-remote-substation-108vdc-dc-power-spec.pdf";
const EXPECTED_PAGE_COUNT = 8;
const ABSENT_QUOTE = "This sentence does not appear in the uploaded document.";
const POLL_INTERVAL_MS = 2_000;
const POLL_TIMEOUT_MS = 150_000;

/** The T1 extraction shape (SPEC §8.A). */
const T1_PARAMS: Record<string, unknown> = {
  projectType: "substation",
  systemVoltage: 108,
  backupDuration: 8,
  totalContinuousLoad: 23.15,
  ambientTemperature: 15,
  ambientTemperatureMin: 15,
  ambientTemperatureMax: 30,
  designMarginPercent: 15,
  agingFactor: 1.25,
  endOfDischargeVpc: 1.85,
  preferredChemistry: "VRLA",
  designLifeYears: 10,
};

const probe = createProbe("EBATT-954");

interface StoredPage {
  page: number;
  text: string;
  hasTextLayer: boolean;
}

interface EvidenceEntry {
  status?: string;
  page?: number;
  line?: number;
  quote?: string;
}

interface Json {
  result?: {
    uploadId?: string;
    intake?: string;
    pageCount?: number;
    pages?: StoredPage[];
    fields?: Record<string, EvidenceEntry>;
    status?: string;
    stalled?: boolean;
    extractedParams?: Record<string, unknown>;
    projectType?: string;
  };
  error?: { details?: Record<string, unknown> };
}

function parseJson(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the caller reports the raw status.
    return null;
  }
}

function excerpt(text: string): string {
  return text.slice(0, 300);
}

function sessionCookie(session: string): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
}

/** Every upload this probe makes, recorded before any polling so 954z can delete it. */
const uploadIds: string[] = [];

/** One upload as the fixture user; throws so the leg records FAIL with the reason. */
async function uploadT1(): Promise<{ id: string; status: string }> {
  const pdf = readFileSync(T1);
  const form = new FormData();
  form.append("file", new File([pdf], "ra-954-spec.pdf", { type: "application/pdf" }));

  const res = await probeFetch(
    `${BASE_URL}/api/v1/project-documents/upload`,
    { method: "POST", headers: { cookie: sessionCookie(SESSION) }, body: form },
    { retries: 0, label: "ebatt-954 upload" },
  );
  if (res.status !== 200) {
    throw new Error(`upload ${res.status} — ${excerpt(res.text)}`);
  }
  const result = parseJson(res.text)?.result;
  const uploadId = result?.uploadId;
  if (typeof uploadId !== "string" || uploadId === "") {
    throw new Error(`upload 200 without result.uploadId — ${excerpt(res.text)}`);
  }
  uploadIds.push(uploadId);
  const status = typeof result?.status === "string" ? result.status : "";
  console.log(`[954] upload ${uploadId} status=${status || "unknown"}`);
  return { id: uploadId, status };
}

/** POSTs one evidence body as the given session (null = anonymous). */
function postEvidence(session: string | null, uploadId: string, body: Record<string, unknown>) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (session) headers.cookie = sessionCookie(session);
  return probeFetch(
    `${BASE_URL}/api/v1/project-documents/${uploadId}/evidence`,
    { method: "POST", headers, body: JSON.stringify(body) },
    { retries: 0, label: "ebatt-954 evidence" },
  );
}

/** Fetches the params-mode map; a non-200 or a missing map is a leg failure. */
async function fetchEvidenceMap(
  uploadId: string,
  params: Record<string, unknown>,
): Promise<{ failure: string | null; fields: Record<string, EvidenceEntry> }> {
  const res = await postEvidence(SESSION, uploadId, { params });
  if (res.status !== 200) {
    return { failure: `evidence params ${res.status} — ${excerpt(res.text)}`, fields: {} };
  }
  const result = parseJson(res.text)?.result;
  if (!result?.fields) {
    return { failure: `evidence params 200 without result.fields — ${excerpt(res.text)}`, fields: {} };
  }
  return { failure: null, fields: result.fields };
}

/** A verified page-and-substring check for one field. */
function checkField(
  fields: Record<string, EvidenceEntry>,
  key: string,
  page: number,
  quoteParts: string[],
): string | null {
  const field = fields[key];
  if (field?.status !== "verified" || field.page !== page) {
    return `${key} ${JSON.stringify(field)}, expected verified on page ${page}`;
  }
  const quote = normaliseForMatch(field.quote ?? "");
  const missing = quoteParts.filter((part) => !quote.includes(part));
  if (missing.length > 0) {
    return `${key} quote lacks ${JSON.stringify(missing)} — ${JSON.stringify(field.quote)}`;
  }
  return null;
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
  console.log(`[954] cleanup counts ${counts.join("/")}`);
  return counts.every((count) => count === 0)
    ? null
    : `post-delete counts ${counts.join("/")}, expected 0/0/0`;
}

interface SettledExtraction {
  status: string;
  stalled: boolean;
  projectType: string | null;
  params: Record<string, unknown> | null;
}

/** The seven raw fields Leg B compares across the two runs (SPEC §8.A). */
const LEG_B_RAW_FIELDS = [
  "designMarginPercent",
  "ambientTemperature",
  "totalContinuousLoad",
  "ambientTemperatureMin",
  "ambientTemperatureMax",
  "systemVoltage",
  "temperatureCompensation",
] as const;

/** Derived readiness/load counts Leg B compares across the two runs. */
function deriveComparable(
  params: Record<string, unknown>,
  projectType: ProjectType,
): { completenessPercent: number; criticalGaps: number; optionalGaps: number; skippedCount: number } {
  const gaps = analyzeGaps(params, projectType);
  const loadSummary = typeof params.loadSummary === "string" ? params.loadSummary : "";
  const systemVoltage = typeof params.systemVoltage === "number" ? params.systemVoltage : null;
  const parsed = parseLoadSchedule(loadSummary, systemVoltage);
  return {
    completenessPercent: gaps.completenessPercent,
    criticalGaps: gaps.criticalGaps.length,
    optionalGaps: gaps.optionalGaps.length,
    skippedCount: "skippedCount" in parsed ? parsed.skippedCount : 0,
  };
}

/** Polls GET /status every 2 s until the extraction leaves extracting/pending, or the deadline. */
async function pollUntilSettled(uploadId: string): Promise<SettledExtraction> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let last: SettledExtraction = { status: "timeout", stalled: false, projectType: null, params: null };
  while (Date.now() < deadline) {
    const res = await probeFetch(
      `${BASE_URL}/api/v1/project-documents/${uploadId}/status`,
      { headers: { cookie: sessionCookie(SESSION) } },
      { retries: 0, label: "ebatt-954 status" },
    );
    if (res.status !== 200) {
      last = { status: `http-${res.status}`, stalled: false, projectType: null, params: null };
    } else {
      const result = parseJson(res.text)?.result;
      last = {
        status: typeof result?.status === "string" ? result.status : "unknown",
        stalled: result?.stalled === true,
        projectType: typeof result?.projectType === "string" ? result.projectType : null,
        params: result?.extractedParams ?? null,
      };
    }
    if (last.status !== "extracting" && last.status !== "pending") return last;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  return last;
}

/** RA-954h: two T1 extractions must agree exactly and each cite p.5/p.5/p.3. */
async function runLegB(): Promise<string | null> {
  if (!SESSION) {
    return "E2E_SESSION_COOKIE is unset — Leg B needs the shared fixture session (a missing fixture fails, never skips)";
  }

  const runs: Array<{ id: string; state: SettledExtraction; params: Record<string, unknown> }> = [];
  for (let n = 1; n <= 2; n++) {
    const upload = await uploadT1();
    if (upload.status === "pending") {
      return "the preview has no ANTHROPIC_API_KEY (put it in .dev.vars and restart); Leg B needs a keyed preview";
    }
    if (upload.status !== "extracting" && upload.status !== "review") {
      return `run ${n} upload status=${upload.status || "unknown"}, expected extracting or review`;
    }
    const state = await pollUntilSettled(upload.id);
    if (state.status === "error") {
      const detail = state.params?.error;
      return `run ${n} status=error — ${typeof detail === "string" ? detail : JSON.stringify(state.params)}`;
    }
    if (state.status !== "review") return `run ${n} status=${state.status}, expected review`;
    if (state.stalled) return `run ${n} stalled=true, expected a settled review`;
    if (!state.params) return `run ${n} status=review without extractedParams`;
    runs.push({ id: upload.id, state, params: state.params });
  }

  const [runA, runB] = runs;
  const projectTypeOf = (state: SettledExtraction): ProjectType =>
    (state.projectType ?? "general") as ProjectType;
  const derivedA = deriveComparable(runA.params, projectTypeOf(runA.state));
  const derivedB = deriveComparable(runB.params, projectTypeOf(runB.state));

  const driftKeys: string[] = [];
  const diffLines: string[] = [];
  for (const key of LEG_B_RAW_FIELDS) {
    const left = JSON.stringify(runA.params[key]);
    const right = JSON.stringify(runB.params[key]);
    if (left !== right) {
      driftKeys.push(key);
      diffLines.push(`${key}: A=${left} B=${right}`);
    }
  }
  for (const key of ["completenessPercent", "criticalGaps", "optionalGaps", "skippedCount"] as const) {
    if (derivedA[key] !== derivedB[key]) {
      driftKeys.push(key);
      diffLines.push(`${key}: A=${derivedA[key]} B=${derivedB[key]}`);
    }
  }
  if (driftKeys.length > 0) {
    for (const line of diffLines) console.log(`[954h] drift ${line}`);
    return `drift: ${driftKeys.join(", ")}`;
  }

  const evidenceFailures: string[] = [];
  for (const [index, run] of runs.entries()) {
    const { failure, fields } = await fetchEvidenceMap(run.id, run.params);
    if (failure) {
      evidenceFailures.push(`run ${index + 1}: ${failure}`);
      continue;
    }
    const checks = [
      checkField(fields, "designMarginPercent", 5, ["1.15"]),
      checkField(fields, "ambientTemperature", 5, ["temperature correction basis"]),
      checkField(fields, "totalContinuousLoad", 3, ["2500 w", "standing load"]),
    ];
    const ambientQuote = normaliseForMatch(fields.ambientTemperature?.quote ?? "");
    if (ambientQuote.includes("ambient temperature range")) {
      checks.push(
        `ambientTemperature quote cites the ambient range — ${JSON.stringify(fields.ambientTemperature?.quote)}`,
      );
    }
    for (const check of checks) {
      if (check) evidenceFailures.push(`run ${index + 1}: ${check}`);
    }
  }
  if (evidenceFailures.length > 0) {
    for (const line of evidenceFailures) console.log(`[954h] evidence ${line}`);
    return evidenceFailures.join("; ");
  }
  return null;
}

async function main(): Promise<void> {
  const uploadIdOf = (): string | null => uploadIds[0] ?? null;
  try {
    await probe.leg("954a", async () => {
      if (!SESSION) {
        return "E2E_SESSION_COOKIE is unset — the shared fixture session is required (a missing fixture fails, never skips)";
      }
      const { id: uploadId } = await uploadT1();
      const res = await probeFetch(
        `${BASE_URL}/api/v1/project-documents/${uploadId}/pages`,
        { headers: { cookie: sessionCookie(SESSION) } },
        { retries: 0, label: "ebatt-954 pages" },
      );
      if (res.status !== 200) return `pages ${res.status} — ${excerpt(res.text)}`;
      const result = parseJson(res.text)?.result;
      if (!result) return `pages 200 without result — ${excerpt(res.text)}`;
      if (result.intake !== "complete") return `intake=${String(result.intake)}, expected complete`;
      if (result.pageCount !== EXPECTED_PAGE_COUNT) {
        return `pageCount=${String(result.pageCount)}, expected ${EXPECTED_PAGE_COUNT}`;
      }
      const pages = result.pages ?? [];
      if (pages.length !== EXPECTED_PAGE_COUNT) {
        return `pages array length ${pages.length}, expected ${EXPECTED_PAGE_COUNT}`;
      }
      const noText = pages.find((page) => page.hasTextLayer !== true);
      if (noText) return `page ${noText.page} hasTextLayer=${String(noText.hasTextLayer)}, expected true`;
      return null;
    });

    await probe.leg("954b", async () => {
      if (!SESSION) return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      const uploadId = uploadIdOf();
      if (!uploadId) return "no uploadId — the evidence leg could not run";
      const { failure, fields } = await fetchEvidenceMap(uploadId, T1_PARAMS);
      return failure ?? checkField(fields, "systemVoltage", 1, ["108"]);
    });

    await probe.leg("954c", async () => {
      if (!SESSION) return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      const uploadId = uploadIdOf();
      if (!uploadId) return "no uploadId — the evidence leg could not run";
      const { failure, fields } = await fetchEvidenceMap(uploadId, T1_PARAMS);
      return failure ?? checkField(fields, "totalContinuousLoad", 3, ["2500 w", "standing load"]);
    });

    await probe.leg("954d", async () => {
      if (!SESSION) return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      const uploadId = uploadIdOf();
      if (!uploadId) return "no uploadId — the evidence leg could not run";
      const { failure, fields } = await fetchEvidenceMap(uploadId, T1_PARAMS);
      return failure ?? checkField(fields, "designMarginPercent", 5, ["1.15"]);
    });

    await probe.leg("954e", async () => {
      if (!SESSION) return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      const uploadId = uploadIdOf();
      if (!uploadId) return "no uploadId — the evidence leg could not run";
      const { failure, fields } = await fetchEvidenceMap(uploadId, T1_PARAMS);
      if (failure) return failure;
      const quote = normaliseForMatch(fields.ambientTemperature?.quote ?? "");
      if (fields.ambientTemperature?.status !== "verified" || fields.ambientTemperature.page !== 5) {
        return `ambientTemperature ${JSON.stringify(fields.ambientTemperature)}, expected verified on page 5`;
      }
      if (!quote.includes("temperature correction basis")) {
        return `ambientTemperature quote lacks "temperature correction basis" — ${JSON.stringify(fields.ambientTemperature.quote)}`;
      }
      if (quote.includes("ambient temperature range")) {
        return `ambientTemperature quote cites the ambient range — ${JSON.stringify(fields.ambientTemperature.quote)}`;
      }
      return null;
    });

    await probe.leg("954f", async () => {
      if (!SESSION) return "E2E_SESSION_COOKIE is unset — the evidence leg could not run";
      const uploadId = uploadIdOf();
      if (!uploadId) return "no uploadId — the evidence leg could not run";
      const { failure, fields } = await fetchEvidenceMap(uploadId, { ...T1_PARAMS, roomLength: 9999 });
      if (failure) return failure;
      if (fields.roomLength?.status !== "not_found") {
        return `roomLength ${JSON.stringify(fields.roomLength)}, expected not_found`;
      }
      const res = await postEvidence(SESSION, uploadId, { page: 3, quote: ABSENT_QUOTE });
      if (res.status !== 422) return `quote evidence ${res.status}, expected 422 — ${excerpt(res.text)}`;
      const details = parseJson(res.text)?.error?.details ?? {};
      if (details.quote_verified !== false || details.reason !== "quote_not_found") {
        return `quote evidence details ${JSON.stringify(details)}, expected quote_verified=false reason=quote_not_found`;
      }
      return null;
    });

    await probe.leg("954g", async () => {
      if (!NONOWNER_SESSION) {
        return "E2E_NONOWNER_SESSION is unset — the seeded non-owner session is required (a missing fixture fails, never skips)";
      }
      const uploadId = uploadIdOf();
      if (!uploadId) return "no uploadId — the scope leg could not run";
      const anonymous = await postEvidence(null, uploadId, { params: T1_PARAMS });
      if (anonymous.status !== 401) {
        return `anonymous params ${anonymous.status}, expected 401 — ${excerpt(anonymous.text)}`;
      }
      const nonOwner = await postEvidence(NONOWNER_SESSION, uploadId, { params: T1_PARAMS });
      if (nonOwner.status !== 404) {
        return `non-owner params ${nonOwner.status}, expected 404 — ${excerpt(nonOwner.text)}`;
      }
      return null;
    });

    if (LEG_B) {
      await probe.leg("954h", async () => runLegB());
    } else {
      console.log("NOTE RA-954h NOT EXERCISED — pass --leg-b on a preview started with ANTHROPIC_API_KEY");
    }
  } finally {
    await probe.leg("954z", async () => {
      if (uploadIds.length === 0) return null;
      try {
        const failures: string[] = [];
        for (const uploadId of uploadIds) {
          const failure = cleanupRows(uploadId);
          if (failure) failures.push(`${uploadId}: ${failure}`);
        }
        return failures.length === 0 ? null : `cleanup failed for ${failures.join("; ")}`;
      } catch (err) {
        return `cleanup failed: ${errorText(err)}`;
      }
    });
  }
  probe.finish();
}

void main();
