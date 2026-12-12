/**
 * Sprint 5 legs (RA-539j, RA-539k) of the EBATT-539 §8.A probe
 * (scripts/verify-ebatt-539-assistant-upload-filing-runtime.ts): Confirm & Save to Project
 * (POST /api/v1/projects/{id}/requirements) ends the review of the uploads it cites as
 * `spec:<id>`, but only for uploads filed to that project. Split out only to keep the probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller.
 *
 * No LLM runs (CI's preview has no Anthropic key), so the probe puts upload b into `review`
 * with a local-D1 UPDATE, which is the state the Assistant's card is rendered from.
 */
import { probeFetch } from "./probe-fetch";
import { d1, one, sqlId } from "./ebatt-539-local-d1";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export interface ConfirmCtx {
  baseUrl: string;
  session: string;
  /** The probe's project, which uploads b and f are filed to (RA-539b, RA-539f). */
  P: string;
  uploadB: string;
  uploadF: string;
  /** RA-539z deletes every project in this list; project Q is pushed before any assertion. */
  projectIds: string[];
}

type LegFn = (id: string, fn: () => Promise<[boolean, string]>) => Promise<void>;
/** `body` is the full response text (JSON-parseable); `text` is its first 300 chars, for detail strings. */
interface Reply { status: number; body: string; text: string }

const headers = (ctx: ConfirmCtx): Record<string, string> => ({
  "content-type": "application/json",
  cookie: `${SESSION_CONFIG.COOKIE_NAME}=${ctx.session}`,
});

async function postJson(ctx: ConfirmCtx, path: string, body: unknown, label: string): Promise<Reply> {
  const res = await probeFetch(`${ctx.baseUrl}${path}`,
    { method: "POST", headers: headers(ctx), body: JSON.stringify(body) }, { retries: 0, label: `ebatt-539 ${label}` });
  return { status: res.status, body: res.text, text: res.text.slice(0, 300) };
}

/** The upload's status as the owner-scoped status route reports it; "" when absent. */
async function uploadStatus(ctx: ConfirmCtx, uploadId: string, label: string): Promise<string> {
  const res = await probeFetch(`${ctx.baseUrl}/api/v1/project-documents/${uploadId}/status`,
    { method: "GET", headers: headers(ctx) }, { retries: 0, label: `ebatt-539 ${label}` });
  try {
    const status: unknown = JSON.parse(res.text)?.result?.status;
    return typeof status === "string" ? status : "";
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the empty status it prints.
    return "";
  }
}

async function confirmToOtherProject(ctx: ConfirmCtx): Promise<[boolean, string]> {
  if (!ctx.P || !ctx.uploadB) return [false, "no project P or upload b (RA-539a/b failed)"];
  d1(`UPDATE project_document_uploads SET status = 'review' WHERE id = ${sqlId(ctx.uploadB)}`);
  const created = await postJson(ctx, "/api/v1/projects", { name: `EBATT-539 RA Q ${new Date().toISOString()}` }, "RA-539j");
  let Q = "";
  try {
    const id: unknown = JSON.parse(created.body)?.result?.project?.id;
    if (typeof id === "string" && id) Q = id;
  } catch {
    // Non-JSON body (an HTML error page) — reported below as "no project Q".
  }
  if (Q) {
    sqlId(Q);
    ctx.projectIds.push(Q);
  }
  if (created.status !== 201 || !Q) return [false, `create Q got ${created.status} — ${created.text}`];
  const write = await postJson(ctx, `/api/v1/projects/${Q}/requirements`,
    { values: { systemVoltageV: 108 }, source: `spec:${ctx.uploadB}` }, "RA-539j");
  const b = await uploadStatus(ctx, ctx.uploadB, "RA-539j");
  return [write.status === 200 && b === "review", `write got ${write.status}, b is '${b}' (want review) — ${write.text}`];
}

async function confirmToOwnProject(ctx: ConfirmCtx): Promise<[boolean, string]> {
  if (!ctx.P || !ctx.uploadB || !ctx.uploadF) return [false, "no project P or upload b/f (RA-539a/b/f failed)"];
  const fBefore = String(one(`SELECT status FROM project_document_uploads WHERE id = ${sqlId(ctx.uploadF)}`)?.status ?? "");
  const write = await postJson(ctx, `/api/v1/projects/${ctx.P}/requirements`, {
    values: { systemVoltageV: 108, backupTimeMinutes: 480 },
    source: `spec:${ctx.uploadB}`,
    fieldSources: { backupTimeMinutes: `spec:${ctx.uploadF}` },
  }, "RA-539k");
  const b = await uploadStatus(ctx, ctx.uploadB, "RA-539k");
  const f = await uploadStatus(ctx, ctx.uploadF, "RA-539k");
  // Keyless CI preview: f is `pending` and must stay so. A keyed local preview may already
  // have f in `review`, and then this Confirm legitimately confirms it too.
  const fWant = fBefore === "review" ? "confirmed" : fBefore;
  const ok = write.status === 200 && b === "confirmed" && fBefore !== "" && f === fWant;
  return [ok, `write got ${write.status}, b is '${b}' (want confirmed), f '${fBefore}' → '${f}' (want '${fWant}') — ${write.text}`];
}

/** RA-539j then RA-539k; each leg's throw becomes its own FAIL via `leg`. */
export async function runConfirmLegs(leg: LegFn, ctx: ConfirmCtx): Promise<void> {
  await leg("RA-539j", () => confirmToOtherProject(ctx));
  await leg("RA-539k", () => confirmToOwnProject(ctx));
}
