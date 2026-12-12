/**
 * Route tests for POST /api/webhooks/calcom (EBATT-283 Sprint 3).
 *
 * SPEC §5 Sprint 3 cases:
 *   1. bad signature → 401, no DB write;
 *   2. BOOKING_CREATED valid sig + metadata → 200 and the row is linked with
 *      calcom_booking_uid / scheduled_at / booking_status='booked';
 *   3. BOOKING_RESCHEDULED updates scheduled_at + booking_status='rescheduled',
 *      resolving the row by uid (no metadata);
 *   4. BOOKING_CANCELLED sets booking_status='cancelled';
 *   5. replay of the same BOOKING_CREATED is idempotent → 200;
 *   6. malformed JSON / bad schema → 400.
 * Plus route-contract edges: missing secret → 503; no resolvable row → 200
 * acknowledged (never 500); non-POST → 405.
 *
 * Pattern: vi __cloudflare-context__ global symbol + signed-body helper, matching
 * src/__tests__/api/atlas-ingest-route.test.ts and the S2 signature test.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const SECRET = "test-calcom-secret-ebatt-283";
const SIGNATURE_HEADER = "x-cal-signature-256";
const UID = "cal-booking-abc123";
const REQ_ID = "expreq-001";
const START_TIME = "2026-07-01T15:00:00.000Z";
const START_UNIX = 1782918000; // 2026-07-01T15:00:00Z in unix seconds (S2 round-trip)

const encoder = new TextEncoder();

/** Lowercase-hex HMAC-SHA256 of `body` under `secret` (the cal.com scheme). */
async function sign(body: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(body));
  return Array.from(new Uint8Array(mac))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// --- D1 mock: dispatches by SQL substring, records prepare/bind calls. ---
let prepareCalls: Array<{ sql: string; binds: unknown[] }> = [];
let findResult: { id: string; tenant_id: string } | null = null;
let updateChanges = 1;

function mkDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        prepareCalls.push({ sql, binds });
        return {
          first: vi.fn(async () =>
            sql.includes("SELECT id, tenant_id") ? findResult : null,
          ),
          run: vi.fn(async () => ({ success: true, meta: { changes: updateChanges } })),
          all: vi.fn(async () => ({ results: [] })),
        };
      },
    })),
  };
}

function installEnv(opts: { secret?: string | null } = {}): void {
  const secret = opts.secret === undefined ? SECRET : opts.secret;
  const env: Record<string, unknown> = { DB: mkDb() };
  if (secret !== null) env.CALCOM_WEBHOOK_SECRET = secret;
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = { env };
}

function buildEvent(
  triggerEvent: string,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  return { triggerEvent, payload };
}

async function postCalcom(
  rawBody: string,
  opts: { signWith?: string; signature?: string; omitHeader?: boolean } = {},
): Promise<NextRequest> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (!opts.omitHeader) {
    headers[SIGNATURE_HEADER] =
      opts.signature ?? (await sign(rawBody, opts.signWith ?? SECRET));
  }
  return new NextRequest("https://ebatt.ai/api/webhooks/calcom", {
    method: "POST",
    body: rawBody,
    headers,
  });
}

async function callPost(req: NextRequest) {
  const { POST } = await import("@/app/api/webhooks/calcom/route");
  return POST(req);
}

beforeEach(() => {
  prepareCalls = [];
  findResult = null;
  updateChanges = 1;
  installEnv();
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  vi.clearAllMocks();
});

