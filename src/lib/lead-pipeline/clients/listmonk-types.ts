/**
 * Listmonk API Types
 * @shared-candidate — pure TypeScript types, no runtime dependencies
 *
 * TypeScript definitions for Listmonk v6.0.0 email marketing platform.
 * Session cookie auth is required for subscriber/list/campaign/tx APIs.
 * Basic Auth only works for /api/health and /api/templates.
 *
 * @shared-candidate — generic, no platform-specific references
 */

// ============================================================================
// API Configuration
// ============================================================================

export interface ListmonkConfig {
  /** Base URL of Listmonk instance (e.g., https://mail.example.com) */
  baseUrl: string;
  /** Admin username (database-backed user in v6.0.0) */
  username: string;
  /** Admin password */
  password: string;
  /** Request timeout in milliseconds (default: 15000) */
  timeout?: number;
}

// ============================================================================
// Subscriber Types
// ============================================================================

export interface ListmonkSubscriber {
  id: number;
  uuid: string;
  email: string;
  name: string;
  status: "enabled" | "blocklisted" | "unsubscribed";
  lists: ListmonkSubscriberList[];
  attribs: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface ListmonkSubscriberList {
  subscription_status: "unconfirmed" | "confirmed" | "unsubscribed";
  id: number;
  uuid: string;
  name: string;
}

export interface SubscriberCreateData {
  email: string;
  name: string;
  status?: "enabled" | "blocklisted";
  lists: number[];
  attribs?: Record<string, unknown>;
  preconfirm_subscriptions?: boolean;
}

// ============================================================================
// Transactional Email Types
// ============================================================================

export interface TransactionalEmailRequest {
  subscriber_email: string;
  template_id: number;
  data?: Record<string, unknown>;
  content_type?: "html" | "markdown" | "plain";
}

// ============================================================================
// Result Types
// ============================================================================

export interface UpsertSubscriberResult {
  success: boolean;
  subscriberId?: number;
  isNew?: boolean;
  error?: string;
}

export interface SendTransactionalResult {
  success: boolean;
  error?: string;
}

// ============================================================================
// Error Codes
// ============================================================================

export enum ListmonkErrorCode {
  UNAUTHORIZED = "LISTMONK_UNAUTHORIZED",
  SESSION_EXPIRED = "LISTMONK_SESSION_EXPIRED",
  UNAVAILABLE = "LISTMONK_UNAVAILABLE",
  VALIDATION_ERROR = "LISTMONK_VALIDATION_ERROR",
  NOT_FOUND = "LISTMONK_NOT_FOUND",
  UNKNOWN = "LISTMONK_UNKNOWN",
}

export class ListmonkError extends Error {
  constructor(
    public code: ListmonkErrorCode,
    message: string,
    public statusCode?: number,
  ) {
    super(message);
    this.name = "ListmonkError";
  }
}
