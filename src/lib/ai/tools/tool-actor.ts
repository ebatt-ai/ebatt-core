/**
 * Who an AI tool runs for (MT-P1B-S5, EBATT-683; ADR-051 rule 1). Every tool factory that needs a
 * tenant takes one; nothing defaults it. `actor` is carried for the org rule (SPEC §2.5): the
 * factories converted by EBATT-683 still pass `userId` to their accessors (the creator rule).
 */
import type { ActorContext } from "@/lib/orgs/actor-context";

export interface ToolActor {
  /** users.id; "" on the anonymous lane (the chat route's convention, route.ts:423). */
  userId: string | undefined;
  /** The request's site tenant (AuthContext.tenantId). */
  tenantId: string;
  /** The request's ActorContext; null when anonymous or when authentication produced none. */
  actor: ActorContext | null;
}

/** A ToolActor for a factory that requires a signed-in user. */
export type AuthedToolActor = ToolActor & { userId: string };

/** The signed-in lane's actor. */
export function toolActorFromAuth(context: { userId: string; tenantId: string; actor?: ActorContext }): AuthedToolActor {
  return { userId: context.userId, tenantId: context.tenantId, actor: context.actor ?? null };
}

/** The anonymous lane's actor: no user, no ActorContext. */
export function anonToolActor(tenantId: string): ToolActor {
  return { userId: "", tenantId, actor: null };
}
