/**
 * Publisher console request builders (EBATT-680 §4.3, base for Sprint 1;
 * Sprint 3: withdraw + role helpers; Sprint 4: upload preview/confirm;
 * Sprint 6: ranking preview).
 *
 * Client-safe: no `server-only`, and the only `@/` imports are type-only, so they
 * are erased at compile time. The §8.A probe therefore imports the same request
 * builders the screen uses (tsx resolves this file but not the `@/` alias).
 */
import type { DcRecommendApiResult } from "@/lib/dc-systems/configurator-form";
import type { DcSystemRecommendInput } from "@/lib/dc-systems/schemas";
import type { DcSystemRow, DcSystemStatus } from "@/lib/dc-systems/types";

/** The console page path (A1: a page module may not export non-Next names). */
export const PUBLISHER_CONSOLE_PATH = "/publisher/standard-systems";

export const PUBLISHER_API = "/api/v1/publisher/standard-systems";

export type PublisherListStatus = "live" | "all" | DcSystemStatus;

export interface PublisherListQuery {
  status: PublisherListStatus;
  batteryVoltage?: number;
  systemCode?: string;
}

export interface PublisherListView {
  orgId: string;
  rows: DcSystemRow[];
  truncated: boolean;
}

/** Every call's outcome: the envelope's result, or the server's message (shown verbatim). */
export type ConsoleCall<T> =
  | { ok: true; result: T }
  | { ok: false; status: number; message: string };

const FALLBACK_MESSAGE = "The request failed. Reload the page and try again.";

/** Same three keys as the list route's READ_KEYS (route.ts:39). */
export function listQueryString(query: PublisherListQuery): string {
  const params = new URLSearchParams({ status: query.status });
  if (query.batteryVoltage !== undefined) params.set("batteryVoltage", String(query.batteryVoltage));
  if (query.systemCode !== undefined) params.set("systemCode", query.systemCode);
  return `?${params.toString()}`;
}

/** Parse the shipped envelope `{ success, result|error, metadata }` (src/lib/api/response.ts). */
export async function callConsoleApi<T>(path: string, init?: RequestInit): Promise<ConsoleCall<T>> {
  try {
    const res = await fetch(path, { credentials: "include", cache: "no-store", ...init });
    const body = (await res.json().catch(() => null)) as
      | { success?: boolean; result?: T; error?: { message?: unknown } }
      | null;
    if (res.ok && body?.success === true && body.result !== undefined) {
      return { ok: true, result: body.result };
    }
    const message = typeof body?.error?.message === "string" ? body.error.message : FALLBACK_MESSAGE;
    return { ok: false, status: res.status, message };
  } catch {
    return { ok: false, status: 0, message: FALLBACK_MESSAGE }; // network failure: handled, not swallowed
  }
}

export function fetchPublisherList(query: PublisherListQuery): Promise<ConsoleCall<PublisherListView>> {
  return callConsoleApi<PublisherListView>(`${PUBLISHER_API}${listQueryString(query)}`);
}

// ---- S3 additions ----

/**
 * Mirrors `CATALOGUE_WRITE_ROLES` (`publisher-upsert.ts:31`, server-only); a
 * unit test pins equality. UX only — the withdraw route is the enforcement point.
 */
export const PUBLISHER_WRITE_ROLES = ["owner", "admin"] as const;

/** The withdraw route's success envelope (route.ts:114-121). */
export interface PublisherWithdrawView {
  withdrawn: number;
  systemCode: string;
  id: number;
  version: number;
  rows: { id: number; version: number }[];
}

/** True when the role may write the catalogue; the route still enforces it. */
export function canWriteCatalogue(role: string | null): boolean {
  return role !== null && (PUBLISHER_WRITE_ROLES as readonly string[]).includes(role);
}

/**
 * The withdraw POST init. The body has exactly one key, because the route's
 * body schema is `.strict()` (`withdraw/route.ts:29-31`).
 */
export function withdrawRequestInit(systemCode: string): RequestInit {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ systemCode }),
  };
}

export function withdrawPublisherSystem(
  systemCode: string,
): Promise<ConsoleCall<PublisherWithdrawView>> {
  return callConsoleApi<PublisherWithdrawView>(
    `${PUBLISHER_API}/withdraw`,
    withdrawRequestInit(systemCode),
  );
}

/** The caller's role in the acting org; null when the read fails (no write control). */
export async function fetchMembershipRole(): Promise<string | null> {
  const call = await callConsoleApi<{ membershipRole?: string | null }>("/api/v1/orgs/current");
  return call.ok ? call.result.membershipRole ?? null : null;
}

// ---- S4 additions (S5 reuses) ----

