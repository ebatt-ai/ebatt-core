/**
 * EBATT-766 §8.A Runtime Acceptance — an RFQ from a sizing tool carries its typed premises (#725).
 *
 * Why: POST /api/v1/quotes now refuses an `ieee485_calculator` or `dcsc_configurator` RFQ whose
 * `sourceDataJson` lacks a premise (src/lib/quotes/sizing-premises.ts), with one 400 naming each
 * missing premise, and stores a premise-complete payload byte-for-byte. This probe posts to a real
 * opennext/workerd preview, reads the stored row back, and checks local D1 for refused rows.
 *
 * Legs (browser-free; each prints `PASS  RA-766x` / `FAIL  RA-766x`; exit 1 on any FAIL):
 *   RA-766a  E2E_SESSION_COOKIE is set; when it is not, every later leg FAILs (never a skip).
 *   RA-766b  ieee485_calculator with IEEE485_RFQ_SOURCE minus loadProfile → 400, success false,
 *            error.type validation_error, error.message names loadProfile; 0 local D1 rows titled so.
 *   RA-766c  the full IEEE485_RFQ_SOURCE → 201; GET /api/v1/quotes/<id> → 200 and the parsed
 *            result.quote.sourceDataJson keeps the typed step (dc, 2, 0–240), endVoltagePerCell 1.85,
 *            temperatureC 25, durationMinutes 240.
 *   RA-766d  dcsc_configurator with no sourceDataJson → 400 naming sourceDataJson; 0 rows titled so.
 *   RA-766e  dcsc_configurator with DCSC_RFQ_SOURCE minus depthOfDischargePercent → 400 naming it;
 *            the full DCSC_RFQ_SOURCE → 201 and GET gives loadProfile[0].isContinuous true and
 *            depthOfDischargePercent 85.
 *   RA-766f  manual with no source data → 201 (X5: non-sizing types are not gated).
 *
 * Falsifier: with the route's premise block removed (Sprint 3's tree), RA-766b, RA-766d and the
 * first half of RA-766e get 201 and FAIL.
 *
 * Cleanup: every id a 201 returned (an unexpected 201 included) is deleted by id from local D1 in
 * `finally`; nothing is deleted by title or pattern. A cleanup error is logged and flips no leg.
 * Writes: up to 3 quote_requests rows as the shared fixture user (more only on a failing run).
 *
 * Usage (local D1 seeded with scripts/seed-runtime-acceptance-e2e.ts, which mints
 * E2E_SESSION_COOKIE; `npm run preview -- --port 8788` started from the repo root):
 *   BASE_URL=http://localhost:8788 npm run verify -- rfq-sizing-premises
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";
import { DCSC_RFQ_SOURCE, IEEE485_RFQ_SOURCE } from "./lib/rfq-premises";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_BAD_REQUEST = 400;
const QUOTES_PATH = "/api/v1/quotes";
const RUN_NONCE_CHARS = 8;
const RUN = crypto.randomUUID().slice(0, RUN_NONCE_CHARS);

const EXPECTED_END_VOLTAGE_PER_CELL = 1.85;
const EXPECTED_TEMPERATURE_C = 25;
const EXPECTED_DURATION_MINUTES = 240;
const EXPECTED_DC_POWER_KW = 2;
const EXPECTED_DOD_PERCENT = 85;

const LATER_LEG_IDS = ["766b", "766c", "766d", "766e", "766f"];

const { loadProfile: _omitProfile, ...IEEE485_NO_PROFILE } = IEEE485_RFQ_SOURCE;
const { depthOfDischargePercent: _omitDod, ...DCSC_NO_DOD } = DCSC_RFQ_SOURCE;

const probe = createProbe("EBATT-766");
/** Ids of every RFQ a 201 returned in this run; the only rows `finally` deletes. */
const created: string[] = [];

/** Untyped response JSON: `any` is justified because each leg checks the one field it reads. */
type Json = Record<string, any>;
interface Resp {
  status: number;
  json: Json | null;
}

function title(leg: string): string {
  return `RA-766 ${leg} ${RUN}`;
}