describe("POST /api/webhooks/calcom", () => {
  it("case 1 — bad signature → 401 and performs no DB write", async () => {
    const body = JSON.stringify(
      buildEvent("BOOKING_CREATED", {
        uid: UID,
        startTime: START_TIME,
        metadata: { expertRequestId: REQ_ID },
      }),
    );
    // Signed with the wrong secret → constant-time compare fails.
    const res = await callPost(await postCalcom(body, { signWith: "the-wrong-secret" }));

    expect(res.status).toBe(401);
    expect(prepareCalls).toHaveLength(0); // no SELECT, no UPDATE
  });

  it("case 2 — BOOKING_CREATED with valid sig + metadata → 200 and links the row (booked)", async () => {
    const body = JSON.stringify(
      buildEvent("BOOKING_CREATED", {
        uid: UID,
        startTime: START_TIME,
        metadata: { expertRequestId: REQ_ID },
      }),
    );
    const res = await callPost(await postCalcom(body));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual({ received: true });

    // Resolved by metadata → no uid SELECT needed; one UPDATE with the booked status.
    expect(prepareCalls.some((c) => c.sql.includes("SELECT id, tenant_id"))).toBe(false);
    const update = prepareCalls.find((c) => c.sql.includes("UPDATE expert_requests"));
    expect(update).toBeDefined();
    // linkBookingToExpertRequest binds (uid, scheduledAt, status, id).
    expect(update?.binds).toEqual([UID, START_UNIX, "booked", REQ_ID]);
  });

  it("case 3 — BOOKING_RESCHEDULED with no metadata resolves by uid and sets rescheduled", async () => {
    findResult = { id: REQ_ID, tenant_id: "tenant-x" };
    const body = JSON.stringify(
      buildEvent("BOOKING_RESCHEDULED", { uid: UID, startTime: START_TIME }),
    );
    const res = await callPost(await postCalcom(body));

    expect(res.status).toBe(200);
    // Fell back to the uid lookup, then updated the resolved row.
    expect(prepareCalls.some((c) => c.sql.includes("WHERE calcom_booking_uid = ?"))).toBe(true);
    const update = prepareCalls.find((c) => c.sql.includes("UPDATE expert_requests"));
    expect(update?.binds).toEqual([UID, START_UNIX, "rescheduled", REQ_ID]);
  });

  it("case 4 — BOOKING_CANCELLED sets booking_status='cancelled'", async () => {
    const body = JSON.stringify(
      buildEvent("BOOKING_CANCELLED", {
        uid: UID,
        startTime: START_TIME,
        metadata: { expertRequestId: REQ_ID },
      }),
    );
    const res = await callPost(await postCalcom(body));

    expect(res.status).toBe(200);
    const update = prepareCalls.find((c) => c.sql.includes("UPDATE expert_requests"));
    expect(update?.binds).toEqual([UID, START_UNIX, "cancelled", REQ_ID]);
  });

  it("case 5 — replay of the same BOOKING_CREATED is idempotent (200, identical write)", async () => {
    const body = JSON.stringify(
      buildEvent("BOOKING_CREATED", {
        uid: UID,
        startTime: START_TIME,
        metadata: { expertRequestId: REQ_ID },
      }),
    );
    const first = await callPost(await postCalcom(body));
    const second = await callPost(await postCalcom(body));

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const updates = prepareCalls.filter((c) => c.sql.includes("UPDATE expert_requests"));
    expect(updates).toHaveLength(2);
    // Both writes bind the identical column values → same row state.
    expect(updates[0].binds).toEqual([UID, START_UNIX, "booked", REQ_ID]);
    expect(updates[1].binds).toEqual([UID, START_UNIX, "booked", REQ_ID]);
  });

  it("case 6a — malformed JSON (valid sig) → 400", async () => {
    const raw = "{not-json";
    const res = await callPost(await postCalcom(raw)); // signed over the raw bytes
    expect(res.status).toBe(400);
    expect(prepareCalls).toHaveLength(0);
  });

  it("case 6b — well-formed JSON failing the schema (unknown triggerEvent) → 400", async () => {
    const body = JSON.stringify(buildEvent("BOOKING_NONSENSE", { uid: UID, startTime: START_TIME }));
    const res = await callPost(await postCalcom(body));
    expect(res.status).toBe(400);
    expect(prepareCalls).toHaveLength(0);
  });

  it("edge — missing CALCOM_WEBHOOK_SECRET → 503 (config error, not 401)", async () => {
    installEnv({ secret: null });
    const body = JSON.stringify(
      buildEvent("BOOKING_CREATED", {
        uid: UID,
        startTime: START_TIME,
        metadata: { expertRequestId: REQ_ID },
      }),
    );
    const res = await callPost(await postCalcom(body));
    expect(res.status).toBe(503);
    expect(prepareCalls).toHaveLength(0);
  });

  it("edge — valid sig but no resolvable row → 200 acknowledged, no write (never 500)", async () => {
    findResult = null; // uid lookup misses
    const body = JSON.stringify(
      buildEvent("BOOKING_RESCHEDULED", { uid: "unknown-uid", startTime: START_TIME }),
    );
    const res = await callPost(await postCalcom(body));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual({ received: true });
    expect(prepareCalls.some((c) => c.sql.includes("UPDATE expert_requests"))).toBe(false);
  });

  it("edge — missing signature header → 401", async () => {
    const body = JSON.stringify(
      buildEvent("BOOKING_CREATED", { uid: UID, startTime: START_TIME, metadata: { expertRequestId: REQ_ID } }),
    );
    const res = await callPost(await postCalcom(body, { omitHeader: true }));
    expect(res.status).toBe(401);
    expect(prepareCalls).toHaveLength(0);
  });

  it("non-POST verbs → 405", async () => {
    const mod = await import("@/app/api/webhooks/calcom/route");
    expect((await mod.GET()).status).toBe(405);
    expect((await mod.PUT()).status).toBe(405);
    expect((await mod.DELETE()).status).toBe(405);
    expect((await mod.PATCH()).status).toBe(405);
  });

  it("ping — signed PING → 200 { received: true } and performs no DB write (EBATT-291)", async () => {
    const body = JSON.stringify(buildEvent("PING", { type: "Test" }));
    const res = await callPost(await postCalcom(body));
    const data = await res.json();

    expect(res.status).toBe(200);
    expect(data).toEqual({ received: true });
    // The ack returns before any SELECT/UPDATE — a PING carries nothing to link.
    expect(prepareCalls).toHaveLength(0);
  });

  it("ping — unsigned PING → 401 and performs no DB write (verify gate runs first) (EBATT-291)", async () => {
    const body = JSON.stringify(buildEvent("PING", { type: "Test" }));
    const res = await callPost(await postCalcom(body, { omitHeader: true }));

    expect(res.status).toBe(401);
    expect(prepareCalls).toHaveLength(0);
  });
});