/** A CSV range (whole range, url vintage) or one form row (rows scope, body vintage). */
export type PublisherUploadSource =
  | { kind: "csv"; text: string; dataVintage: string }
  | { kind: "row"; dataVintage: string; row: Record<string, string> };

/** Client view of PublisherUpsertResult (`publisher-upsert.ts:47-60`); a
 *  type-level test pins assignability. Structural subset: extra server fields
 *  (`orgId`, `applied`, `diff.changed[].row`, …) are irrelevant to the screen. */
export interface PublisherUploadView {
  mode: "preview" | "confirm";
  dataVintage: string;
  counts: { new: number; changed: number; unchanged: number; withdrawn: number };
  diff: {
    new: { systemCode: string; version: number }[];
    changed: { systemCode: string; version: number; fields: string[] }[];
    unchanged: string[];
    withdrawn: { systemCode: string; id: number; version: number }[];
  };
  warnings: { systemCode: string; code: string; message: string }[];
  firstPublication: boolean;
  previewHash: string;
  written: boolean;
}

/** UX mirror of dataVintageSchema (`schemas.ts:15`); the route re-validates. A
 *  unit test pins equality. */
export const UPLOAD_VINTAGE_PATTERN = /^\d{4}(-\d{4})?$/;

/** Rows a confirm would write or withdraw; 0 → nothing to confirm. */
export function uploadActionCount(view: PublisherUploadView): number {
  return view.counts.new + view.counts.changed + view.counts.withdrawn;
}

/**
 * The screen's upload request. Query order: mode, then previewHash when given,
 * then data_vintage only for a CSV (a JSON row carries its vintage in the body,
 * `publisher-upload-request.ts:117-154`).
 */
export function uploadRequest(
  source: PublisherUploadSource,
  mode: "preview" | "confirm",
  previewHash?: string,
): { path: string; init: RequestInit } {
  const params = new URLSearchParams({ mode });
  if (previewHash !== undefined) params.set("previewHash", previewHash);
  if (source.kind === "csv") params.set("data_vintage", source.dataVintage);
  const init: RequestInit =
    source.kind === "csv"
      ? { method: "POST", headers: { "content-type": "text/csv" }, body: source.text }
      : {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ dataVintage: source.dataVintage, row: source.row }),
        };
  return { path: `${PUBLISHER_API}/upload?${params.toString()}`, init };
}

/** Preview or confirm an upload; the envelope's result or the server's message. */
export function postPublisherUpload(
  source: PublisherUploadSource,
  mode: "preview" | "confirm",
  previewHash?: string,
): Promise<ConsoleCall<PublisherUploadView>> {
  const { path, init } = uploadRequest(source, mode, previewHash);
  return callConsoleApi<PublisherUploadView>(path, init);
}

// ---- S6 additions ----

/** Client view of the ranking-preview result (ranking-preview/route.ts:65-73). */
export interface PublisherRankingView extends DcRecommendApiResult {
  ownRowIds: number[];
  ownPicks: { cheapest: boolean; smallest: boolean };
}

/** The screen's ranking request; the §8.A probe sends the same path and init. */
export function rankingPreviewRequest(body: DcSystemRecommendInput): { path: string; init: RequestInit } {
  return {
    path: `${PUBLISHER_API}/ranking-preview`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  };
}

/** Preview how the public recommender ranks the caller's published rows. */
export function postRankingPreview(
  body: DcSystemRecommendInput,
): Promise<ConsoleCall<PublisherRankingView>> {
  const { path, init } = rankingPreviewRequest(body);
  return callConsoleApi<PublisherRankingView>(path, init);
}

/** The own-row line (spec §5 S6, verbatim; EBATT-703 A6). It names no derived sizing value. */
export function ownRowSummary(view: PublisherRankingView): string {
  const own = new Set(view.ownRowIds);
  const options = view.recommendation.options ?? [];
  const inOptions = options.filter((o) => own.has(o.system.id)).length;
  const onRequest = options.filter((o) => own.has(o.system.id) && "priceOnRequest" in o).length;
  const picks = [
    view.ownPicks.cheapest ? "the cheapest priced pick" : null,
    view.ownPicks.smallest ? "the smallest pick" : null,
  ].filter((p): p is string => p !== null);
  return (
    `${view.ownRowIds.length} of your published rows matched this requirement's catalogue filter; ` +
    `${inOptions} appear in the options list` +
    (onRequest >= 1
      ? `; ${onRequest} of them are shown as price on request because their data vintage ended more than 24 months ago`
      : "") +
    (picks.length > 0 ? `; yours: ${picks.join(" and ")}.` : ".")
  );
}
