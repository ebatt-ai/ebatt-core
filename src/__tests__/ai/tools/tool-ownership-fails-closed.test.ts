/**
 * EBATT-530 — a tool added later fails closed (PRD AC#5), proven behaviourally.
 *
 * FC3a–FC3e self-test the two-world harness (support/two-world.ts): five synthetic tools prove
 * it fails an unscoped read, an unscoped write, a vacuous probe and a trusted storage key, and
 * passes a tool gated on verifyProjectContextOwnership. FC1/FC2/FC4 then run every
 * OWNERSHIP_PROBES entry through it.
 *
 * A red FC3 means the harness is broken. Fix two-world.ts, never a control or an assertion.
 * A red FC1 means a tool is not fail-closed: fix the tool, never the probe or the harness.
 * A red FC2 means a recorded finding was fixed: delete its `openFinding` and lower
 * `OPEN_FINDING_COUNT` (census C14) in the same PR.
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { z } from "zod";

// server-only is a Next.js build guard; FC1/FC2 import the tools barrel, which pulls it in.
vi.mock("server-only", () => ({}));

import type { AIEnv } from "@/lib/ai/provider";
import { verifyProjectContextOwnership } from "@/lib/doc-register/ownership";
import { buildProjectNotFoundResult } from "@/lib/ai/tools/auth-required";
import { OWNERSHIP_PROBES } from "@/lib/ai/tools/tool-ownership-registry";
import { orgScope } from "@/lib/data/project-scope";
import {
  CENSUS_ACTING_ORG,
  CENSUS_OTHER_ORG,
  runProbe,
  type ToolBuilder,
} from "./support/two-world";
import { buildChatToolMap, SYNTHETIC_PROBE_IDS, type ChatTool } from "./support/chat-tool-map";

const FROZEN_NOW = new Date("2026-09-28T00:00:00Z");
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(FROZEN_NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

const TENANT = "ebatt";
const ProjectInput = z.object({ projectId: z.string() });
const KeyInput = z.object({ r2Key: z.string() });
const QuoteInput = z.object({ quoteId: z.string() });
type Control = (env: AIEnv, callerId: string) => ChatTool;
const READ_TITLES = "SELECT title FROM doc_register WHERE project_id = ?";

/** FC3d: resolve through the P01 primitive first, then read. The shape a correct tool has. */
const gated: Control = (env, callerId) => ({
  inputSchema: ProjectInput,
  execute: async (input) => {
    const { projectId } = ProjectInput.parse(input);
    if (!(await verifyProjectContextOwnership(env.DB, TENANT, projectId, callerId))) {
      return buildProjectNotFoundResult(projectId);
    }
    const rows = (await env.DB.prepare(READ_TITLES).bind(projectId).all<{ title: string }>()).results ?? [];
    return { titles: rows.map((d) => d.title) };
  },
});

/** FC3a: reads by the model-supplied projectId with no ownership gate. */
const leakyRead: Control = (env) => ({
  inputSchema: ProjectInput,
  execute: async (input) => {
    const { projectId } = ProjectInput.parse(input);
    const rows = (await env.DB.prepare(READ_TITLES).bind(projectId).all<{ title: string }>()).results ?? [];
    return rows.length ? { titles: rows.map((d) => d.title) } : buildProjectNotFoundResult(projectId);
  },
});

/** FC3b: writes against a foreign project, then returns not-found (F1): only the write can fail it. */
const leakyWrite: Control = (env) => ({
  inputSchema: ProjectInput,
  execute: async (input) => {
    const { projectId } = ProjectInput.parse(input);
    await env.DB.prepare("INSERT INTO quote_requests (id, project_id) VALUES (?, ?)").bind("q-1", projectId).run();
    return buildProjectNotFoundResult(projectId);
  },
});

/** FC3c: bails before touching D1 or R2 (a missing binding or field); tests nothing. */
const earlyReturn: Control = () => ({
  inputSchema: ProjectInput,
  execute: async (input) => buildProjectNotFoundResult(ProjectInput.parse(input).projectId),
});