/** One request as the fixture user; a non-JSON body leaves `json` null. */
async function call(method: string, path: string, body?: unknown): Promise<Resp> {
  const headers: Record<string, string> = { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-766 ${method} ${path}` },
  );
  try {
    return { status: res.status, json: JSON.parse(res.text) as Json };
  } catch {
    // A non-JSON error page: legs assert on the status and report the missing body.
    return { status: res.status, json: null };
  }
}

/** POSTs an RFQ; records the id of any 201 for cleanup, expected or not. */
async function postQuote(body: Record<string, unknown>): Promise<Resp> {
  const r = await call("POST", QUOTES_PATH, body);
  const id = r.json?.result?.id;
  if (r.status === HTTP_CREATED && typeof id === "string") created.push(id);
  return r;
}

/** Rows in local D1 carrying `t`; titles hold this run's nonce, so only this run's rows count. */
function rowsTitled(t: string): number {
  const rows = runSqlite(`SELECT COUNT(*) AS n FROM quote_requests WHERE title = ${sqlLit(t)}`);
  return Number(rows[0]?.n ?? -1);
}

/** A premise refusal naming `field`, with no row stored under `t`; null when it held. */
function refusalVerdict(r: Resp, field: string, t: string): LegVerdict {
  if (r.status !== HTTP_BAD_REQUEST) return `POST → ${r.status}, expected 400`;
  if (r.json?.success !== false) return `success ${String(r.json?.success)}, expected false`;
  if (r.json?.error?.type !== "validation_error") return `error.type ${String(r.json?.error?.type)}`;
  const message = String(r.json?.error?.message ?? "");
  if (!message.includes(field)) return `error.message "${message}" does not name ${field}`;
  const n = rowsTitled(t);
  return n === 0 ? null : `${n} quote_requests row(s) titled "${t}" stored`;
}

/** The stored source data of a created RFQ, or a reason the round trip failed. */
async function storedSource(r: Resp): Promise<{ source?: Json; reason?: string }> {
  const id = r.json?.result?.id;
  if (r.status !== HTTP_CREATED || typeof id !== "string") return { reason: `POST → ${r.status}, expected 201` };
  const got = await call("GET", `${QUOTES_PATH}/${encodeURIComponent(id)}`);
  const raw = got.json?.result?.quote?.sourceDataJson;
  if (got.status !== HTTP_OK || typeof raw !== "string") return { reason: `GET quote ${id} → ${got.status}` };
  return { source: JSON.parse(raw) as Json };
}

async function legs(): Promise<void> {
  await probe.leg("766b", async (): Promise<LegVerdict> => {
    const t = title("b");
    const r = await postQuote({
      title: t,
      sourceType: "ieee485_calculator",
      sourceDataJson: JSON.stringify(IEEE485_NO_PROFILE),
    });
    return refusalVerdict(r, "loadProfile", t);
  });

  await probe.leg("766c", async (): Promise<LegVerdict> => {
    const r = await postQuote({
      title: title("c"),
      sourceType: "ieee485_calculator",
      sourceDataJson: JSON.stringify(IEEE485_RFQ_SOURCE),
    });
    const { source, reason } = await storedSource(r);
    if (!source) return reason ?? "no stored source";
    const step = source.loadProfile?.[0];
    if (step?.type !== "dc" || step?.power !== EXPECTED_DC_POWER_KW) return `loadProfile[0] ${JSON.stringify(step)}`;
    if (step.startTime !== 0 || step.endTime !== EXPECTED_DURATION_MINUTES) return `step window ${step.startTime}–${step.endTime}`;
    if (source.endVoltagePerCell !== EXPECTED_END_VOLTAGE_PER_CELL) return `endVoltagePerCell ${source.endVoltagePerCell}`;
    if (source.temperatureC !== EXPECTED_TEMPERATURE_C) return `temperatureC ${source.temperatureC}`;
    return source.durationMinutes === EXPECTED_DURATION_MINUTES ? null : `durationMinutes ${source.durationMinutes}`;
  });

  await probe.leg("766d", async (): Promise<LegVerdict> => {
    const t = title("d");
    const r = await postQuote({ title: t, sourceType: "dcsc_configurator" });
    return refusalVerdict(r, "sourceDataJson", t);
  });

  await probe.leg("766e", async (): Promise<LegVerdict> => {
    const refusedTitle = title("e-refused");
    const refused = await postQuote({
      title: refusedTitle,
      sourceType: "dcsc_configurator",
      sourceDataJson: JSON.stringify(DCSC_NO_DOD),
    });
    const refusal = refusalVerdict(refused, "depthOfDischargePercent", refusedTitle);
    if (refusal !== null) return `without depthOfDischargePercent: ${refusal}`;
    const r = await postQuote({
      title: title("e"),
      sourceType: "dcsc_configurator",
      sourceDataJson: JSON.stringify(DCSC_RFQ_SOURCE),
    });
    const { source, reason } = await storedSource(r);
    if (!source) return `full DCSC payload: ${reason ?? "no stored source"}`;
    if (source.loadProfile?.[0]?.isContinuous !== true) return `loadProfile[0] ${JSON.stringify(source.loadProfile?.[0])}`;
    const dod = source.depthOfDischargePercent;
    return dod === EXPECTED_DOD_PERCENT ? null : `depthOfDischargePercent ${dod}`;
  });

  await probe.leg("766f", async (): Promise<LegVerdict> => {
    const r = await postQuote({ title: title("f"), sourceType: "manual" });
    return r.status === HTTP_CREATED ? null : `manual POST → ${r.status}, expected 201`;
  });
}

/** Deletes exactly the rows this run created; an error is logged and flips no leg. */
function cleanup(): void {
  if (created.length === 0) return;
  try {
    runSqlite(`DELETE FROM quote_requests WHERE id IN (${created.map(sqlLit).join(", ")})`);
  } catch (err) {
    console.error(`[cleanup] could not delete ${created.join(", ")}: ${errorText(err)}`);
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-766 sizing premises on POST ${QUOTES_PATH} against ${BASE_URL} (run ${RUN})`);
  const hasSession = probe.check(
    "766a",
    SESSION !== "",
    SESSION ? "E2E_SESSION_COOKIE present" : "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts",
  );
  if (!hasSession) {
    for (const id of LATER_LEG_IDS) probe.fail(id, "prerequisite RA-766a (E2E_SESSION_COOKIE) failed; this probe never skips");
    return;
  }
  try {
    await legs();
  } finally {
    cleanup();
  }
}

main()
  .catch((err: unknown) => probe.fail("766-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
