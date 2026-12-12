/**
 * EBATT-639 §8.A Runtime Acceptance: the Worker rebuilt on Next 16 serves the public site, the
 * /register redirect survives the framework major, the unauthenticated API keeps the shipped
 * envelope, and the installed toolchain is Next 16.
 *
 * Legs (all anonymous, all read-only, no cookies, no seed):
 *   RA-2200a  GET /                        → 200 text/html, a Next page body carrying /_next/
 *   RA-2200b  GET /register                → exactly 308 to /auth/signup (redirect: "manual")
 *   RA-2200c  GET /api/v1/batteries        → exactly 401, never 5xx, `{ success:false, error, metadata }`
 *   RA-2200d  GET /tools/ieee-485-battery-sizing → 200 text/html carrying /_next/
 *   RA-2200e  (no HTTP)                    → node_modules/next/package.json version starts with "16."
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- next16-upgrade
 *
 * Writes: none.
 *
 * Exit 0 = every leg passed; exit 1 = at least one leg failed (detail printed).
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { probeFetch } from "./lib/probe-fetch";

/** Leg markers: scripts/ra-floor-guard.sh counts `PASS  RA-<n>` lines. */
type Check = [label: string, ok: boolean, detail?: string];

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
let failures = 0;

async function leg(name: string, title: string, run: () => Promise<Check[]>): Promise<void> {
  const checks = await run().catch((e: unknown): Check[] =>
    [["leg ran", false, e instanceof Error ? e.message.split("\n")[0] : String(e)]]);
  const passed = checks.length > 0 && checks.every(([, ok]) => ok);
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name} — ${title}`);
  for (const [label, ok, detail] of checks) {
    console.log(`    ${ok ? "ok" : "not ok"} ${label}${detail ? ` (${detail})` : ""}`);
  }
}

await leg("RA-2200a", "GET / serves the Next 16 app", async () => {
  const res = await probeFetch(`${BASE_URL}/`, {}, { retries: 2, label: "RA-2200a GET /" });
  return [
    ["status 200", res.status === 200, `got ${res.status}`],
    ["content-type html", (res.headers.get("content-type") ?? "").includes("text/html"),
      res.headers.get("content-type") ?? "none"],
    ["body is a Next page", /<html[\s>]/i.test(res.text) && res.text.includes("/_next/"),
      `${res.bytes} bytes`],
  ];
});

await leg("RA-2200b", "GET /register keeps the permanent redirect", async () => {
  const res = await probeFetch(`${BASE_URL}/register`, { redirect: "manual" },
    { retries: 0, label: "RA-2200b GET /register" });
  const location = new URL(res.headers.get("location") ?? "/", BASE_URL).pathname;
  return [
    ["status 308", res.status === 308, `got ${res.status}`],
    ["location /auth/signup", location === "/auth/signup", location],
  ];
});

await leg("RA-2200c", "unauthenticated API keeps the shipped envelope", async () => {
  const res = await probeFetch(`${BASE_URL}/api/v1/batteries`, { redirect: "manual" },
    { retries: 0, label: "RA-2200c GET /api/v1/batteries" });
  const body = JSON.parse(res.text) as {
    success?: unknown;
    error?: { type?: unknown; message?: unknown };
    metadata?: { apiVersion?: unknown };
  };
  return [
    ["not 5xx", res.status < 500, `got ${res.status}`],
    ["status 401", res.status === 401, `got ${res.status}`],
    ["success === false", body.success === false, String(body.success)],
    ["error envelope", typeof body.error?.type === "string" && typeof body.error?.message === "string"],
    ["metadata envelope", typeof body.metadata?.apiVersion === "string"],
  ];
});

await leg("RA-2200d", "GET /tools/ieee-485-battery-sizing serves HTML", async () => {
  const res = await probeFetch(`${BASE_URL}/tools/ieee-485-battery-sizing`, {},
    { retries: 2, label: "RA-2200d GET /tools/ieee-485-battery-sizing" });
  return [
    ["status 200", res.status === 200, `got ${res.status}`],
    ["content-type html", (res.headers.get("content-type") ?? "").includes("text/html"),
      res.headers.get("content-type") ?? "none"],
    ["body is a Next page", res.text.includes("/_next/"), `${res.bytes} bytes`],
  ];
});

await leg("RA-2200e", "the installed toolchain is Next 16", async () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), "node_modules/next/package.json"), "utf8"),
  ) as { version?: unknown };
  return [["version 16.x", String(pkg.version).startsWith("16."), String(pkg.version)]];
});

process.exit(failures === 0 ? 0 : 1);
