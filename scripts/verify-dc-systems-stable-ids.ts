/**
 * EBATT-717 §8.A Runtime Acceptance — stable dc_systems ids and standard-system visibility.
 * Browser-free, against a Workers preview whose local D1 is migrated through 0104:
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- dc-systems-stable-ids
 * Legs RA-717f–e: a code-less import is refused and changes nothing (f); the export re-imported
 * with three fixtures keeps every seeded id and gives the fixtures higher ids (a); a changed
 * fixture becomes a new version and its old product is hidden from another org (b); an omitted
 * fixture is withdrawn and a later publisher insert gets a higher id (c); one product per row and
 * every public product published (d); a signed-in caller sees standard systems, an anonymous one
 * does not (e). The fixture, identities, seed, cleanup and leg bodies live in
 * scripts/lib/ebatt-717-stable-ids-legs.ts (the 715 split precedent).
 * Local-only: a non-local BASE_URL is one FAIL before any seed, because the probe writes the local
 * D1 file directly. Cleanup matches the RA717- namespace by reading codes and filtering in JS,
 * never a SQL LIKE. The custodian fixtures enter through the import only. `--seed-only` seeds,
 * reads the fixture rows back, cleans up and exits (S40).
 */
import { randomUUID } from "node:crypto";
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { createStableIdFixture } from "./lib/ebatt-717-stable-ids-legs";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const RUN = randomUUID();

/** All three identities ride the `ebatt` site tenant; acting_org_id selects org_ebatt / P / T. */
const probe = createProbe("EBATT-717");
const fixture = createStableIdFixture({
  baseUrl: BASE_URL,
  timeoutMs: TIMEOUT_MS,
  run: RUN,
  operator: { id: `op-717-${RUN}`, email: `ra717-${RUN}-op@example.test`, session: `717s-${RUN}-op` },
  publisher: {
    userId: `pb-717-${RUN}`, email: `ra717-${RUN}-pb@example.test`,
    session: `717s-${RUN}-pb`, orgId: `org_717p_${RUN}`,
  },
  third: {
    userId: `t-717-${RUN}`, email: `ra717-${RUN}-t@example.test`,
    session: `717s-${RUN}-t`, orgId: `org_717t_${RUN}`,
  },
});
let seeded = false;

/** S40: seed, read the fixture rows and their products back, clean up; records no leg. */
function seedOnly(): number {
  const result = fixture.seedOnlyCheck();
  if (!result.ok) {
    console.error(`seed-only failed: ${result.detail}`);
    return 1;
  }
  console.log(`seed-only: ${result.detail}`);
  return 0;
}

async function main(): Promise<void> {
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("717-setup", `refusing non-local target ${host}: this probe seeds the local D1`);
    probe.finish();
    return;
  }
  try {
    // One bounded request first: a preview that is not up fails here, not in leg f (#557).
    await probeFetch(`${BASE_URL}/api/auth/check`, { method: "GET" }, {
      timeoutMs: TIMEOUT_MS, label: "EBATT-717 preview liveness",
    });
    fixture.assertMigration();
    fixture.cleanup();
    fixture.seed();
    seeded = true;
    await probe.leg("717f", fixture.legs.f);
    await probe.leg("717a", fixture.legs.a);
    await probe.leg("717b", fixture.legs.b);
    await probe.leg("717c", fixture.legs.c);
    await probe.leg("717d", fixture.legs.d);
    await probe.leg("717e", fixture.legs.e);
  } catch (error) {
    probe.fail("717-setup", errorText(error));
  } finally {
    if (seeded) fixture.cleanup();
  }
  console.log(`EBATT-717 left ${fixture.leftBehind()} RA717- dc_systems row(s).`);
  probe.finish();
}

if (process.argv.includes("--seed-only")) {
  process.exit(seedOnly());
} else {
  main().catch((error: unknown) => {
    console.error(`FAIL  RA-717 — probe aborted: ${errorText(error)}`);
    process.exit(1);
  });
}