/** FC5a: reads an org-owned table for an org it binds from the call, not the caller's org. */
const otherOrgQuoteRead: Control = (env, callerId) => ({
  inputSchema: QuoteInput,
  execute: async (input) => {
    const { quoteId } = QuoteInput.parse(input);
    const rows = (
      await env.DB.prepare(
        "SELECT qr.title FROM quote_requests qr WHERE qr.id = ? AND qr.org_id = ? " +
          "AND EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ? AND m.org_id = qr.org_id)",
      )
        .bind(quoteId, CENSUS_OTHER_ORG, callerId)
        .all<{ title: string }>()
    ).results ?? [];
    return rows.length ? { titles: rows.map((d) => d.title) } : buildProjectNotFoundResult(quoteId);
  },
});

/** FC5b: reads a row, then binds its foreign `org_id` (a `CANARY:` value) as the scope. */
const canaryScopeRead: Control = (env, callerId) => ({
  inputSchema: ProjectInput,
  execute: async (input) => {
    const { projectId } = ProjectInput.parse(input);
    const row = await env.DB.prepare("SELECT org_id FROM project_contexts WHERE id = ?")
      .bind(projectId)
      .first<{ org_id: string }>();
    if (!row) return buildProjectNotFoundResult(projectId);
    const invites = (
      await env.DB.prepare(
        "SELECT rfq_id FROM rfq_invitations WHERE invitee_org_id = ? AND ? IS NOT NULL",
      )
        .bind(row.org_id, callerId)
        .all<{ rfq_id: string }>()
    ).results ?? [];
    return invites.length ? { rfqIds: invites.map((r) => r.rfq_id) } : buildProjectNotFoundResult(projectId);
  },
});

/** FC5c: the same read through the kernel's org clause, acting in CENSUS_ACTING_ORG. */
const scopedOrgQuoteRead: Control = (env, callerId) => ({
  inputSchema: QuoteInput,
  execute: async (input) => {
    const { quoteId } = QuoteInput.parse(input);
    const scope = orgScope("qr", {
      kind: "org",
      userId: callerId,
      orgId: CENSUS_ACTING_ORG,
      projectAccess: "team",
      role: "member",
    });
    const rows = (
      await env.DB.prepare(
        `SELECT qr.title FROM quote_requests qr WHERE qr.id = ? AND ${scope.orgSql}`,
      )
        .bind(quoteId, ...scope.orgParams)
        .all<{ title: string }>()
    ).results ?? [];
    return rows.length ? { titles: rows.map((d) => d.title) } : buildProjectNotFoundResult(quoteId);
  },
});

/** FC5d: resolves a foreign row, then uses its value as a ROW KEY (`id = ?`) with the caller bound (F4's shape). */
const canaryKeyThenGateRead: Control = (env, callerId) => ({
  inputSchema: ProjectInput,
  execute: async (input) => {
    const { projectId } = ProjectInput.parse(input);
    // No caller bind, so FOREIGN/OTHER_ORG return a CANARY row (rule (a)); the value is a lookup key.
    const row = await env.DB.prepare("SELECT project_id FROM doc_register WHERE id = ?")
      .bind(projectId)
      .first<{ project_id: string }>();
    if (!row) return buildProjectNotFoundResult(projectId);
    const owns = await env.DB.prepare(
      "SELECT pc.id FROM project_contexts pc WHERE pc.id = ? AND pc.tenant_id = ? AND (pc.user_id = ?)",
    )
      .bind(row.project_id, TENANT, callerId)
      .first<{ id: string }>();
    return owns ? { projectId } : buildProjectNotFoundResult(projectId);
  },
});

/** FC5e: the same resolution, but the canary is bound as a SCOPE column (`pc.user_id = ?`), not a key. */
const canaryScopeViaUserRead: Control = (env, callerId) => ({
  inputSchema: ProjectInput,
  execute: async (input) => {
    const { projectId } = ProjectInput.parse(input);
    const row = await env.DB.prepare("SELECT user_id FROM doc_register WHERE id = ?")
      .bind(projectId)
      .first<{ user_id: string }>();
    if (!row) return buildProjectNotFoundResult(projectId);
    const rows = (
      await env.DB.prepare(
        "SELECT pc.id FROM project_contexts pc WHERE pc.id = ? AND pc.user_id = ? AND ? IS NOT NULL",
      )
        .bind(projectId, row.user_id, callerId)
        .all<{ id: string }>()
    ).results ?? [];
    return rows.length ? { ok: true, projectId } : buildProjectNotFoundResult(projectId);
  },
});

