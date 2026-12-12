/**
 * EBATT-222 Sprint 1 — intent starter-prompt addendum + registry.
 *
 * Covers (11 cases):
 *  1. addendum injected into the system prompt on the first turn
 *  2. addendum dropped on subsequent turns (continuity preserved)
 *  3. autoInvokeTool hint reflected in the system prompt on the first turn
 *  4. starter-prompts registry parses via Zod (version + all intents present)
 *  5. unknown / missing intent falls back to `resume`
 *  6. anonymous request never carries the addendum into the system prompt
 *  7. addendum + tool hint injected on the REAL first turn (lone user reply) —
 *     the as-built Sprint-2 presentational opener never enters the messages
 *     array, so the only POST is `messages: [{ role: "user" }]` (regression)
 *  8. parseIntent('design-room') resolves to design-room (EBATT-255)
 *  9. registry parses with the design-room entry and exposes its opener (EBATT-255)
 * 10. expert-review entry is honest and points to a real surface (EBATT-260)
 * 11. no starter prompt names a fixture project (#976, EBATT-551)
 *
 * The intent fixtures use `pick-battery` / `recommendBatteries` because
 * `design-package` was withdrawn by EBATT-551.
 *
 * Like chat-route.test.ts, this mocks `streamText` and inspects the captured
 * `system` arg — it does NOT exercise a real LLM call.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
// EBATT-564 (#1278): load the chat route's module graph and the intents registry
// ONCE, during collection, instead of after a module-registry reset inside every case's
// 10 s hook or inside a case body. The vi.mock calls below are hoisted above these
// imports.
import * as providerMod from "@/lib/ai/provider";
import * as routeMod from "@/app/api/v1/ai/chat/route";
import { KNOWN_INTENTS, STARTER_PROMPTS, parseIntent } from "@/lib/ai/intents";

// Mock next/server
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
  NextRequest: vi.fn(),
}));

vi.mock("@/lib/build-version", () => ({ BUILD_VERSION: "test-version" }));

// Mock auth middleware — tests flip the resolved value per-case.
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
  authenticateRequestAllowAnon: (...args: unknown[]) => mockAuth(...args),
}));

vi.mock("@/lib/rate-limit/rolling-window", () => ({
  checkRollingWindow: vi.fn(() => ({ allowed: true, retryAfterSec: 0 })),
  recordHit: vi.fn(),
}));

vi.mock("@/lib/auth/fingerprint", () => ({
  extractFingerprintInputs: vi.fn(() => ({ userAgent: null, ip: null, acceptLanguage: null })),
  computeFingerprint: vi.fn(async () => "fp-test"),
}));

vi.mock("@/lib/ai/provider", () => ({
  createProvider: vi.fn(() => vi.fn()),
  getAIEnv: vi.fn(),
  DEFAULT_MODEL: "claude-sonnet-4-5-20250514",
  FAST_MODEL: "claude-haiku-4-5-20251001",
  // EBATT-477 Sprint 1: the AI tools (via the route) import UTILITY_MODEL;
  // the mock must export it or the route's import graph throws under vitest.
  UTILITY_MODEL: "claude-sonnet-4-5-20250514",
  // EBATT-928 Sprint 1: provider-options imports all four lane ids; the mock must export
  // INTERVIEWER_MODEL too or the route's import graph throws under vitest.
  INTERVIEWER_MODEL: "claude-sonnet-4-5-20250514",
}));

// Mock streamText — capture args to inspect the assembled system prompt.
const mockStreamText = vi.fn((_opts: unknown) => ({
  toTextStreamResponse: vi.fn(() => new Response("streamed", { status: 200 })),
  toUIMessageStreamResponse: vi.fn(() => new Response("streamed-ui", { status: 200 })),
}));
vi.mock("ai", () => ({
  streamText: (opts: unknown) => mockStreamText(opts),
  stepCountIs: (n: number) => ({ type: "stepCount", count: n }),
  convertToModelMessages: async (msgs: unknown[]) =>
    msgs.map((m: any) => ({
      role: m.role,
      content:
        m.parts?.filter((p: any) => p.type === "text").map((p: any) => ({ type: "text", text: p.text })) ??
        m.content,
    })),
  tool: (t: unknown) => t,
}));

vi.mock("server-only", () => ({}));
// EBATT-683 Sprint 2: the route filters its tools by the site's owner-org access. Pin the
// operator access (every manifest tool) so this file's tool sets are today's; the filter stays real.
vi.mock("@/lib/ai/tool-manifest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tool-manifest")>()),
  siteToolAccessOrClosed: vi.fn(async () => ({ kind: "operator" })),
}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(() => null),
}));
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(() => ({ batteries: [], pagination: { page: 1, limit: 10, total: 0, total_pages: 0 } })),
  getBatteryById: vi.fn(() => null),
  getManufacturers: vi.fn(() => []),
}));
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));
vi.mock("@/lib/ai/context-pruner", () => ({
  pruneMessages: (msgs: unknown[]) => msgs,
  pruneModelMessages: (msgs: unknown[]) => msgs,
}));

function createMockRequest(body: unknown): any {
  return {
    headers: new Headers({ "Content-Type": "application/json" }),
    json: () => Promise.resolve(body),
    url: "https://ebatt.ai/api/v1/ai/chat",
  };
}

const AUTHED = {
  success: true,
  anon: false,
  context: { userId: "user-1", email: "test@example.com", authMethod: "session", tenantId: "ebatt", rateLimitTier: "free" },
  tenant: { id: "ebatt", name: "eBatt.ai" },
};

const ANON = {
  success: true,
  anon: true,
  context: { userId: "", tenantId: "ebatt" },
  // The real anon branch carries the tenant too (AuthResultAllowAnon); the route reads it (EBATT-683).
  tenant: { id: "ebatt", name: "eBatt.ai" },
  anonCookieToSet: undefined,
};

const VALID_ENV = {
  ANTHROPIC_API_KEY: "sk-ant-test",
  DB: { prepare: vi.fn() },
};

const ADDENDUM =
  "The user wants to pick a battery. Use the project's IEEE 485 result + chemistry preference to invoke `recommendBatteries` and present the top 5.";

/** Unique phrase the route appends for the autoInvokeTool hint (§2.3 / §11.1). */
function toolHint(tool: string): string {
  return `As your first action this turn, invoke the \`${tool}\` tool`;
}

