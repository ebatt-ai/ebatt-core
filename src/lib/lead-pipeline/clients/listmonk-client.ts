/**
 * Listmonk API Client
 * @shared-candidate — generic Listmonk HTTP client, no Next.js dependencies
 *
 * HTTP client for Listmonk v6.0.0 with session cookie authentication.
 * Basic Auth only works for /api/health and /api/templates in v6.0.0.
 * All subscriber/list/campaign/tx APIs require session cookie auth.
 *
 * Session flow:
 *   GET /admin/login -> extract nonce -> POST /admin/login -> session cookie
 *
 * Workers are stateless, so a fresh session is acquired per invocation.
 *
 * @shared-candidate — generic, no platform-specific references
 *
 * 378 lines — exceeds 300-line gate. Accepted: cohesive HTTP client with
 * session auth flow (nonce extraction + login + cookie management) that
 * cannot be split without fragmenting a single concern.
 */

import {
  type ListmonkConfig,
  type ListmonkSubscriber,
  type SubscriberCreateData,
  type UpsertSubscriberResult,
  type SendTransactionalResult,
  ListmonkErrorCode,
  ListmonkError,
} from "./listmonk-types";

const DEFAULT_TIMEOUT = 15000;

export class ListmonkClient {
  private baseUrl: string;
  private username: string;
  private password: string;
  private timeout: number;
  private sessionCookie: string | null = null;

