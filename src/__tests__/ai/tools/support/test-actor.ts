/**
 * Call-shape helper for the EBATT-683 ToolActor conversion (Sprints 3–5). Lives under
 * `__tests__/` and exports no `create*`, so census C1/C2 and guard:test-imports ignore it.
 */
import type { AuthedToolActor, ToolActor } from "@/lib/ai/tools/tool-actor";

/** A signed-in actor: the shape an `AuthedToolActor` parameter requires. */
export function testActor(userId: string, tenantId?: string): AuthedToolActor;
/** An actor whose userId may be absent (the anon lane, or a factory that never needs one). */
export function testActor(userId?: string, tenantId?: string): ToolActor;
export function testActor(userId?: string, tenantId = "ebatt"): ToolActor {
  return { userId, tenantId, actor: null };
}
