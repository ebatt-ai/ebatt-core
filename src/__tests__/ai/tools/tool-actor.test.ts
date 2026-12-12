/**
 * EBATT-683 Sprint 2 — ToolActor constructors (SPEC §4.3). T2-12.
 */
import { describe, it, expect } from "vitest";
import type { ActorContext } from "@/lib/orgs/actor-context";
import { anonToolActor, toolActorFromAuth } from "@/lib/ai/tools/tool-actor";

describe("ToolActor (EBATT-683 Sprint 2)", () => {
  it("T2-12: toolActorFromAuth maps an absent actor to null and keeps userId and tenantId", () => {
    expect(toolActorFromAuth({ userId: "user-1", tenantId: "kereru" })).toEqual({
      userId: "user-1", tenantId: "kereru", actor: null,
    });
  });

  it("T2-12: toolActorFromAuth passes a present ActorContext through unchanged", () => {
    const actor = { org: { id: "org_kereru" } } as unknown as ActorContext;
    const toolActor = toolActorFromAuth({ userId: "user-1", tenantId: "kereru", actor });
    expect(toolActor.actor).toBe(actor);
    expect(toolActor.userId).toBe("user-1");
    expect(toolActor.tenantId).toBe("kereru");
  });

  it("T2-12: anonToolActor has no user and no ActorContext", () => {
    expect(anonToolActor("kereru")).toEqual({ userId: "", tenantId: "kereru", actor: null });
  });
});
