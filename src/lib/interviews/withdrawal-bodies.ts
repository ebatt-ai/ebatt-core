/**
 * Withdrawal request bodies and result shapes (EBATT-720, PRD §7.7). Route contracts, not stored
 * records (the rule of respondent-bodies.ts): no `$def`, no table row, and every result names its
 * fields so a column added later cannot leak. Zod only, so `/interview` may `import type` from here.
 */
import { z } from "zod";

/** POST /api/v1/interviews/me/withdraw: the respondent's explicit confirmation, nothing else. */
export const respondentWithdrawSchema = z.object({ confirm: z.literal(true) }).strict();
export type RespondentWithdrawBody = z.infer<typeof respondentWithdrawSchema>;

/** Rows each DELETE of the withdrawal batch removed, read from its `RETURNING id` rows. */
export interface WithdrawalCounts {
  answers: number;
  messages: number;
  reviews: number;
  verdicts: number;
  artefactRows: number;
  responses: number;
  consents: number;
}

/**
 * What a withdrawal reports. `withdrawnAt` is the tombstone's stamp, null when no respondent row
 * existed (withdrawn before consenting). `artefactsPendingDeletion` counts rows left
 * `delete_pending` because their object was not deleted. `invitationWithdrawn` is true only when the
 * invitation UPDATE returned its row.
 */
export interface WithdrawalResult {
  withdrawnAt: string | null;
  deleted: WithdrawalCounts;
  artefactsPendingDeletion: number;
  invitationWithdrawn: boolean;
}

/** POST /api/v1/admin/interviews/respondents/[id]/withdraw. */
export const operatorWithdrawSchema = z
  .object({ confirm: z.literal(true), eraseContact: z.boolean().optional() })
  .strict();
export type OperatorWithdrawBody = z.infer<typeof operatorWithdrawSchema>;

/** A9 (PROVISIONAL): an erase-contact call's retry of a withdrawn respondent's pending objects. */
export interface PendingArtefactRetry { removed: number; stillPending: number }

/**
 * `withdrawal` is null when the respondent was already withdrawn (an erase-only call).
 * `pendingArtefacts` is null when no retry ran: an active target (its withdrawal just ran the
 * storage step) or a call without `eraseContact` (A9, PROVISIONAL).
 */
export interface OperatorWithdrawResult {
  respondentId: string;
  withdrawal: WithdrawalResult | null;
  contactErased: boolean;
  pendingArtefacts: PendingArtefactRetry | null;
}
