/**
 * Sprint 3 legs (RA-544i, RA-544F, RA-544L) and the row seeder for the EBATT-544 §8.A probe
 * (scripts/verify-ebatt-544-extraction-accuracy-runtime.ts). Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-539-local-d1.ts).
 *
 * RA-544i runs the REAL engine in process with an invalid key: two unbilled HTTPS calls to the
 * provider, which answers 401. RA-544F (RA544_DUMMY_KEY=1) uploads through a preview started with
 * the same invalid key. RA-544L (REQUIRE_LLM_LEGS=1) makes 20 billed model calls with a real key.
 * Every id interpolated into SQL passes `sqlId` first.
 */
import { readFileSync } from "node:fs";
import { probeFetch } from "./probe-fetch";
import { d1, one, sqlId } from "./ebatt-539-local-d1";
import { canonical, errorText, literal } from "./ebatt-530-local-d1";
import { FIXTURE } from "../seed-runtime-acceptance-e2e";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { analyzeGaps } from "../../src/lib/project-documents/gap-analyzer";
import {
  extractProjectParameters,
  isDatasheetRouting,
  isExtractionError,
} from "../../src/lib/project-documents/extraction-engine";
import { extractionFailedMessage } from "../../src/lib/project-documents/extraction-failure";
import { buildRequirementsFromExtraction } from "../../src/lib/project-documents/extraction-to-requirements";

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
type LegResult = [boolean, string];

/** A one-page PDF built in-probe (verify-ebatt-539-…:61-64); the #1141 fixture is read only by RA-544L. */
export const PDF = new TextEncoder().encode(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);
/** Not a secret and not shaped like one (SPEC §8.A). */
export const INVALID_KEY = "ra-544-not-an-api-key";
/** Provider text: its phrases, its host, or a bracketed (minified) class tag like `[B] `. */
export const PROVIDER_TEXT = /x-api-key|authentication_error|invalid api key|anthropic\.com|\[[A-Za-z_$][\w$]*\]\s/i;

const PROVIDER_AUTH = extractionFailedMessage("provider_auth");
const LOG_EVENT = "project_extraction_provider_error";
const PREVIEW_CHARS = 300;
const POLL_INTERVAL_MS = 2000;
const POLL_TIMEOUT_MS = 60_000;
const LIVE_RUNS = 10;
const SAMPLE_SPEC = "2026-09-21-remote-substation-108vdc-dc-power-spec.pdf";
const SAMPLE_SPEC_PATH = new URL(`../../e2e/fixtures/zero-reentry/${SAMPLE_SPEC}`, import.meta.url);
const RANGE = { min: 15, max: 30 };
const SIZING_C = 15;
const EODV = 1.85;
const SEED_FILE_BYTES = 1024;
const SEED_AGE_SECONDS = 7200;

/** Seeds one upload row owned by the fixture user (moved here from the probe in Sprint 4). */
export function seed(id: string, name: string, status: "review" | "error", projectType: string, params: object): void {
  d1(
    `INSERT INTO project_document_uploads (id, user_id, filename, file_type, r2_key, file_size_bytes,
       status, project_type, extracted_params, extraction_confidence, created_at, updated_at, project_id)
     VALUES (${sqlId(id)}, ${sqlId(FIXTURE.userId)}, 'ra-544-${name}.pdf', 'pdf', 'project-docs/ra-544/${id}.pdf',
       ${SEED_FILE_BYTES}, ${literal(status)}, ${literal(projectType)}, ${literal(JSON.stringify(params))}, 0.9,
       unixepoch() - ${SEED_AGE_SECONDS}, unixepoch() - ${SEED_AGE_SECONDS}, NULL)`,
  );
}

function arrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function parseLine(line: string): Json | null {
  try {
    return JSON.parse(line) as Json;
  } catch {
    // Not one of the engine's JSON log lines (e.g. an SDK warning) — ignored.
    return null;
  }
}

/** RA-544i: the real engine against the real provider with an invalid key. */
export async function providerFailureLeg(): Promise<LegResult> {
  const lines: string[] = [];
  const original = console.error;
  console.error = (...args: unknown[]): void => {
    lines.push(args.map(String).join(" "));
  };
  let result: unknown;
  try {
    result = await extractProjectParameters(INVALID_KEY, arrayBuffer(PDF), "pdf", "ra-544-invalid-key.pdf");
  } finally {
    console.error = original;
  }
  const logged = lines.map(parseLine).filter((l): l is Json => l?.event === LOG_EVENT);
  const r = result as Parameters<typeof isExtractionError>[0];
  const text = JSON.stringify(result);
  const ok = isExtractionError(r) && r.phase === "extraction" && r.message === PROVIDER_AUTH && r.code === "provider_auth"
    && !PROVIDER_TEXT.test(text)
    && logged.some((l) => l.code === "provider_auth" && /x-api-key/i.test(String(l.detail)));
  const codes = logged.map((l) => l.code);
  const env = codes.every((c) => c === "unknown")
    ? " ENVIRONMENT FAILURE? no HTTP status from the provider — check outbound HTTPS to api.anthropic.com from this host"
    : "";
  const details = logged.map((l) => String(l.detail).slice(0, PREVIEW_CHARS));
  return [ok, `result=${text.slice(0, PREVIEW_CHARS)} codes=${JSON.stringify(codes)} details=${JSON.stringify(details)}${env}`];
}

