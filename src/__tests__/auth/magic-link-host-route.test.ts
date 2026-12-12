/**
 * EBATT-692 Sprint 2 (#1925 item 5): the magic-link email links to the host the request came from.
 *
 * Route-level: real `login/route.ts`, `signup/route.ts`, `user.ts`, `tenant.ts` and
 * `tenant-hosts.ts` over a fake D1 (modelled on `hostAwareDb` in
 * `src/__tests__/api/tenant-hosts.test.ts`). Only Resend's `fetch`, the lead-capture and
 * schedule-background helpers, and `next/server` are stubbed. The fake answers tenant lookups
 * by host/id, the login user lookup (`account_status = 'active'`), the signup existence query
 * (`null`), and succeeds every write.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
}));

vi.mock("@/lib/lead-pipeline/capture", () => ({
  captureLeadAsync: vi.fn(async () => {}),
}));

vi.mock("@/lib/schedule-background", () => ({
  scheduleBackground: vi.fn(),
}));

import { POST as loginPOST } from "@/app/api/auth/login/route";
import { POST as signupPOST } from "@/app/api/auth/signup/route";
import { _resetRollingWindow } from "@/lib/rate-limit/rolling-window";
import { TERMS_VERSION } from "@/lib/legal/versions";

type Row = Record<string, unknown>;

const EBATT_ROW: Row = {
  id: "ebatt",
  name: "eBatt.ai",
  domain: "ebatt.ai",
  display_name: "eBatt.ai",
  from_email: "eBatt.ai <reports@ebatt.ai>",
  reply_to_email: "support@ebatt.ai",
  cors_origin: "https://ebatt.ai",
  cookie_domain: "ebatt.ai",
  stripe_product_prefix: "eBatt.ai",
  source_site: "ebatt.ai",
  is_active: 1,
  hosts_json: '["ebatt.ai"]',
};

const KERERU_ROW: Row = {
  ...EBATT_ROW,
  id: "kereru",
  name: "Kereru Power",
  domain: "kereru.example",
  display_name: "Kereru Power",
  cors_origin: "https://kereru.example",
  cookie_domain: "kereru.example",
  source_site: "kereru.example",
  hosts_json: '["kr.example","kereru.example"]',
};

const TENANT_ROWS = [EBATT_ROW, KERERU_ROW];

const LOGIN_EMAIL = "ra692-login@example.test";
const CF_CTX = Symbol.for("__cloudflare-context__");

/** The login account's home tenant; set to the case's Host tenant so admitOnSite admits it. */
let loginHomeTenant = "ebatt";
let writes: Array<{ sql: string; args: unknown[] }> = [];

function tenantByHost(host: string): Row | null {
  return (
    TENANT_ROWS.find((r) => r.domain === host) ??
    TENANT_ROWS.find((r) => (JSON.parse(r.hosts_json as string) as string[]).includes(host)) ??
    null
  );
}

const DB = {
  prepare: (sql: string) => {
    let args: unknown[] = [];
    const stmt = {
      bind: (...a: unknown[]) => {
        args = a;
        return stmt;
      },
      first: async (): Promise<Row | null> => {
        // TENANT_BY_ID_SQL; the host SQL binds ?1 with "t.id = (SELECT …)".
        if (sql.includes("t.id = ?")) {
          return TENANT_ROWS.find((r) => r.id === args[0]) ?? null;
        }
        if (sql.includes("FROM tenants")) {
          return tenantByHost(String(args[0]));
        }
        // initiateLogin's lookup (user.ts:255); signup's existence query has no such predicate.
        if (sql.includes("account_status = 'active'")) {
          return {
            id: "u-ra692-login",
            email: LOGIN_EMAIL,
            email_verified: 1,
            first_name: "RA",
            tenant_id: loginHomeTenant,
            role: "user",
            account_status: "active",
          };
        }
        return null;
      },
      run: async () => {
        writes.push({ sql, args });
        return { success: true };
      },
      all: async () => ({ results: [], success: true }),
    };
    return stmt;
  },
};