  constructor(config: ListmonkConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, "");
    this.username = config.username;
    this.password = config.password;
    this.timeout = config.timeout ?? DEFAULT_TIMEOUT;
  }

  // ==========================================================================
  // Session Management
  // ==========================================================================

  /**
   * Acquire a session cookie by:
   * 1. GET /admin/login -> extract nonce from HTML
   * 2. POST /admin/login (form-urlencoded) -> get Set-Cookie from 302 redirect
   */
  private async acquireSession(): Promise<string> {
    const loginPageUrl = `${this.baseUrl}/admin/login`;
    let loginPageResponse: Response;
    try {
      loginPageResponse = await fetch(loginPageUrl, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (error) {
      throw new ListmonkError(
        ListmonkErrorCode.UNAVAILABLE,
        `Cannot reach Listmonk at ${this.baseUrl}: ${error}`,
      );
    }

    const loginHtml = await loginPageResponse.text();

    // Extract nonce from: <input type="hidden" name="nonce" value="...">
    const nonceMatch = loginHtml.match(
      /<input[^>]*name=["']nonce["'][^>]*value=["']([^"']+)["']/,
    );
    if (!nonceMatch) {
      const reverseMatch = loginHtml.match(
        /<input[^>]*value=["']([a-zA-Z0-9]+)["'][^>]*name=["']nonce["']/,
      );
      if (!reverseMatch) {
        throw new ListmonkError(
          ListmonkErrorCode.SESSION_EXPIRED,
          "Could not extract nonce from Listmonk login page",
        );
      }
      return this.loginWithNonce(reverseMatch[1], loginPageResponse);
    }

    return this.loginWithNonce(nonceMatch[1], loginPageResponse);
  }

  private async loginWithNonce(
    nonce: string,
    loginPageResponse: Response,
  ): Promise<string> {
    const pageCookies = this.extractCookies(loginPageResponse);

    const loginUrl = `${this.baseUrl}/admin/login`;
    const body = new URLSearchParams({
      username: this.username,
      password: this.password,
      nonce: nonce,
    });

    let loginResponse: Response;
    try {
      loginResponse = await fetch(loginUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          ...(pageCookies ? { Cookie: pageCookies } : {}),
        },
        body: body.toString(),
        redirect: "manual",
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (error) {
      throw new ListmonkError(
        ListmonkErrorCode.UNAVAILABLE,
        `Listmonk login request failed: ${error}`,
      );
    }

    if (loginResponse.status !== 302 && loginResponse.status !== 303) {
      if (loginResponse.status === 401 || loginResponse.status === 403) {
        throw new ListmonkError(
          ListmonkErrorCode.UNAUTHORIZED,
          "Invalid Listmonk credentials",
          loginResponse.status,
        );
      }
      throw new ListmonkError(
        ListmonkErrorCode.SESSION_EXPIRED,
        `Unexpected login response: ${loginResponse.status}`,
        loginResponse.status,
      );
    }

    const sessionCookie = this.extractCookies(loginResponse);
    if (!sessionCookie) {
      throw new ListmonkError(
        ListmonkErrorCode.SESSION_EXPIRED,
        "No session cookie in login response",
      );
    }

    return sessionCookie;
  }

  private extractCookies(response: Response): string | null {
    const setCookies = response.headers.getSetCookie?.();
    if (!setCookies || setCookies.length === 0) {
      const raw = response.headers.get("set-cookie");
      if (!raw) return null;
      const cookies = raw
        .split(/,(?=\s*\w+=)/)
        .map((c) => c.split(";")[0].trim())
        .filter(Boolean);
      return cookies.length > 0 ? cookies.join("; ") : null;
    }
    const cookies = setCookies
      .map((c) => c.split(";")[0].trim())
      .filter(Boolean);
    return cookies.length > 0 ? cookies.join("; ") : null;
  }

  private async ensureSession(): Promise<void> {
    if (!this.sessionCookie) {
      this.sessionCookie = await this.acquireSession();
    }
  }

  // ==========================================================================
  // HTTP Request Helper
  // ==========================================================================

  /**
   * Make an authenticated API request with session cookie.
   * Auto-retries once on 401 by re-acquiring session.
   */
  private async request<T>(
    method: string,
    endpoint: string,
    body?: unknown,
    retryOn401 = true,
  ): Promise<T> {
    await this.ensureSession();

    const url = `${this.baseUrl}${endpoint}`;
    const headers: Record<string, string> = {
      Cookie: this.sessionCookie!,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch (error) {
      throw new ListmonkError(
        ListmonkErrorCode.UNAVAILABLE,
        `Listmonk request failed: ${method} ${endpoint}: ${error}`,
      );
    }

    if (response.status === 401 && retryOn401) {
      this.sessionCookie = null;
      return this.request<T>(method, endpoint, body, false);
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "Unknown error");
      const code = this.mapStatusToErrorCode(response.status);
      throw new ListmonkError(code, errorText, response.status);
    }

    return response.json() as Promise<T>;
  }

  private mapStatusToErrorCode(status: number): ListmonkErrorCode {
    switch (status) {
      case 401:
      case 403:
        return ListmonkErrorCode.UNAUTHORIZED;
      case 404:
        return ListmonkErrorCode.NOT_FOUND;
      case 400:
      case 422:
        return ListmonkErrorCode.VALIDATION_ERROR;
      default:
        return status >= 500
          ? ListmonkErrorCode.UNAVAILABLE
          : ListmonkErrorCode.UNKNOWN;
    }
  }

  // ==========================================================================
  // Subscriber Methods
  // ==========================================================================

  /** Find a subscriber by exact email match. Returns null if not found. */
  async getSubscriberByEmail(
    email: string,
  ): Promise<ListmonkSubscriber | null> {
    const safeEmail = email.replace(/'/g, "''");
    const query = encodeURIComponent(`subscribers.email='${safeEmail}'`);
    const result = await this.request<{
      data: { results: ListmonkSubscriber[]; total: number };
    }>("GET", `/api/subscribers?query=${query}&page=1&per_page=1`);

    if (result.data.results.length === 0) return null;
    return result.data.results[0];
  }

  /**
   * Upsert a subscriber: create if new, update lists if existing.
   * Uses preconfirm_subscriptions=true for all private lists.
   */
  async upsertSubscriber(
    email: string,
    name: string,
    listIds: number[],
    attribs?: Record<string, unknown>,
  ): Promise<UpsertSubscriberResult> {
    const existing = await this.getSubscriberByEmail(email);

    if (existing) {
      await this.updateSubscriberLists(existing.id, listIds, "add");
      return { success: true, subscriberId: existing.id, isNew: false };
    }

    const createData: SubscriberCreateData = {
      email,
      name,
      status: "enabled",
      lists: listIds,
      attribs: attribs ?? {},
      preconfirm_subscriptions: true,
    };

    const result = await this.request<{ data: ListmonkSubscriber }>(
      "POST",
      "/api/subscribers",
      createData,
    );

    return { success: true, subscriberId: result.data.id, isNew: true };
  }

  /** Add lists to an existing subscriber. */
  async updateSubscriberLists(
    subscriberId: number,
    listIds: number[],
    action: "add" | "remove" = "add",
  ): Promise<boolean> {
    await this.request<unknown>("PUT", "/api/subscribers/lists", {
      ids: [subscriberId],
      action,
      target_list_ids: listIds,
      status: "confirmed",
    });
    return true;
  }

  // ==========================================================================
  // Transactional Email
  // ==========================================================================

  /** Send a transactional email using a pre-configured template. */
  async sendTransactional(
    email: string,
    templateId: number,
    data?: Record<string, unknown>,
    fromEmail?: string,
  ): Promise<SendTransactionalResult> {
    try {
      const payload: Record<string, unknown> = {
        subscriber_email: email,
        template_id: templateId,
        data: data ?? {},
      };
      if (fromEmail) {
        payload.from_email = fromEmail;
      }
      await this.request<unknown>("POST", "/api/tx", payload);
      return { success: true };
    } catch (error) {
      if (error instanceof ListmonkError) {
        return { success: false, error: `${error.code}: ${error.message}` };
      }
      return { success: false, error: String(error) };
    }
  }

  // ==========================================================================
  // Health Check
  // ==========================================================================

  /** Check Listmonk health. Uses Basic Auth — unreliable in v6.0.0 (returns 403). Unused in production; only called by mocked unit tests. */
  async healthCheck(): Promise<{ ok: boolean; error?: string }> {
    try {
      const response = await fetch(`${this.baseUrl}/api/health`, {
        headers: {
          Authorization: `Basic ${btoa(`${this.username}:${this.password}`)}`,
        },
        signal: AbortSignal.timeout(this.timeout),
      });

      if (!response.ok) {
        return { ok: false, error: `HTTP ${response.status}` };
      }

      return { ok: true };
    } catch (error) {
      return { ok: false, error: String(error) };
    }
  }
}

// ============================================================================
// Factory Function
// ============================================================================

/**
 * Create a ListmonkClient from environment variables.
 * Returns null if not configured (graceful skip pattern).
 */
export function createListmonkClient(
  env?: Record<string, string | undefined>,
): ListmonkClient | null {
  const baseUrl = env?.LISTMONK_URL ?? process.env.LISTMONK_URL;
  const username = env?.LISTMONK_USERNAME ?? process.env.LISTMONK_USERNAME;
  const password = env?.LISTMONK_PASSWORD ?? process.env.LISTMONK_PASSWORD;

  if (!baseUrl || !username || !password) return null;

  return new ListmonkClient({ baseUrl, username, password });
}

export { ListmonkError } from "./listmonk-types";