export interface DummyKeyOpts {
  baseUrl: string;
  session: string;
  /** Records the upload id for RA-544z cleanup. */
  track: (id: string) => void;
  /** The probe's real interpretProjectDocument over the read-only local-D1 adapter. */
  interpret: (id: string) => Promise<{ out: Json; issues: string[] }>;
}

async function pollUntilSettled(opts: DummyKeyOpts, id: string): Promise<Json> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  let result: Json = {};
  while (Date.now() < deadline) {
    const res = await probeFetch(`${opts.baseUrl}/api/v1/project-documents/${id}/status`, {
      headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}` },
    }, { retries: 0, label: "RA-544F status" });
    result = ((parseLine(res.text) ?? {}).result ?? {}) as Json;
    if (result.status !== "extracting" && result.status !== "pending") return result;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  return result;
}

/** RA-544F: an upload through a preview whose key is invalid stores and returns only the neutral message. */
export async function dummyKeyUploadLeg(opts: DummyKeyOpts): Promise<LegResult> {
  if (!opts.session) return [false, "E2E_SESSION_COOKIE is empty (run the seed first)"];
  const fd = new FormData();
  fd.append("file", new File([arrayBuffer(PDF)], "ra-544-f.pdf", { type: "application/pdf" }));
  const res = await probeFetch(`${opts.baseUrl}/api/v1/project-documents/upload`, {
    method: "POST",
    headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}` },
    body: fd,
  }, { retries: 0, label: "RA-544F upload" });
  const up = ((parseLine(res.text) ?? {}).result ?? {}) as Json;
  if (typeof up.uploadId !== "string" || !up.uploadId) return [false, `upload ${res.status} ${res.text.slice(0, PREVIEW_CHARS)}`];
  const id = up.uploadId;
  sqlId(id);
  opts.track(id); // before polling, so RA-544z deletes it whatever happens next
  if (up.status === "pending") {
    return [false, "the preview has no ANTHROPIC_API_KEY (put ANTHROPIC_API_KEY=ra-544-not-an-api-key in .dev.vars and restart)"];
  }
  if (up.status !== "extracting") return [false, `upload status=${up.status} ${res.text.slice(0, PREVIEW_CHARS)}`];

  const st = await pollUntilSettled(opts, id);
  const edgeOk = st.status === "error"
    && canonical(st.extractedParams) === canonical({ error: PROVIDER_AUTH, phase: "extraction", code: "provider_auth" });
  const stored = one(`SELECT error_message FROM doc_extractions WHERE upload_id = ${sqlId(id)}`)?.error_message;
  const { out, issues } = await opts.interpret(id);
  const text = JSON.stringify(out);
  const ok = edgeOk && stored === PROVIDER_AUTH && !PROVIDER_TEXT.test(text) && issues.length === 0;
  return [ok, `status=${st.status} extractedParams=${JSON.stringify(st.extractedParams)} doc_extractions.error_message=${JSON.stringify(stored)} problems=${JSON.stringify(issues)} tool=${text.slice(0, PREVIEW_CHARS)}`];
}

/** One billed extraction of the sample spec: [hit, eodv === 1.85, the printed line]. */
async function liveRun(apiKey: string, buf: ArrayBuffer, n: number): Promise<[boolean, boolean, string]> {
  try {
    const result = await extractProjectParameters(apiKey, buf, "pdf", SAMPLE_SPEC);
    if (isExtractionError(result) || isDatasheetRouting(result)) return [false, false, `  L#${n} not a result: ${JSON.stringify(result).slice(0, PREVIEW_CHARS)}`];
    const gate = analyzeGaps(result.params, result.projectType).canStartWorkflow;
    const v = (buildRequirementsFromExtraction({ params: result.params, uploadId: "ra-544-L" }).body?.values ?? {}) as Json;
    const eodv = result.params.endOfDischargeVpc;
    const hit = gate && canonical(v.temperatureRangeC) === canonical(RANGE) && v.sizingTemperatureC === SIZING_C;
    const line = `  L#${n} gate=${gate} range=${JSON.stringify(v.temperatureRangeC)} basis=${JSON.stringify(v.sizingTemperatureC)} eodv=${JSON.stringify(eodv)} (1.85? ${eodv === EODV ? "yes" : "no"})`;
    return [hit, eodv === EODV, line];
  } catch (error) {
    return [false, false, `  L#${n} threw: ${errorText(error)}`];
  }
}

/** RA-544L: ten real extractions of the sample spec (billed, 20 model calls). EODV is reported, not gated (D-4). */
export async function liveAccuracyLeg(apiKey: string): Promise<LegResult> {
  if (!apiKey) return [false, "REQUIRE_LLM_LEGS=1 but ANTHROPIC_API_KEY is unset"];
  const buf = arrayBuffer(readFileSync(SAMPLE_SPEC_PATH));
  let hits = 0;
  let eodvHits = 0;
  for (let n = 1; n <= LIVE_RUNS; n++) {
    // Sequential on purpose: one run at a time keeps the provider's rate limit out of the result.
    const [hit, eodvOk, line] = await liveRun(apiKey, buf, n);
    console.log(line);
    if (hit) hits += 1;
    if (eodvOk) eodvHits += 1;
  }
  return [hits === LIVE_RUNS, `${hits}/${LIVE_RUNS}; eodv ${eodvHits}/${LIVE_RUNS}`];
}