const env = { DB, RESEND_API_KEY: "test-resend-key" } as never;

interface SentEmail {
  html: string;
  text: string;
}
let sent: SentEmail[] = [];

beforeEach(() => {
  _resetRollingWindow();
  loginHomeTenant = "ebatt";
  writes = [];
  sent = [];
  (globalThis as Record<symbol, unknown>)[CF_CTX] = { env };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)) as SentEmail);
      return new Response("{}", { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as Record<symbol, unknown>)[CF_CTX];
});

function makeRequest(
  host: string,
  body: Record<string, unknown>,
  forwardedFor = "203.0.113.1",
): NextRequest {
  return {
    headers: new Headers({ Host: host, "x-forwarded-for": forwardedFor }),
    json: async () => body,
  } as unknown as NextRequest;
}

async function login(
  host: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const req = makeRequest(host, { email: LOGIN_EMAIL });
  const res = (await loginPOST(req)) as unknown as {
    status: number;
    body: Record<string, unknown>;
  };
  return { status: res.status, body: res.body };
}

async function signup(
  host: string,
  forwardedFor: string,
): Promise<{ status: number; body: Record<string, unknown> }> {
  const req = makeRequest(
    host,
    {
      email: "ra692-signup@example.test",
      first_name: "RA",
      last_name: "692",
      consent: true,
      terms_accepted: true,
      terms_version: TERMS_VERSION,
    },
    forwardedFor,
  );
  const res = (await signupPOST(req)) as unknown as {
    status: number;
    body: Record<string, unknown>;
  };
  return { status: res.status, body: res.body };
}

const bodyText = (email: SentEmail): string => `${email.html}\n${email.text}`;

describe("magic-link email host at the route level", () => {
  it("links a Kereru Power login to https://kereru.example and never to the home host", async () => {
    loginHomeTenant = "kereru";
    const r = await login("kereru.example");
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain("https://kereru.example/auth/login?token=");
    expect(sent[0].text).toContain("https://kereru.example/auth/login?token=");
    expect(bodyText(sent[0])).not.toContain("https://ebatt.ai/auth/login");
  });

  it("links an ebatt.ai login to https://ebatt.ai", async () => {
    loginHomeTenant = "ebatt";
    const r = await login("ebatt.ai");
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain("https://ebatt.ai/auth/login?token=");
    expect(sent[0].text).toContain("https://ebatt.ai/auth/login?token=");
  });

  it("never uses localhost as the link host", async () => {
    loginHomeTenant = "ebatt";
    const r = await login("localhost:8788");
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(bodyText(sent[0])).toContain("https://ebatt.ai/auth/login?token=");
    expect(bodyText(sent[0])).not.toContain("localhost");
  });

  it("falls back to ebatt.ai for an unregistered Host and never echoes that Host", async () => {
    const rawHost = "ra692-unregistered.invalid";
    loginHomeTenant = "ebatt";
    const r = await login(rawHost);
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(bodyText(sent[0])).toContain("https://ebatt.ai/auth/login?token=");
    expect(bodyText(sent[0])).not.toContain(rawHost);
  });

  it("links a Kereru Power signup verification to https://kereru.example", async () => {
    const r = await signup("kereru.example", "203.0.113.11");
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain("https://kereru.example/auth/verify?token=");
    expect(sent[0].text).toContain("https://kereru.example/auth/verify?token=");
    expect(writes.some((w) => w.sql.includes("INSERT INTO users"))).toBe(true);
  });

  it("links an ebatt.ai signup verification to https://ebatt.ai", async () => {
    const r = await signup("ebatt.ai", "203.0.113.12");
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(1);
    expect(sent[0].html).toContain("https://ebatt.ai/auth/verify?token=");
    expect(sent[0].text).toContain("https://ebatt.ai/auth/verify?token=");
  });
});