/**
 * Read the assembled system prompt from the most recent streamText call.
 *
 * EBATT-477 Sprint 5 made `system` a two-block SystemModelMessage[] (a static
 * cached prefix plus a volatile tail) instead of one concatenated string, so the
 * previous `String(opts.system)` yielded "[object Object],[object Object]".
 * Every case below asserts PRESENCE, not position, so flattening the blocks
 * preserves their intent exactly — no assertion was weakened or re-pointed.
 *
 * That old coercion also made case 2's `.not.toContain` pass VACUOUSLY: no
 * substring is ever found in "[object Object],[object Object]". Flattening
 * restores it to a real assertion.
 */
function capturedSystemPrompt(): string {
  expect(mockStreamText).toHaveBeenCalled();
  const opts = (mockStreamText.mock.calls.at(-1) as any[])[0];
  const system = opts.system;
  if (Array.isArray(system)) {
    return system.map((block: { content?: string }) => block.content ?? "").join("\n\n---\n\n");
  }
  return String(system ?? "");
}

// Advanced 61 s per case (beyond the route's 60 s per-user window, route.ts:66-90),
// which now lives as long as this file.
let clockMs = Date.now();
afterAll(() => {
  vi.useRealTimers();
});

describe("EBATT-222 chat-route intent addendum injection", () => {
  const { POST } = routeMod;
  const getAIEnv: any = vi.mocked(providerMod.getAIEnv);

  // resetAllMocks returns every vi.fn to its creation-time implementation, as the
  // re-run vi.mock factories used to.
  beforeEach(() => {
    vi.resetAllMocks();
    clockMs += 61_000;
    vi.setSystemTime(clockMs);
    getAIEnv.mockReturnValue(VALID_ENV);
  });

  it("case 1: injects the addendum on the first turn (lone synthetic assistant opener)", async () => {
    mockAuth.mockResolvedValue(AUTHED);
    const req = createMockRequest({
      messages: [{ role: "assistant", content: "Looking at your project — let me check the package." }],
      intentSystemAddendum: ADDENDUM,
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(capturedSystemPrompt()).toContain(ADDENDUM);
  });

  it("case 2: drops the addendum on a subsequent turn (real exchange exists)", async () => {
    mockAuth.mockResolvedValue(AUTHED);
    const req = createMockRequest({
      messages: [
        { role: "assistant", content: "Looking at your project — let me check the package." },
        { role: "user", content: "Yes, go ahead." },
      ],
      intentSystemAddendum: ADDENDUM,
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(capturedSystemPrompt()).not.toContain(ADDENDUM);
  });

  it("case 3: reflects the autoInvokeTool hint in the system prompt on the first turn", async () => {
    mockAuth.mockResolvedValue(AUTHED);
    const req = createMockRequest({
      messages: [{ role: "assistant", content: "Opener." }],
      intentSystemAddendum: ADDENDUM,
      autoInvokeTool: "recommendBatteries",
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(capturedSystemPrompt()).toContain(toolHint("recommendBatteries"));
  });

  it("case 4: starter-prompts registry parses via Zod with all intents present", async () => {
    expect(STARTER_PROMPTS.version).toBe(1);
    for (const intent of KNOWN_INTENTS) {
      expect(STARTER_PROMPTS.prompts[intent]).toBeDefined();
    }
    expect(STARTER_PROMPTS.prompts["pick-battery"].auto_invoke_tool).toBe("recommendBatteries");
    expect(Object.keys(STARTER_PROMPTS.prompts)).not.toContain("design-package");
    expect(STARTER_PROMPTS.prompts["resume"].system_addendum).toBe("");
  });

  it("case 5: unknown or missing intent falls back to 'resume'", async () => {
    expect(parseIntent("totally-unknown")).toBe("resume");
    expect(parseIntent(null)).toBe("resume");
    expect(parseIntent("")).toBe("resume");
    expect(parseIntent("design-package")).toBe("resume"); // withdrawn by EBATT-551 (D4)
    expect(parseIntent("ieee485-sizing")).toBe("ieee485-sizing");
  });

  // EBATT-255 Sprint 6 — design-room intent registration.
  it("case 8 (EBATT-255): parseIntent('design-room') returns 'design-room', not the resume fallback", async () => {
    expect(parseIntent("design-room")).toBe("design-room");
  });

  it("case 9 (EBATT-255): registry parses with the new design-room entry (refine passes) and exposes its opener", async () => {
    // The .refine requires every KNOWN_INTENTS key present — module import would
    // throw if design-room were missing from starter-prompts.json (R1 guard).
    expect(KNOWN_INTENTS).toContain("design-room");
    expect(STARTER_PROMPTS.prompts["design-room"]).toBeDefined();
    expect(STARTER_PROMPTS.prompts["design-room"].assistant_opener).toContain(
      "lay out your battery room",
    );
    expect(STARTER_PROMPTS.prompts["design-room"].auto_invoke_tool).toBeNull();
  });

  it("case 6: anonymous request never carries the addendum into the system prompt", async () => {
    mockAuth.mockResolvedValue(ANON);
    const req = createMockRequest({
      messages: [{ role: "assistant", content: "Opener." }],
      intentSystemAddendum: ADDENDUM,
      autoInvokeTool: "recommendBatteries",
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const system = capturedSystemPrompt();
    expect(system).not.toContain(ADDENDUM);
    expect(system).not.toContain(toolHint("recommendBatteries"));
  });

  it("case 7: injects the addendum + tool hint on the REAL first turn (lone user reply to the presentational opener)", async () => {
    // As-built Sprint 2 renders the intent opener presentationally — it never
    // enters the useChat messages array — so the first (and only) POST on the
    // deep-link landing carries `messages: [{ role: "user" }]`. The addendum
    // MUST still inject; otherwise the model gets the reply with zero intent
    // context and FR-wiz-1/2 are dead end-to-end.
    mockAuth.mockResolvedValue(AUTHED);
    const req = createMockRequest({
      messages: [{ role: "user", content: "Yes, go ahead." }],
      intentSystemAddendum: ADDENDUM,
      autoInvokeTool: "recommendBatteries",
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
    const system = capturedSystemPrompt();
    expect(system).toContain(ADDENDUM);
    expect(system).toContain(toolHint("recommendBatteries"));
  });

  // EBATT-260 — expert-review honesty guard (#307).
  it("case 10 (EBATT-260): expert-review entry is honest — no placeholder, points to a real surface", async () => {
    const entry = STARTER_PROMPTS.prompts["expert-review"];
    const text = `${entry.system_addendum}\n${entry.assistant_opener}`.toLowerCase();
    // The dishonest placeholder and the false "coming soon" framing must be gone.
    expect(text).not.toContain("placeholder");
    expect(text).not.toContain("ebatt-225");
    expect(text).not.toContain("coming soon");
    expect(text).not.toContain("future release");
    // It must point the user at a real human-review surface.
    expect(text).toContain("contact");
    // No tool is auto-invoked for this intent.
    expect(entry.auto_invoke_tool).toBeNull();
  });

  // EBATT-551 (#976) — the withdrawn design-package opener named a fixture project.
  it("case 11 (EBATT-551, #976): no starter prompt names a fixture project", async () => {
    const FIXTURE_PROJECT_NAMES = ["Data Center Alpha"];
    // Non-vacuity: an empty registry must not pass the loop below.
    expect(Object.keys(STARTER_PROMPTS.prompts).length).toBeGreaterThan(0);
    for (const [intent, entry] of Object.entries(STARTER_PROMPTS.prompts)) {
      for (const name of FIXTURE_PROJECT_NAMES) {
        expect(entry.system_addendum, intent).not.toContain(name);
        expect(entry.assistant_opener, intent).not.toContain(name);
      }
    }
  });
});
