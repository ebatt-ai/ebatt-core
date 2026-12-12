/**
 * TypeScript types for the Expert Support Surface (EBATT-225).
 *
 * Mirrors the D1 schema introduced by migration 0038 Part C
 * (`expert_requests`). The status enum, credit cost, and question-length
 * bounds are the canonical runtime values reused by:
 *   - the user-side request endpoints (POST/DELETE /api/v1/expert-requests)
 *   - the consultant dashboard endpoints (/api/v1/expert-queue/*)
 *   - the modal validation in src/components/expert/AskAnExpertModal.tsx
 *   - the assembleProjectContext deference layer (Sprint 5)
 */

/** Lifecycle status for an expert request. */
export const EXPERT_REQUEST_STATUSES = [
  'pending',
  'in-progress',
  'answered',
  'cancelled',
  'refunded',
] as const;

export type ExpertRequestStatus = (typeof EXPERT_REQUEST_STATUSES)[number];

/** Runtime guard for narrow typing on values coming back from D1. */
export function isExpertRequestStatus(value: unknown): value is ExpertRequestStatus {
  return (
    typeof value === 'string' &&
    (EXPERT_REQUEST_STATUSES as readonly string[]).includes(value)
  );
}

/** Credit cost charged on submit; refunded on cancel-while-pending. */
export const CREDITS_PER_EXPERT_REQUEST = 5;

/** Question-body length bounds enforced on POST /api/v1/expert-requests. */
export const EXPERT_QUESTION_MIN_CHARS = 50;
export const EXPERT_QUESTION_MAX_CHARS = 1500;

/**
 * cal.com booking lifecycle (EBATT-283). Enforced in the app layer (not a DB
 * CHECK — see migration 0056 / SPEC §6) to avoid a STRICT table rebuild.
 */
export const BOOKING_STATUSES = ['booked', 'rescheduled', 'cancelled'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** Raw D1 row from the expert_requests table (18 columns: 15 from migration 0038 Part C + 3 cal.com booking columns from 0056). */
export interface ExpertRequestRow {
  id: string;
  tenant_id: string;
  user_id: string;
  project_context_id: string;
  thread_id: string | null;
  doc_register_id: string | null;
  status: ExpertRequestStatus;
  question_body: string;
  /** SQLite stores BOOLEAN as INTEGER 0|1. */
  include_chat_transcript: 0 | 1;
  credits_charged: number;
  expert_user_id: string | null;
  submitted_at: number;
  claimed_at: number | null;
  answered_at: number | null;
  cancelled_at: number | null;
  // cal.com booking columns (migration 0056, EBATT-283) — all nullable/additive.
  calcom_booking_uid: string | null; // cal.com booking uid; idempotency key, partial index
  scheduled_at: number | null;       // unix seconds of the booked start time
  booking_status: BookingStatus | null;
}
