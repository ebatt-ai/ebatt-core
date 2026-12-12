/**
 * Route-lane ownership gate for POST /api/v1/ai/chat (EBATT-518, plan P12,
 * PRD decision 7).
 *
 * The chat body carries two caller-chosen ids. The route used to SKIP an id the
 * caller does not own: the preamble was dropped, but the id still opened the
 * project/workflow tool tiers, was closed over by route-level tool factories, and
 * keyed the ai_threads row the route writes. The route now REFUSES instead.
 *
 * NOT AN OWNERSHIP HELPER. This module prepares no statement and holds no
 * predicate. Each lane maps to the EBATT-499 primitive for the namespace its id
 * lives in, and that mapping is the only logic here:
 *   - projectId  -> project_contexts  (verifyProjectContextOwnership)
 *   - workflowId -> project_workflows (verifyProjectWorkflowOwnership), the table
 *     its one consumer, assembleProjectContext, already gates on.
 * No fallback between them: a denial in one table is never rescued by the other
 * (plan Decision point 2). NOT verifyWorkflowProjectOwnership, which is the 0006
 * `workflows` table, a third namespace (EBATT-508).
 *
 * A rejected primitive propagates. The route calls this outside any try, so a gate
 * that cannot answer becomes a 500, never a pass.
 *
 * Since EBATT-552 (PRD D1) the chat route passes only `projectId`. The `workflowId`
 * lane stays here because RA-518e/f/g/j (`scripts/verify-ebatt-518-chat-lane-gate-runtime.ts`)
 * still exercise it; the follow-up that deletes the retired workflow tier removes
 * both (EBATT-552 §9.4).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import {
  verifyProjectContextOwnership,
  verifyProjectWorkflowOwnership,
} from '@/lib/doc-register/ownership';

/** The two ids after the route's `!isAnon && typeof … === 'string'` narrowing. */
export interface ChatLaneIds {
  projectId?: string;
  workflowId?: string;
}

export type ChatLane = keyof ChatLaneIds;

/**
 * `lane` feeds the route's log line only and must never reach a response body.
 * No id and no reason field: an unowned id and a nonexistent id yield deep-equal
 * results (PRD AC#2).
 */
export type ChatLaneGateResult = { refused: false } | { refused: true; lane: ChatLane };

export async function gateChatLanes(
  db: D1Database,
  tenantId: string,
  userId: string,
  lanes: ChatLaneIds,
): Promise<ChatLaneGateResult> {
  // An empty string is "absent", as in the route's `if (projectId && …)` and
  // `Boolean(workflowId)`. Checked in this order; the first refusal returns.
  if (lanes.projectId) {
    if (!userId || !(await verifyProjectContextOwnership(db, tenantId, lanes.projectId, userId))) {
      return { refused: true, lane: 'projectId' };
    }
  }
  if (lanes.workflowId) {
    if (!userId || !(await verifyProjectWorkflowOwnership(db, tenantId, lanes.workflowId, userId))) {
      return { refused: true, lane: 'workflowId' };
    }
  }
  return { refused: false };
}
