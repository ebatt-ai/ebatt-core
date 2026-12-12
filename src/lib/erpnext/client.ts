/**
 * ERPNext API Client
 *
 * HTTP client for ERPNext/Frappe REST API with token-based authentication.
 * Used for eBatt.ai Lead Capture integration.
 *
 * @see https://docs.frappe.io/framework/user/en/api/rest
 */

import {
  type ERPNextConfig,
  type ERPNextResponse,
  type Lead,
  type LeadCreateData,
  ERPNextErrorCode,
} from "./types";

const DEFAULT_TIMEOUT = 30000;

export class ERPNextError extends Error {
  constructor(
    public code: ERPNextErrorCode,
    message: string,
    public statusCode?: number,
    public serverMessage?: string,
  ) {
    super(message);
    this.name = "ERPNextError";
  }
}

export class ERPNextClient {
  protected readonly baseUrl: string;
  protected readonly timeout: number;
  private readonly apiKey: string;
  private readonly apiSecret: string;

  constructor(config: ERPNextConfig) {
    this.baseUrl = config.baseUrl.replace(/\/$/, "");
    this.apiKey = config.apiKey;
    this.apiSecret = config.apiSecret;
    this.timeout = config.timeout ?? DEFAULT_TIMEOUT;
  }

  // ==========================================================================
  // Private Methods
  // ==========================================================================

  protected getAuthHeader(): string {
    return `token ${this.apiKey}:${this.apiSecret}`;
  }

  protected async request<T>(
    method: "GET" | "POST" | "PUT" | "DELETE",
    endpoint: string,
    body?: unknown,
  ): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    try {
      const response = await fetch(url, {
        method,
        headers: {
          Authorization: this.getAuthHeader(),
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      if (!response.ok) {
        const errorBody = await response.text();
        throw this.parseError(response.status, errorBody);
      }

      return (await response.json()) as T;
    } catch (error) {
      clearTimeout(timeoutId);

      if (error instanceof ERPNextError) {
        throw error;
      }

      if (error instanceof Error) {
        if (error.name === "AbortError") {
          throw new ERPNextError(
            ERPNextErrorCode.UNAVAILABLE,
            `Request timeout after ${this.timeout}ms`,
            408,
          );
        }

        // Network errors
        throw new ERPNextError(
          ERPNextErrorCode.UNAVAILABLE,
          `Network error: ${error.message}`,
          503,
        );
      }

      throw new ERPNextError(
        ERPNextErrorCode.UNKNOWN,
        "Unknown error occurred",
        500,
      );
    }
  }

  protected parseError(statusCode: number, body: string): ERPNextError {
    let serverMessage: string | undefined;

    try {
      const parsed = JSON.parse(body);
      serverMessage =
        parsed._server_messages ||
        parsed.exc ||
        parsed.message ||
        JSON.stringify(parsed);
    } catch {
      serverMessage = body;
    }

    switch (statusCode) {
      case 401:
        return new ERPNextError(
          ERPNextErrorCode.UNAUTHORIZED,
          "Invalid API credentials",
          statusCode,
          serverMessage,
        );
      case 403:
        return new ERPNextError(
          ERPNextErrorCode.FORBIDDEN,
          "Access forbidden - check user permissions",
          statusCode,
          serverMessage,
        );
      case 404:
        return new ERPNextError(
          ERPNextErrorCode.NOT_FOUND,
          "Resource not found",
          statusCode,
          serverMessage,
        );
      case 417:
        return new ERPNextError(
          ERPNextErrorCode.VALIDATION_ERROR,
          "Validation error",
          statusCode,
          serverMessage,
        );
      case 429:
        return new ERPNextError(
          ERPNextErrorCode.RATE_LIMITED,
          "Rate limited - too many requests",
          statusCode,
          serverMessage,
        );
      case 500:
      case 502:
      case 503:
      case 504:
        return new ERPNextError(
          ERPNextErrorCode.UNAVAILABLE,
          "ERPNext server unavailable",
          statusCode,
          serverMessage,
        );
      default:
        return new ERPNextError(
          ERPNextErrorCode.UNKNOWN,
          `HTTP ${statusCode}: ${serverMessage}`,
          statusCode,
          serverMessage,
        );
    }
  }

  // ==========================================================================
  // Lead Methods (CRM)
  // ==========================================================================

  /**
   * Create a new Lead in ERPNext CRM
   */
  async createLead(data: LeadCreateData): Promise<Lead> {
    const response = await this.request<ERPNextResponse<Lead>>(
      "POST",
      "/api/resource/Lead",
      data,
    );
    return response.data;
  }

  // ==========================================================================
  // Health Check
  // ==========================================================================

  /**
   * Check if ERPNext is accessible and credentials are valid
   */
  async healthCheck(): Promise<{
    ok: boolean;
    version?: string;
    error?: string;
  }> {
    try {
      const response = await this.request<{ message: string }>(
        "GET",
        "/api/method/frappe.ping",
      );
      return { ok: true, version: response.message };
    } catch (error) {
      if (error instanceof ERPNextError) {
        return { ok: false, error: `${error.code}: ${error.message}` };
      }
      return { ok: false, error: String(error) };
    }
  }
}

/**
 * Create ERPNext client from environment variables
 * Throws if required env vars are missing
 */
export function createERPNextClient(env?: {
  ERPNEXT_URL?: string;
  ERPNEXT_API_KEY?: string;
  ERPNEXT_API_SECRET?: string;
}): ERPNextClient {
  const baseUrl = env?.ERPNEXT_URL || process.env.ERPNEXT_URL;
  const apiKey = env?.ERPNEXT_API_KEY || process.env.ERPNEXT_API_KEY;
  const apiSecret = env?.ERPNEXT_API_SECRET || process.env.ERPNEXT_API_SECRET;

  if (!baseUrl) {
    throw new Error("ERPNEXT_URL environment variable is required");
  }
  if (!apiKey) {
    throw new Error("ERPNEXT_API_KEY environment variable is required");
  }
  if (!apiSecret) {
    throw new Error("ERPNEXT_API_SECRET environment variable is required");
  }

  return new ERPNextClient({ baseUrl, apiKey, apiSecret });
}
