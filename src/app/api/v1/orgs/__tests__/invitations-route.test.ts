/**
 * EBATT-669 Sprint 4: POST /api/v1/orgs/current/invitations.
 *
 * `authenticateRequest`, `@/lib/orgs/invitations` and `@/lib/orgs/invitation-email` are mocked;
 * the real route, `orgAdminDenial`/`roleGrantDenial`, `requestTenant`, the envelope helpers and the
 * `__cloudflare-context__` env read run.
 *
 * The route keeps its limiter map module-private, so each test re-imports a fresh module
 * (`vi.resetModules` + dynamic import) — the documented isolation (plan F4.4).
 *
 * Proves: 503/401; 403 before 400 for a member with a bad body; an admin granting owner is 403 and
 * never writes; 400 for a bad or extra-key body; 409 already_member; 403 for a forbidden write
 * (Sprint 3 A2); 201 with emailSent true/false; the body defaults; the 11th invite in a minute is
 * 429 while another user still gets 201; and the tenant plus RESEND_API_KEY reaching the sender.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { ActorContext } from "@/lib/orgs/actor-context";

const mockAuth = vi.fn();
const mockCreateInvitation = vi.fn();
const mockSendInvitationEmail = vi.fn();

vi.mock("@/lib/api/auth-middleware", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/auth-middleware")>();
  return { ...actual, authenticateRequest: (...args: unknown[]) => mockAuth(...args) };
});
vi.mock("@/lib/orgs/invitations", () => ({
  createInvitation: (...args: unknown[]) => mockCreateInvitation(...args),
}));
vi.mock("@/lib/orgs/invitation-email", () => ({
  sendInvitationEmail: (...args: unknown[]) => mockSendInvitationEmail(...args),
}));

type PostHandler = (request: NextRequest) => Promise<Response>;
const loadPost = async (): Promise<PostHandler> =>
  (await import("@/app/api/v1/orgs/current/invitations/route")).POST as PostHandler;

const CTX = Symbol.for("__cloudflare-context__");
const TENANT = {
  id: "kereru", name: "Kereru Power", domain: "kereru.example", displayName: "Kereru Power",
  fromEmail: "Kereru Power <reports@kereru.example>", replyToEmail: "support@kereru.example",
  corsOrigin: "https://kereru.example", cookieDomain: "kereru.example",
  stripeProductPrefix: "kereru", sourceSite: "kereru.example",
};
const KERERU_ORG = { id: "org_kereru", slug: "kereru", kind: "business" as const, name: "Kereru Power" };

const actorFor = (membershipRole: "owner" | "admin" | "member" | "viewer"): ActorContext => ({
  org: KERERU_ORG, membershipRole, projectAccess: "own", canSeeCost: false,
  capabilities: [], isOperatorStaff: false,
});

const INVITATION = {
  id: "inv_1", email: "invitee@example.test", role: "member" as const,
  projectAccess: "team" as const, expiresAt: "2026-11-22 10:00:00", expired: false,
};

const VALID_BODY = { email: "invitee@example.test", role: "member", projectAccess: "team" };

const request = (body?: unknown): NextRequest =>
  new NextRequest("https://kereru.example/api/v1/orgs/current/invitations", {
    method: "POST",
    ...(body === undefined ? {} : {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json" },
    }),
  });

function auth(actor: ActorContext, userId = "user-1") {
  return {
    success: true,
    tenant: TENANT,
    context: {
      authMethod: "session", userId, email: "u@example.test",
      tenantId: "kereru", sessionId: "sess-1", actor,
    },
  };
}

const reply = async (res: Response) => res.json();

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  (globalThis as Record<symbol, unknown>)[CTX] = { env: { DB: {}, RESEND_API_KEY: "test-key" } };
  mockAuth.mockResolvedValue(auth(actorFor("owner")));
  mockCreateInvitation.mockResolvedValue({ kind: "created", invitation: INVITATION });
  mockSendInvitationEmail.mockResolvedValue(false);
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CTX];
  vi.restoreAllMocks();
});

describe("POST /api/v1/orgs/current/invitations (EBATT-669 Sprint 4)", () => {
  it("answers 503 when the Cloudflare env carries no DB binding", async () => {
    (globalThis as Record<symbol, unknown>)[CTX] = { env: {} };
    const POST = await loadPost();

    const res = await POST(request(VALID_BODY));

    expect(res.status).toBe(503);
    expect(mockAuth).not.toHaveBeenCalled();
  });

  it("answers 401 in the error envelope when the request is unauthenticated", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required.", status: 401 });
    const POST = await loadPost();

    const res = await POST(request(VALID_BODY));
    const body = await reply(res);

    expect(res.status).toBe(401);
    expect(body.error.type).toBe("authentication_error");
    expect(mockCreateInvitation).not.toHaveBeenCalled();
  });

  it("answers 403, not 400, for a member sending a bad body", async () => {
    mockAuth.mockResolvedValue(auth(actorFor("member")));
    const POST = await loadPost();

    const res = await POST(request({ email: "not-an-email" }));
    const body = await reply(res);

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Only an owner or admin of Kereru Power can manage members.");
    expect(mockCreateInvitation).not.toHaveBeenCalled();
  });

  it("answers 403 and writes nothing when an admin grants the owner role", async () => {
    mockAuth.mockResolvedValue(auth(actorFor("admin")));
    const POST = await loadPost();

    const res = await POST(request({ ...VALID_BODY, role: "owner" }));
    const body = await reply(res);

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Only an owner can grant the owner role.");
    expect(mockCreateInvitation).not.toHaveBeenCalled();
  });

  it("answers 400 for a bad email and for an extra key", async () => {
    const POST = await loadPost();

    const badEmail = await POST(request({ email: "not-an-email" }));
    const extraKey = await POST(request({ ...VALID_BODY, orgId: "org_other" }));

    expect(badEmail.status).toBe(400);
    expect(extraKey.status).toBe(400);
    expect((await reply(badEmail)).error.message).toBe("Body must be { email, role?, projectAccess? }.");
    expect(mockCreateInvitation).not.toHaveBeenCalled();
  });

  it("answers 409 when the address already belongs to a member", async () => {
    mockCreateInvitation.mockResolvedValue({ kind: "already_member" });
    const POST = await loadPost();

    const res = await POST(request(VALID_BODY));
    const body = await reply(res);

    expect(res.status).toBe(409);
    expect(body.error.message).toBe("invitee@example.test is already a member of Kereru Power.");
  });

  it("answers 403 with the amended message when the guarded write inserts nothing (A2)", async () => {
    mockCreateInvitation.mockResolvedValue({ kind: "forbidden" });
    const POST = await loadPost();

    const res = await POST(request(VALID_BODY));
    const body = await reply(res);

    expect(res.status).toBe(403);
    expect(body.error.message).toBe("Your role in Kereru Power no longer allows this invitation.");
  });

  it("answers 201 with emailSent false without claiming the email was sent", async () => {
    const POST = await loadPost();

    const res = await POST(request(VALID_BODY));
    const body = await reply(res);

    expect(res.status).toBe(201);
    expect(body.result).toEqual({ invitation: INVITATION, emailSent: false });
  });

  it("answers 201 with emailSent true when the sender reports success", async () => {
    mockSendInvitationEmail.mockResolvedValue(true);
    const POST = await loadPost();

    const res = await POST(request(VALID_BODY));
    const body = await reply(res);

    expect(res.status).toBe(201);
    expect(body.result.emailSent).toBe(true);
  });

  it("applies the member/own defaults and passes the request tenant and key to the sender", async () => {
    const POST = await loadPost();

    await POST(request({ email: "invitee@example.test" }));

    expect(mockCreateInvitation).toHaveBeenCalledWith({}, {
      orgId: "org_kereru", invitedBy: "user-1",
      email: "invitee@example.test", role: "member", projectAccess: "own",
    });
    expect(mockSendInvitationEmail).toHaveBeenCalledWith({
      apiKey: "test-key", tenant: TENANT, orgName: "Kereru Power",
      email: "invitee@example.test", expiresAt: INVITATION.expiresAt,
    });
  });

  it("answers 429 for the 11th invite in a minute and still serves another user", async () => {
    const POST = await loadPost();

    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      statuses.push((await POST(request(VALID_BODY))).status);
    }
    const eleventh = await POST(request(VALID_BODY));
    mockAuth.mockResolvedValue(auth(actorFor("owner"), "user-2"));
    const otherUser = await POST(request(VALID_BODY));

    expect(statuses.every((status) => status === 201)).toBe(true);
    expect(eleventh.status).toBe(429);
    expect((await reply(eleventh)).error.message).toBe("Too many invitations; try again in a minute.");
    expect(otherUser.status).toBe(201);
  });
});