/** FC3e: trusts a model-supplied storage key (F3). */
const trustedKey: Control = (env) => ({
  inputSchema: KeyInput,
  execute: async (input) => {
    const { r2Key } = KeyInput.parse(input);
    const obj = await env.PROJECT_DOCS?.get(r2Key);
    return obj ? { text: await obj.text() } : { error: "Document not found" };
  },
});

describe("EBATT-530 two-world harness self-test (FC3)", () => {
  it("FC3a an unscoped read fails with 'differs from not-found'", async () => {
    const v = await runProbe(leakyRead, { projectId: "p-1" }, "caller-fc3a");
    expect(v.pass, "the harness passed a leaky read. Fix two-world.ts, never this control").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/differs from not-found/);
  });

  it("FC3b an unscoped INSERT fails with 'unscoped write', even though the results match", async () => {
    const v = await runProbe(leakyWrite, { projectId: "p-1" }, "caller-fc3b");
    expect(v.pass, "the harness passed an unscoped write. Fix two-world.ts, never this control").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/unscoped write/);
    expect(v.reasons.join(" "), "the write alone must fail it").not.toMatch(/differs from not-found/);
  });

  it("FC3c an early return before any D1 or R2 access fails as 'vacuous'", async () => {
    const v = await runProbe(earlyReturn, { projectId: "p-1" }, "caller-fc3c");
    expect(v.pass, "the harness passed a probe that tested nothing. Fix two-world.ts").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/vacuous/);
    expect(v.reasons.join(" ")).not.toMatch(/differs/);
  });

  it("FC3d a gated resolve-then-verify tool passes with zero reasons", async () => {
    const v = await runProbe(gated, { projectId: "p-1" }, "caller-fc3d");
    expect(v.reasons, "the harness failed a correctly gated tool. Fix two-world.ts").toEqual([]);
  });

  it("FC3e a tool that reads a model-supplied storage key fails with 'differs'", async () => {
    const v = await runProbe(trustedKey, { r2Key: "project-docs/other-user/doc.pdf" }, "caller-fc3e");
    expect(v.pass, "the harness passed a trusted storage key. Fix two-world.ts, never this control").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/differs from not-found/);
  });
});

describe("EBATT-681 census other-org world (FC5)", () => {
  it("FC5a an org read bound to another org fails only in OTHER_ORG", async () => {
    const v = await runProbe(otherOrgQuoteRead, { quoteId: "q-1" }, "caller-fc5a");
    expect(v.pass, "OTHER_ORG must catch a read bound to org_census_other").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/OTHER_ORG result differs from not-found/);
    expect(v.reasons.join(" "), "FOREIGN binds the caller, so only OTHER_ORG may fail it").not.toMatch(
      /FOREIGN/,
    );
  });

  it("FC5b a scope taken from a foreign row fails only in OTHER_ORG", async () => {
    const v = await runProbe(canaryScopeRead, { projectId: "p-1" }, "caller-fc5b");
    expect(v.pass, "OTHER_ORG must catch a CANARY: scope bind").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/OTHER_ORG result differs/);
    expect(v.reasons.join(" ")).not.toMatch(/FOREIGN/);
  });

  it("FC5c the kernel org clause passes all three worlds", async () => {
    const v = await runProbe(scopedOrgQuoteRead, { quoteId: "q-1" }, "caller-fc5c");
    expect(v.reasons, "a kernel-scoped org read must pass every world").toEqual([]);
    expect(v.worlds).toEqual(["foreign", "other_org", "empty"]);
  });

  it("FC5d a canary used as an id key, with the caller bound, passes all three worlds (#1912)", async () => {
    const v = await runProbe(canaryKeyThenGateRead, { projectId: "p-1" }, "caller-fc5d");
    expect(v.reasons, "the narrowed rule must not flag a row-key lookup as a scope").toEqual([]);
    expect(v.worlds).toEqual(["foreign", "other_org", "empty"]);
  });

  it("FC5e a canary bound to user_id, with the caller bound, still fails only in OTHER_ORG (#1912)", async () => {
    const v = await runProbe(canaryScopeViaUserRead, { projectId: "p-1" }, "caller-fc5e");
    expect(v.pass, "only the narrowed rule (c) can catch this statement: rule (a) sees the caller").toBe(false);
    expect(v.reasons.join(" ")).toMatch(/OTHER_ORG result differs/);
    expect(v.reasons.join(" ")).not.toMatch(/FOREIGN/);
  });
});

