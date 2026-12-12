/**
 * EBATT-607 §8.A Runtime Acceptance: orthographic views paint a solid ORTHO_BACKGROUND_COLOR
 * instead of drei's env background, which three r175 draws as a 1 m box that projects to a 1 m
 * square under an OrthographicCamera. RA-607a drives src/lib/3d/scene-background.ts against the
 * REAL three 0.175.0 under tsx: no vitest, no mocks.
 *
 * Legs (browser-free; GET-only; no D1 writes, no metered calls):
 *   RA-607a  isOrthographic tells the two cameras R3F 9.5.0 constructs apart; applyOrthoBackground
 *            sets a three Color whose getHexString() is 020617 (a real sRGB/linear round-trip);
 *            its restore sets null; after a texture is assigned on top, the restore leaves it
 *            in place (the guard that keeps a projection switch from wiping drei's texture).
 *   RA-607b  GET /design-studio → 200 text/html: the page bundle carrying the changed Lighting
 *            still serves on the Worker.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- ebatt-607-ortho-background
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import * as THREE from "three";

import { probeFetch } from "./lib/probe-fetch";
import { applyOrthoBackground, isOrthographic, ORTHO_BACKGROUND_COLOR } from "../src/lib/3d/scene-background";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const EXPECTED_HEX = ORTHO_BACKGROUND_COLOR.slice(1);

type Check = [label: string, ok: boolean, detail?: string];

let failures = 0;

/** One `PASS  RA-607x — …` / `FAIL  RA-607x — …` line per leg (scripts/ra-floor-guard.sh counts them). */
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

function describeBackground(bg: THREE.Scene["background"]): string {
  if (bg === null) return "null";
  if (bg instanceof THREE.Color) return `Color #${bg.getHexString()}`;
  return bg.constructor.name;
}

async function legA(): Promise<Check[]> {
  const ortho = new THREE.OrthographicCamera(0, 0, 0, 0, 0.1, 1000);
  const persp = new THREE.PerspectiveCamera(75, 0, 0.1, 1000);
  const scene = new THREE.Scene();
  const restore = applyOrthoBackground(scene);
  const painted = scene.background;
  const hex = painted instanceof THREE.Color ? painted.getHexString() : describeBackground(painted);
  restore();
  const afterRestore = scene.background;

  const scene2 = new THREE.Scene();
  const restore2 = applyOrthoBackground(scene2);
  const texture = new THREE.Texture();
  scene2.background = texture;
  restore2();
  return [
    ["isOrthographic(R3F OrthographicCamera) === true", isOrthographic(ortho) === true],
    ["isOrthographic(R3F PerspectiveCamera) === false", isOrthographic(persp) === false],
    [`applyOrthoBackground sets a Color #${EXPECTED_HEX}`, painted instanceof THREE.Color && hex === EXPECTED_HEX, `got ${hex}`],
    ["its restore sets null", afterRestore === null, `got ${describeBackground(afterRestore)}`],
    ["its restore leaves a texture assigned since in place", scene2.background === texture,
      `got ${describeBackground(scene2.background)}`],
  ];
}

async function legB(): Promise<Check[]> {
  const r = await probeFetch(`${BASE_URL}/design-studio`, undefined, { label: "ebatt-607 GET /design-studio" });
  const type = r.headers.get("content-type") ?? "";
  return [["status 200", r.status === 200, `got ${r.status}`], ["content-type text/html", type.includes("text/html"), type]];
}

async function main(): Promise<void> {
  console.log(`EBATT-607 §8.A ortho background probe (real three; RA-607b against ${BASE_URL})`);
  await leg("RA-607a", `orthographic views get a solid #${EXPECTED_HEX} background whose restore never clears a texture`, legA);
  await leg("RA-607b", "anonymous GET /design-studio returns 200 text/html", legB);
  if (failures > 0) {
    console.log(`${failures} leg(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.log(`FAIL  RA-607 probe crashed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
