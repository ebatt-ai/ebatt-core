/**
 * Browser-free `/ai-assistant` legs RA-551e–g and RA-551i for the EBATT-551 §8.A probe
 * (scripts/verify-ebatt-551-design-package-withdrawal-runtime.ts). Split out to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller.
 *   - RA-551e GET /ai-assistant?projectId=P&intent=design-package is 200 on workerd. The
 *     starter-prompt registry is Zod-parsed at module import against KNOWN_INTENTS, so a
 *     mismatch between intents.ts and starter-prompts.json would 500 this page.
 *   - RA-551f the JS chunks that page's HTML names carry the pick-battery opener (control) and
 *     none of the withdrawn design-package starter texts (#976).
 *   - RA-551g POST /api/v1/ai/chat (the RA-530a shape, no cookie) answers < 500 or the no-key
 *     503, so the Worker still loads the chat route with the Sprint 4 prompt and quote-tool
 *     description. CI binds no ANTHROPIC_API_KEY, so this proves module load, not model routing;
 *     model routing is RA-551L (Sprint 5, opt-in).
 *   - RA-551h / RA-551L (Sprint 5) live in ebatt-551-registry-legs.ts.
 *   - RA-551i (Sprint 6) GET /ai-assistant?projectId=P (no intent): the JS chunks its HTML names
 *     carry ToolResultCard's display-name map (control) and none of `compileDesignPackage`,
 *     "Compiling design package" or the deleted chat card's "Pro revision placeholder".
 *
 * CHUNK SCAN. Paths are collected from both `<script src>` and the RSC flight payload (which
 * writes `static/chunks/…` without the `/_next/` prefix and with `\/` escapes), deduped, and each
 * one is fetched. A non-200 chunk fails the leg; a 404 is never skipped. The registry is on a
 * static import path (page → AiAssistantClient → BatteryAssistant → useBatteryAssistantState →
 * useIntentOpener → intents.ts), so it belongs in an eager chunk; the webpack lazy-map expansion
 * of verify-ebatt-412 is deliberately not ported. If that assumption is wrong, the positive
 * control fails the leg loudly: an absent registry can never pass as "no forbidden text".
 * RA-551i rests on the same assumption for ToolResultCard (a static import of the chat message
 * components) and is guarded the same way by its own control.
 *
 * NO FILENAME-HASH COLLISION. verify-ebatt-463/483 warn that chunk hashes can contain short
 * tokens such as `485`. This scan matches chunk BODIES against multi-word phrases; a content
 * hash cannot contain a space, so a hash cannot produce a hit.
 */
import { probeFetch } from "./probe-fetch";
import { REGISTRY_LEGS, registryLegs } from "./ebatt-551-registry-legs";

export const ASSISTANT_LEGS: Array<[string, string]> = [
  ["RA-551e", "GET /ai-assistant?projectId=P&intent=design-package is 200 (the starter registry parses at import)"],
  ["RA-551f", "the page's JS chunks carry the pick-battery opener (control) and none of the withdrawn design-package starter texts"],
  ["RA-551g", "POST /api/v1/ai/chat answers < 500 or the no-key 503: the chat route's module graph (edited prompt + tools) still loads"],
  ...REGISTRY_LEGS,
  ["RA-551i", "GET /ai-assistant?projectId=P: its JS chunks carry ToolResultCard's display-name map (control) and no compileDesignPackage, 'Compiling design package' or 'Pro revision placeholder'"],
];

export interface AssistantLegCtx {
  baseUrl: string;
  /** Ready `name=value` session cookie header. */
  cookie: string;
  /** Project P from RA-551a. */
  projectId: string;
  leg: (id: string, fn: () => Promise<[boolean, string]>) => Promise<boolean>;
  check: (leg: string, ok: boolean, detail: string) => void;
}

/** Upper bound on chunks fetched per scan; more fails the leg rather than scanning a partial set. */
const MAX_CHUNKS = 120;

/** The pick-battery opener: present only in starter-prompts.json, so its chunk is the registry's. */
const CONTROLS = ["Let me find batteries that match your sizing requirements."];

/** The withdrawn design-package entry's texts (opener fixture name, opener, addendum). */
const FORBIDDEN = [
  "Data Center Alpha",
  "which design documents are ready for a Pro package",
  "ask the user which Pro upgrades to apply",
];

/**
 * TOOL_DISPLAY_NAMES.assembleBundle: it sits in the same object literal as the deleted
 * compileDesignPackage entry, so a chunk carrying it carried the whole display-name map.
 */
const CARD_CONTROLS = ["Assembling drawing bundle"];

/** The withdrawn tool's name, its deleted display name and the deleted card's placeholder-PDF text. */
const CARD_FORBIDDEN = ["compileDesignPackage", "Compiling design package", "Pro revision placeholder"];

/** RA-551e/f load the page on the withdrawn intent; RA-551i loads it with none. */
const WITHDRAWN_INTENT_QUERY = "&intent=design-package";

const CHAT_PATH = "/api/v1/ai/chat";
/** A body the route rejects or answers before any model call; the no-key 503 comes first in CI. */
const CHAT_BODY = { ebatt551: "module-graph liveness probe, no model call" };
/** The route's 503 text when no ANTHROPIC_API_KEY is bound (route.ts, before tool assembly). */
const UNCONFIGURED = "AI service not configured";
/** Response-body characters quoted in a leg's detail line. */
const PREVIEW_CHARS = 300;