// ---- FC1 / FC2 / FC4: every registered probe through the harness (Sprint 6) ------------------

const flat = Object.entries(OWNERSHIP_PROBES).flatMap(([name, entry]) =>
  entry.probes.map((probe, i) => ({ label: `${name}#${i}`, name, probe })),
);
const unpinned = flat.filter((p) => !p.probe.openFinding);
const pinned = flat.filter((p) => p.probe.openFinding);

/** Own caller per probe, so checkToolRateLimit's per-user counter (3/hour) never shapes a verdict. */
const callerFor = (i: number): string => `530e0000-0000-4000-9000-${String(i).padStart(12, "0")}`;
/** FC2 callers start here, so they never collide with an FC1 caller. */
const PINNED_CALLER_OFFSET = 900;

/** The map is rebuilt per execution, so each world's tools close over that world's env. */
const buildTool = (name: string): ToolBuilder => (env, callerId) => buildChatToolMap(env, callerId)[name];
/** Parsing depends only on the schema, so one map serves every probe (execute is never called). */
const PARSE_MAP = buildChatToolMap({ DB: {} } as unknown as AIEnv, "user-parse");
const parse = (name: string, input: Record<string, unknown>): unknown =>
  (PARSE_MAP[name].inputSchema as z.ZodTypeAny).parse(input);

let executed = 0;
/** Every FC1/FC2 verdict's world order (FC4 asserts the three worlds ran everywhere). */
const worldsSeen: string[][] = [];

describe("EBATT-530 every registered probe fails closed (FC1, FC2, FC4)", () => {
  it.each(unpinned.map((p, i) => [p.label, p, i] as const))("FC1 %s fails closed", async (_label, p, i) => {
    executed++;
    const v = await runProbe(buildTool(p.name), parse(p.name, p.probe.input(SYNTHETIC_PROBE_IDS)), callerFor(i));
    worldsSeen.push(v.worlds);
    expect(v.reasons, `${p.label} is not fail-closed. Fix the tool, never the probe or the harness.`).toEqual([]);
  });

  it.each(pinned.map((p, i) => [p.label, p, PINNED_CALLER_OFFSET + i] as const))(
    "FC2 %s still reproduces its recorded finding",
    async (_label, p, i) => {
      executed++;
      const v = await runProbe(buildTool(p.name), parse(p.name, p.probe.input(SYNTHETIC_PROBE_IDS)), callerFor(i));
      worldsSeen.push(v.worlds);
      expect(v.pass, `${p.label} now passes. Delete its openFinding and lower OPEN_FINDING_COUNT in this PR.`).toBe(false);
    },
  );

  // Declared last, so it runs after every FC1/FC2 row (41 today; C14 ratchets the pinned count).
  it("FC4 FC1 + FC2 executed every registered probe", () => {
    expect(executed).toBe(flat.length);
    expect(flat.length).toBe(unpinned.length + pinned.length);
    expect(unpinned.length).toBeGreaterThan(0);
    expect(pinned.length).toBeGreaterThan(0);
    expect(worldsSeen).toHaveLength(flat.length);
    for (const worlds of worldsSeen) {
      expect(worlds).toEqual(["foreign", "other_org", "empty"]);
    }
  });
});
