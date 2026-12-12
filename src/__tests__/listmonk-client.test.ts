import { describe, it, expect, vi, beforeEach } from "vitest";
import { ListmonkClient } from "../lib/lead-pipeline/clients/listmonk-client";
import { ListmonkError } from "../lib/lead-pipeline/clients/listmonk-types";

const mockFetch = vi.fn();
global.fetch = mockFetch;

function createClient(): ListmonkClient {
  return new ListmonkClient({
    baseUrl: "https://mail.example.com",
    username: "admin",
    password: "secret",
    timeout: 5000,
  });
}

/** Mock a successful session acquisition (nonce GET + login POST) */
function mockSessionAcquisition(): void {
  // GET /admin/login → HTML with nonce
  mockFetch.mockResolvedValueOnce({
    ok: true,
    text: () =>
      Promise.resolve(
        '<html><input type="hidden" name="nonce" value="abc123"></html>',
      ),
    headers: {
      getSetCookie: () => [],
      get: () => null,
    },
  });
  // POST /admin/login → 302 with session cookie
  mockFetch.mockResolvedValueOnce({
    ok: false,
    status: 302,
    headers: {
      getSetCookie: () => ["session=xyz789; Path=/; HttpOnly"],
      get: (name: string) =>
        name === "set-cookie" ? "session=xyz789; Path=/; HttpOnly" : null,
    },
  });
}

describe("ListmonkClient", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("session acquisition", () => {
    it("should extract nonce and acquire session cookie", async () => {
      mockSessionAcquisition();
      // Actual API call after session
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({ data: { results: [], total: 0 } }),
      });

      const client = createClient();
      const result = await client.getSubscriberByEmail("test@example.com");

      expect(result).toBeNull();
      // 3 calls: GET login, POST login, GET subscriber
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    it("should throw UNAUTHORIZED on invalid credentials", async () => {
      // GET /admin/login
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: () =>
          Promise.resolve(
            '<html><input type="hidden" name="nonce" value="abc123"></html>',
          ),
        headers: {
          getSetCookie: () => [],
          get: () => null,
        },
      });
      // POST /admin/login → 401
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 401,
        headers: {
          getSetCookie: () => [],
          get: () => null,
        },
      });

      const client = createClient();
      await expect(
        client.getSubscriberByEmail("test@example.com"),
      ).rejects.toThrow(ListmonkError);
    });

    it("should throw SESSION_EXPIRED when nonce not found", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
        text: () => Promise.resolve("<html>No nonce here</html>"),
        headers: {
          getSetCookie: () => [],
          get: () => null,
        },
      });

      const client = createClient();
      await expect(
        client.getSubscriberByEmail("test@example.com"),
      ).rejects.toThrow(ListmonkError);
    });
  });

  describe("upsertSubscriber", () => {
    it("should create a new subscriber when not found", async () => {
      mockSessionAcquisition();
      // GET subscriber → not found
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({ data: { results: [], total: 0 } }),
      });
      // POST create subscriber
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: { id: 42, email: "new@example.com", name: "New User" },
          }),
      });

      const client = createClient();
      const result = await client.upsertSubscriber(
        "new@example.com",
        "New User",
        [1, 2, 3],
      );

      expect(result.success).toBe(true);
      expect(result.subscriberId).toBe(42);
      expect(result.isNew).toBe(true);
    });

    it("should update lists when subscriber exists", async () => {
      mockSessionAcquisition();
      // GET subscriber → found
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            data: {
              results: [
                { id: 99, email: "existing@example.com", name: "Existing" },
              ],
              total: 1,
            },
          }),
      });
      // PUT update lists
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({}),
      });

      const client = createClient();
      const result = await client.upsertSubscriber(
        "existing@example.com",
        "Existing",
        [1, 2],
      );

      expect(result.success).toBe(true);
      expect(result.subscriberId).toBe(99);
      expect(result.isNew).toBe(false);
    });
  });

  describe("sendTransactional", () => {
    it("should send email and return success", async () => {
      mockSessionAcquisition();
      mockFetch.mockResolvedValueOnce({
        ok: true,
        json: () => Promise.resolve({}),
      });

      const client = createClient();
      const result = await client.sendTransactional(
        "user@example.com",
        5,
        { name: "User" },
      );

      expect(result.success).toBe(true);
    });

    it("should return error on failure without throwing", async () => {
      mockSessionAcquisition();
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 500,
        text: () => Promise.resolve("Internal error"),
      });

      const client = createClient();
      const result = await client.sendTransactional(
        "user@example.com",
        5,
      );

      expect(result.success).toBe(false);
      expect(result.error).toBeDefined();
    });
  });

  describe("healthCheck", () => {
    it("should return ok on successful health check", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: true,
      });

      const client = createClient();
      const result = await client.healthCheck();

      expect(result.ok).toBe(true);
    });

    it("should return error on failed health check", async () => {
      mockFetch.mockResolvedValueOnce({
        ok: false,
        status: 503,
      });

      const client = createClient();
      const result = await client.healthCheck();

      expect(result.ok).toBe(false);
      expect(result.error).toContain("503");
    });
  });
});