/** Every `/_next/static/chunks/….js` path named in the HTML, normalised and deduped. */
export function chunkPaths(html: string): string[] {
  const unescaped = html.replace(/\\\//g, "/");
  const matches = unescaped.matchAll(/(?:\/_next\/)?static\/chunks\/[^"'\\\s)>]+\.js/g);
  return [...new Set([...matches].map((m) => (m[0].startsWith("/_next/") ? m[0] : `/_next/${m[0]}`)))];
}

/**
 * GET each chunk; pass iff every control is found in ≥1 chunk and no forbidden token in any.
 * Controls and forbidden tokens are parameters so a later leg (RA-551i) can supply its own.
 */
export async function scanChunks(
  baseUrl: string,
  cookie: string,
  paths: string[],
  controls: string[],
  forbidden: string[],
): Promise<[boolean, string]> {
  if (paths.length === 0) return [false, "no /_next/static/chunks path in the page HTML"];
  if (paths.length > MAX_CHUNKS) return [false, `${paths.length} chunk paths exceed MAX_CHUNKS ${MAX_CHUNKS}`];
  const found = new Set<string>();
  const hits: string[] = [];
  const bad: string[] = [];
  for (const path of paths) {
    const res = await probeFetch(
      `${baseUrl}${path}`,
      { method: "GET", headers: { cookie } },
      { retries: 0, label: `ebatt-551 chunk ${path}` },
    );
    if (res.status !== 200) {
      bad.push(`${path} ${res.status}`);
      continue;
    }
    for (const token of controls) if (res.text.includes(token)) found.add(token);
    for (const token of forbidden) if (res.text.includes(token)) hits.push(`${token} @ ${path}`);
  }
  const missing = controls.filter((token) => !found.has(token));
  const ok = bad.length === 0 && missing.length === 0 && hits.length === 0;
  return [ok, `scanned ${paths.length} chunks; controls found ${JSON.stringify([...found])}, `
    + `missing ${JSON.stringify(missing)}; forbidden hits ${JSON.stringify(hits)}; non-200 ${JSON.stringify(bad)}`];
}

interface AssistantPage { status: number; html: string; note: string }

/**
 * GET /ai-assistant?projectId=P plus `query`; a throw becomes status 0. RA-551e and RA-551f share
 * one fetch on the withdrawn intent; RA-551i makes its own with no intent.
 */
async function fetchAssistantPage(ctx: AssistantLegCtx, query: string, label: string): Promise<AssistantPage> {
  const url = `${ctx.baseUrl}/ai-assistant?projectId=${encodeURIComponent(ctx.projectId)}${query}`;
  try {
    const res = await probeFetch(
      url,
      { method: "GET", redirect: "manual", headers: { cookie: ctx.cookie } },
      { retries: 0, label: `ebatt-551 ${label} page` },
    );
    return { status: res.status, html: res.text, note: `location ${res.headers.get("location")}` };
  } catch (error) {
    return { status: 0, html: "", note: `threw: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** RA-551g, mirroring RA-530a: no cookie, no Origin header, no retry. */
async function chatLeg(ctx: AssistantLegCtx): Promise<[boolean, string]> {
  const res = await probeFetch(
    `${ctx.baseUrl}${CHAT_PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(CHAT_BODY) },
    { retries: 0, label: "ebatt-551 RA-551g chat liveness" },
  );
  const unconfigured = res.status === 503 && res.text.includes(UNCONFIGURED);
  return [
    res.status > 0 && (res.status < 500 || unconfigured),
    `got ${res.status} ${res.text.slice(0, PREVIEW_CHARS)}. A 5xx other than the no-key 503 means the chat `
      + "route's module graph (prompt, tools) failed to load",
  ];
}

/**
 * RA-551e–g, then RA-551h/L, then RA-551i. RA-551e–f and RA-551i depend on P only, not on
 * RA-551b's seed; RA-551g on neither.
 */
export async function assistantLegs(ctx: AssistantLegCtx): Promise<void> {
  const page = await fetchAssistantPage(ctx, WITHDRAWN_INTENT_QUERY, "RA-551e");
  await ctx.leg("RA-551e", async () => [page.status === 200, `got ${page.status} (${page.note})`]);
  if (page.status !== 200) {
    ctx.check("RA-551f", false, "prerequisite: GET /ai-assistant did not return 200 (see RA-551e)");
  } else {
    await ctx.leg("RA-551f", () => scanChunks(ctx.baseUrl, ctx.cookie, chunkPaths(page.html), CONTROLS, FORBIDDEN));
  }
  await ctx.leg("RA-551g", () => chatLeg(ctx));
  await registryLegs(ctx);
  const plain = await fetchAssistantPage(ctx, "", "RA-551i");
  if (plain.status !== 200) {
    ctx.check("RA-551i", false, `GET /ai-assistant?projectId=P got ${plain.status} (${plain.note})`);
  } else {
    await ctx.leg("RA-551i", () =>
      scanChunks(ctx.baseUrl, ctx.cookie, chunkPaths(plain.html), CARD_CONTROLS, CARD_FORBIDDEN));
  }
}
