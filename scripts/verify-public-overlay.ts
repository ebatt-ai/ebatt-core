/**
 * EBATT-916 §8.A Runtime Acceptance — RA 4910.
 *
 * Browser-free, same-origin, read-only. Proves a documents-and-configuration
 * change left the preview serving the site and that the overlay config is
 * route-free and placeholder-only:
 *
 *   RA-4910a  GET /                 -> 200, text/html, body matches /eBatt/i.
 *   RA-4910b  root wrangler.jsonc   -> routes non-empty, includes the two public
 *                                      patterns `ebatt.ai/*` and `www.ebatt.ai/*`.
 *   RA-4910c  overlay wrangler.jsonc -> strict JSON, no `routes`, every id a
 *                                      `REPLACE_WITH_` placeholder, every bucket name a
 *                                      `replace-with-` one, and none of
 *                                      the root config's real resource values.
 *
 * The forbidden set is derived at runtime from the root wrangler.jsonc (operator
 * amendment 2), so this source holds no real host or resource id.
 *
 *   BASE_URL=http://localhost:8788 npx tsx scripts/verify-public-overlay.ts
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import JSON5 from "json5";

import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";

export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ROOT = process.cwd();
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const probe = createProbe("EBATT-916");

interface RootConfig {
  routes?: Array<{ pattern?: string; zone_name?: string }>;
  vars?: Record<string, unknown>;
  r2_buckets?: Array<{ bucket_name?: string }>;
  kv_namespaces?: Array<{ id?: string }>;
  d1_databases?: Array<{ database_name?: string; database_id?: string }>;
}
interface OverlayConfig {
  routes?: unknown;
  r2_buckets?: Array<{ bucket_name?: string }>;
  kv_namespaces?: Array<{ id?: string }>;
  d1_databases?: Array<{ database_name?: string; database_id?: string }>;
}

const rootConfig = (): RootConfig =>
  JSON5.parse(readFileSync(join(ROOT, "wrangler.jsonc"), "utf8")) as RootConfig;

/** Amendment 2: route hosts, http vars, DB names/ids, KV ids and buckets, derived at runtime. */
function forbiddenValues(root: RootConfig): string[] {
  const set = new Set<string>();
  for (const route of root.routes ?? []) {
    if (route.zone_name) set.add(route.zone_name);
    if (typeof route.pattern === "string") {
      set.add(route.pattern);
      set.add(route.pattern.split("/")[0]);
    }
  }
  for (const value of Object.values(root.vars ?? {})) {
    if (typeof value === "string" && value.startsWith("http")) set.add(value);
  }
  for (const db of root.d1_databases ?? []) {
    if (db.database_name) set.add(db.database_name);
    if (db.database_id) set.add(db.database_id);
  }
  for (const kv of root.kv_namespaces ?? []) {
    if (kv.id) set.add(kv.id);
  }
  for (const bucket of root.r2_buckets ?? []) {
    if (bucket.bucket_name) set.add(bucket.bucket_name);
  }
  return [...set];
}

async function legA(): Promise<string | null> {
  const res = await probeFetch(
    `${BASE_URL}/`,
    { redirect: "manual" },
    { timeoutMs: TIMEOUT_MS, label: "RA-4910a GET /" },
  );
  if (res.status !== 200) return `GET / -> ${res.status}`;
  const type = res.headers.get("content-type") ?? "";
  if (!type.includes("text/html")) return `GET / content-type ${type}`;
  if (!/eBatt/i.test(res.text)) return "GET / body lacks an eBatt marker";
  return null;
}

function legB(): boolean {
  const patterns = (rootConfig().routes ?? []).map((route) => route.pattern ?? "");
  const required = ["ebatt.ai/*", "www.ebatt.ai/*"];
  return patterns.length > 0 && required.every((pattern) => patterns.includes(pattern));
}

async function legC(): Promise<string | null> {
  const overlay = JSON.parse(
    readFileSync(join(ROOT, "public-overlay/wrangler.jsonc"), "utf8"),
  ) as OverlayConfig;
  if ("routes" in overlay) return "overlay config declares routes";
  for (const db of overlay.d1_databases ?? []) {
    if (!db.database_id?.startsWith("REPLACE_WITH_")) return `d1 database_id ${db.database_id}`;
  }
  for (const kv of overlay.kv_namespaces ?? []) {
    if (!kv.id?.startsWith("REPLACE_WITH_")) return `kv id ${kv.id}`;
  }
  for (const bucket of overlay.r2_buckets ?? []) {
    if (!bucket.bucket_name?.startsWith("replace-with-")) return `bucket ${bucket.bucket_name}`;
  }
  const haystack = JSON.stringify(overlay);
  const leaked = forbiddenValues(rootConfig()).find((value) => haystack.includes(value));
  return leaked ? `overlay config contains ${leaked}` : null;
}

async function main(): Promise<void> {
  await probe.leg("4910a", legA);
  const routes = (rootConfig().routes ?? []).map((route) => route.pattern ?? "").join(", ");
  probe.check("4910b", legB(), `routes: ${routes}`);
  await probe.leg("4910c", legC);
  probe.finish();
}

void main().catch((err) => {
  probe.fail("4910x", `probe crashed: ${errorText(err)}`);
  probe.finish();
});
