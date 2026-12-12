/**
 * EBATT-434 §8.A runtime acceptance (#790) — browser-free leg.
 *
 * WHAT THE SPEC CHANGES. `runIEEE485Calculation` (workflow-tools.ts) now hands
 * the model `energyCapacityKwh`, not the bare `energyCapacity`. The engine field
 * on `IEEE485Result` is deliberately NOT renamed (spec §7.3).
 *
 * WHY A RUNTIME PROBE AT ALL. The one realistic way to get this wrong is an
 * over-eager find-and-replace that also renames the engine field. That
 * compiles, passes every unit test updated in the same sweep, and silently
 * breaks every client of `POST /api/v1/calculate/ieee485`, which returns the raw
 * `IEEE485Result` through `apiSuccess`. Only a real request against a real edge
 * catches it — the drawings-500 discipline (#304).
 *
 * WHAT IT PROVES — three things, and no more:
 *   T1  GET /tools/ieee-485-battery-sizing is not 5xx. `shared/types.ts` is
 *       marked "safe for client import" in its own header, so a malformed edit
 *       there can break the client bundle in a way jsdom never sees.
 *   T2  POST /api/v1/calculate/ieee485 returns 200, `result.energyCapacity` is
 *       still a positive number, and `result` has NO `energyCapacityKwh`. This
 *       is the load-bearing leg: it is the containment check on the rename.
 *   T3  POST /api/v1/ai/chat resolves its MODULE GRAPH. `createAllTools` is
 *       imported at MODULE scope by that route, and it merges
 *       `createWorkflowTools` — so a `workflow-tools.ts` that fails to import
 *       500s the route before the handler runs. A 400 is a PASS here: it proves
 *       the module graph resolved. So is the 503 `AI service not configured`
 *       branch — it is returned from INSIDE the handler when no
 *       ANTHROPIC_API_KEY is bound, and CI binds none (which is why no other
 *       chat-route probe is wired into this workflow). Every OTHER 5xx still
 *       fails, including a 500 that happens to carry the same phrase.
 *
 * WHAT IT DOES NOT PROVE, stated so nobody reports it as covered: no assertion
 * here reads the `runIEEE485Calculation` payload itself. Reaching it needs a
 * model to CHOOSE to call the tool against a D1 workflow already in the
 * `load-profile` phase — non-deterministic and LLM-billed. The payload key is
 * held by the unit pins in `src/__tests__/ai/workflow-tools.test.ts`; this
 * probe holds the BLAST RADIUS, the part a mock cannot check.
 *
 * QUOTA. Both POSTs are cookie-free and no `Set-Cookie` is threaded between
 * legs, so each mints its OWN anon id with its own free uses. Keep `probeFetch`
 * at its default `retries: 0`: a retry burns a second free use of the SAME id
 * and can turn a 200 into a 429.
 *
 * T3 MUST NOT ASSERT 200. The chat route is LLM-backed and metered; a 200 would
 * spend a real model call. The deliberately invalid body below short-circuits
 * to a validation error long before any provider call.
 *
 * Prereqs: `npm ci`; `npx wrangler d1 migrations apply DB --local --config
 * wrangler.jsonc`; `npm run preview:local -- --port 8788`; then
 * `BASE_URL=http://localhost:8788 npm run verify:runtime:ieee485-tool-unit`
 * (or `BASE_URL=https://ebatt.ai …` against the deployed edge).
 * Exit 0 = every assertion passed; exit 1 = at least one failed.
 */

import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const UI_PATH = "/tools/ieee-485-battery-sizing";
const CALC_PATH = "/api/v1/calculate/ieee485";
const CHAT_PATH = "/api/v1/ai/chat";

/**
 * 10 kVA AC / PF 1 / 480 min / 48 V VRLA at 25 °C. Literal per the probe
 * convention: no `src/` and no `e2e/` imports in a probe (`e2e/fixtures/
 * ieee485-compute.ts` is a Playwright helper and imports `Page`, so it is not
 * importable here). No expected energy FIGURE is pinned — nobody executed the
 * engine against this body, and pinning an unexecuted number would be a
 * confabulation. The containment property is what T2 exists to prove.
 */
