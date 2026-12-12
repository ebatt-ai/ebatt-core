/**
 * §8.A EBATT-712: the probe kit's own runtime probe.
 *
 *   RA-PKa  GET / → 200 text/html, through probeFetch and the kit.
 *   RA-PKb  GET /api/auth/check with no cookie → 200 and `authenticated: false`.
 *
 * PROBE_KIT_SELFTEST=fail records one failing leg (a thrown error) and must exit 1;
 * PROBE_KIT_SELFTEST=empty records no leg and must exit 1. Neither self-test calls the preview.
 * The leg file runs all three and keeps the self-tests' deliberate FAIL marker out of the job
 * log, because scripts/ra-floor-guard.sh counts `FAIL  RA-`.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const HTTP_OK = 200;
const SELFTEST = process.env.PROBE_KIT_SELFTEST ?? "";

const probe = createProbe("EBATT-712 probe-kit");

async function legRoot(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}/`, {}, { label: "RA-PKa GET /" });
  if (res.status !== HTTP_OK) return `GET / returned ${res.status}, expected ${HTTP_OK}`;
  const type = res.headers.get("content-type") ?? "";
  return type.includes("text/html") ? null : `GET / content-type ${JSON.stringify(type)}, expected text/html`;
}

async function legAuthCheck(): Promise<LegVerdict> {
  const res = await probeFetch(`${BASE_URL}/api/auth/check`, {}, { label: "RA-PKb GET /api/auth/check" });
  if (res.status !== HTTP_OK) return `GET /api/auth/check returned ${res.status}, expected ${HTTP_OK}`;
  const body = JSON.parse(res.text) as { authenticated?: unknown };
  return body.authenticated === false
    ? null
    : `anonymous check returned authenticated=${JSON.stringify(body.authenticated)}`;
}

async function main(): Promise<void> {
  if (SELFTEST === "empty") return;
  if (SELFTEST === "fail") {
    await probe.leg("PK-selftest-fail", async () => {
      throw new Error("deliberate self-test failure");
    });
    return;
  }
  if (SELFTEST !== "") {
    probe.fail("PK-config", `unknown PROBE_KIT_SELFTEST=${JSON.stringify(SELFTEST)}`);
    return;
  }
  await probe.leg("PKa", legRoot);
  await probe.leg("PKb", legAuthCheck);
}

main()
  .catch((err: unknown) => probe.fail("PK-abort", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
