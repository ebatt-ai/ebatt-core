/**
 * EBATT-BUGFIX-1485 §8.A Runtime Acceptance: the Design Studio environment HDR is self-hosted.
 * Lighting.tsx passes `files={ENVIRONMENT_HDR_URL}` ("/hdri/potsdamer_platz_1k.hdr") to drei's
 * <Environment> instead of the `city` preset, which fetched the same CC0 image from raw.githack.com
 * (blocked on many corporate networks → black-cube canvas).
 *
 * Legs (browser-free; GET-only; no seed, no D1 writes, no rate-limited route):
 *   RA-1485a  GET /hdri/potsdamer_platz_1k.hdr → 200, exactly 1,540,678 bytes, the pinned sha256,
 *             and the `#?RADIANCE` magic: the asset is served same-origin by the preview's asset layer.
 *   RA-1485b  GET /design-studio → 200 text/html: the page whose bundle carries Lighting.tsx serves.
 *   RA-1485c  A chunk reachable from what /design-studio serves references `/hdri/potsdamer_platz_1k.hdr`.
 *
 * Why RA-1485c is the spec's DOWNGRADED form (not "no chunk names raw.githack.com / drei-assets"):
 * drei 10.7.7's core/useEnvironment.js imports its preset table (helpers/environment-assets.js)
 * statically and keeps CUBEMAP_ROOT ("https://raw.githack.com/pmndrs/drei-assets/…") as a module
 * constant behind a RUNTIME `if (preset)`. No bundler can drop either while useEnvironment is
 * reachable, and <Environment> always reaches it. A pre-fix production build already showed both
 * strings in the drei chunk (684.*.js). They stay after this fix; they are just never requested.
 * The probe prints how many chunks still carry the string as a `note:` line (never PASS/FAIL).
 *
 * Why the scan walks the served chunks: the canvas is lazy (RoomLayout3DClient's next/dynamic,
 * ssr:false), so the Lighting chunk is NOT a <script src> in the SSR HTML. Next 16 / Turbopack
 * names a lazy chunk only inside the chunk that imports it, and ships no webpack runtime map, so
 * the leg walks breadth-first from the HTML-referenced chunks through every `static/chunks/*.js`
 * string each fetched chunk carries (scripts/lib/served-chunks.ts). The walk must reach ≥ 1 chunk
 * beyond the HTML, stay under its cap, and get 200 from every chunk, or the leg FAILS. There is
 * deliberately no on-disk fallback: a chunk that exists in the build but is unreachable from the
 * page says nothing about what the page loads.
 *
 * Does NOT prove (no browser): that the env map renders, or that the scene paints with the CDN
 * blocked. Those are the operator's Playwright route-abort check and the CI capture artefact.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-bugfix-1485-hdr
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import { createHash } from "crypto";

import { probeFetch } from "./lib/probe-fetch";
import { chunksContaining, lazyChunkPaths, reachableChunks } from "./lib/served-chunks";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const HDR_PATH = "/hdri/potsdamer_platz_1k.hdr";
const EXPECTED_BYTES = 1_540_678;
const PINNED_SHA256 = "7afe4c2f9700ee78c7477c53fa355463d7dda1fdede401432d6b5f9ff0a95696";
const RADIANCE_MAGIC = "#?RADIANCE";
const CDN_MARKERS = ["raw.githack.com", "drei-assets"];

type Check = [label: string, ok: boolean, detail?: string];

let failures = 0;

/** One `PASS  RA-1485x — …` / `FAIL  RA-1485x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  let checks: Check[];
  try {
    checks = await run();
  } catch (e: unknown) {
    checks = [["leg ran", false, e instanceof Error ? e.message : String(e)]];
  }
  const passed = checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
}

async function legA(): Promise<Check[]> {
  // `text` is lossy for a binary file, so the hash and magic are taken over `rawBody` (the exact octets).
  const { status, rawBody: body } = await probeFetch(`${BASE_URL}${HDR_PATH}`, undefined, { label: `ebatt-bugfix-1485 GET ${HDR_PATH}` });
  const sha = createHash("sha256").update(body).digest("hex");
  const magic = Buffer.from(body.subarray(0, RADIANCE_MAGIC.length)).toString("latin1");
  return [
    ["status 200", status === 200, `got ${status}`],
    [`body is ${EXPECTED_BYTES} bytes`, body.byteLength === EXPECTED_BYTES, `got ${body.byteLength}`],
    ["sha256 equals the pinned value", sha === PINNED_SHA256, `got ${sha}`],
    [`body starts with ${RADIANCE_MAGIC}`, magic === RADIANCE_MAGIC, `got ${JSON.stringify(magic)}`],
  ];
}

let designStudioHtml = "";

async function legB(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-bugfix-1485 GET /design-studio" });
  designStudioHtml = r.text;
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function legC(): Promise<Check[]> {
  const walk = await reachableChunks(BASE_URL, designStudioHtml, { label: "ebatt-bugfix-1485" });
  const lazy = lazyChunkPaths(walk);
  const hdrHits = chunksContaining(walk.bodies, HDR_PATH);
  const cdnHits = [...walk.bodies].filter(([, text]) => CDN_MARKERS.some((m) => text.includes(m)));
  const non200 = [...walk.failed].map(([p, status]) => `${p} ${status}`);
  console.log(`    note: ${cdnHits.length} chunk(s) still carry raw.githack.com/drei-assets: drei's static preset table (see header comment)`);
  return [
    ["/design-studio HTML references /_next/static chunks", walk.eager.length > 0, `${walk.eager.length} chunk(s)`],
    ["the walk reached ≥ 1 lazy chunk beyond the HTML", lazy.length > 0, `${lazy.length} lazy of ${walk.bodies.size} fetched`],
    ["the walk stayed under its chunk cap", !walk.capped, walk.capped ? "capped" : undefined],
    ["every walked chunk answers 200", non200.length === 0, non200.slice(0, 5).join(", ") || `${walk.bodies.size} fetched`],
    [`a reachable chunk references ${HDR_PATH}`, hdrHits.length > 0, hdrHits.join(", ") || "none"],
  ];
}

async function main(): Promise<void> {
  console.log(`EBATT-BUGFIX-1485 §8.A self-hosted environment HDR probe (against ${BASE_URL})`);
  await leg("RA-1485a", `GET ${HDR_PATH} serves the pinned HDR same-origin`, legA);
  await leg("RA-1485b", "anonymous GET /design-studio returns 200 text/html", legB);
  await leg("RA-1485c", `the design-studio bundle references the self-hosted ${HDR_PATH}`, legC);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-1485 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