const CALC_BODY = {
  loads: [
    {
      id: 1,
      type: "ac",
      power: 10,
      current: 0,
      startTime: 0,
      endTime: 480,
      duration: 480,
      powerFactor: 1,
      inverterEfficiency: 1,
      description: "EBATT-434 tool-payload unit-label probe",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

/**
 * Deliberately missing `messages`, so the route answers with its
 * `validation_error` branch instead of reaching the provider. Liveness is the
 * whole point of T3; spending a model call to learn the same fact is not.
 */
const CHAT_BODY = { ebatt434: "module-graph liveness probe, no model call" };

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  RA-${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

async function main(): Promise<void> {
  console.log(
    `[§8.A] EBATT-434 tool-payload unit-label gate against ${BASE_URL}`,
  );

  // ── T1: the calculator route still boots with the annotated shared type. ──
  const page = await probeFetch(
    `${BASE_URL}${UI_PATH}`,
    { method: "GET" },
    { label: "§8.A EBATT-434 IEEE 485 tool page GET" },
  );
  check(
    `T1 GET ${UI_PATH} is 2xx/3xx (not 5xx)`,
    page.status >= 200 && page.status < 400,
    `got ${page.status}, ${page.bytes} bytes`,
  );

  // ── T2: the rename did NOT leak into the public API contract. ─────────────
  const calc = await probeFetch(
    `${BASE_URL}${CALC_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CALC_BODY),
    },
    { label: "§8.A EBATT-434 anonymous compute POST" },
  );
  let calcBody: unknown = null;
  try {
    calcBody = JSON.parse(calc.text);
  } catch {
    /* a non-JSON body is itself the failure surface asserted below */
  }
  // Strict 200, not "2xx" and not "< 500": a 429 means the anon quota engaged
  // and the sizing arithmetic never ran, so a loose check proves nothing.
  check(
    `T2a POST ${CALC_PATH} === 200 (not 429 — a 429 means the arithmetic never ran)`,
    calc.status === 200,
    `got ${calc.status} ${calc.text.slice(0, 400)}`,
  );
  const result = (calcBody as { result?: Record<string, unknown> })?.result ?? {};
  const energy = result.energyCapacity;
  check(
    "T2b result.energyCapacity is still a positive finite number",
    typeof energy === "number" && Number.isFinite(energy) && energy > 0,
    `got ${JSON.stringify(energy)}. An absent field means the EBATT-434 ` +
      "rename leaked out of the AI tool payload into IEEE485Result, which is a " +
      "BREAKING change for every client reading body.result.energyCapacity",
  );
  check(
    "T2c result has NO energyCapacityKwh (the rename stayed inside the tool payload)",
    !Object.prototype.hasOwnProperty.call(result, "energyCapacityKwh"),
    `got ${JSON.stringify(result.energyCapacityKwh)}. The unit-bearing key ` +
      "belongs to the runIEEE485Calculation payload ONLY — spec §7.3 forbids " +
      "renaming the engine field, which this response returns verbatim",
  );
  if (typeof energy === "number") {
    // Recorded, not pinned — see the CALC_BODY note.
    console.log(`      observed result.energyCapacity: ${energy} kWh`);
  }

  // ── T3: the edited tool registry still imports on the edge. ───────────────
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHAT_BODY),
    },
    { label: "§8.A EBATT-434 chat route module-graph liveness POST" },
  );
  // The chat route answers 503 `AI service not configured` when getAIEnv() finds no
  // ANTHROPIC_API_KEY (src/lib/ai/provider.ts:49). That branch is returned from INSIDE
  // the POST handler, so reaching it proves createAllTools imported at module scope —
  // which is the entirety of what T3 asserts. CI supplies no key (which is why no other
  // chat-route probe is wired into this workflow), and an import failure cannot produce
  // this envelope: the module would never load to build it.
  const chatUnconfigured =
    chat.status === 503 && chat.text.includes("AI service not configured");
  check(
    `T3 POST ${CHAT_PATH} module graph imports (non-5xx, or the no-key 503)`,
    chat.status > 0 && (chat.status < 500 || chatUnconfigured),
    `got ${chat.status} ${chat.text.slice(0, 400)}. A 5xx other than the no-key ` +
      "503 means the edited workflow-tools.ts failed to import, breaking the " +
      "registry the chat route loads via createAllTools at module scope",
  );
  if (chatUnconfigured) {
    console.log(
      "      T3 note: no ANTHROPIC_API_KEY in this environment. The 503 came from " +
        "inside the handler, so the module graph is proven imported.",
    );
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED: ${failures.join(", ")}`);
    process.exit(1);
  }
  console.log(
    "\n[§8.A] EBATT-434 runtime assertions passed (T1, T2, T3). The " +
      "runIEEE485Calculation payload itself is NOT covered here — see the header.",
  );
}

// An unreachable preview makes probeFetch THROW rather than return a status.
// Catch it explicitly so the failure is a labelled [§8.A] line and a
// deterministic exit 1, not an unhandled-rejection stack trace.
void main().catch((err: unknown) => {
  console.error(
    `\n[§8.A] FAILED: transport error before all assertions ran — ${String(err)}`,
  );
  process.exit(1);
});
