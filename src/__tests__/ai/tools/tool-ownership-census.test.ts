/**
 * EBATT-530 — the chat tool census (Sprint 1: C1–C3; Sprint 2: C4–C8; Sprint 3: C9–C14).
 *
 * Proves that support/chat-tool-map.ts builds every tool the authed chat route
 * can register: C1 (every exported factory is built), C2 (ROUTE_FACTORIES equals
 * what route.ts spreads, in both directions), C2b (route.ts has no inline tool
 * besides the anon checkActiveWorkflow stub) and C3 (the map is non-vacuous).
 * C4–C8 (Sprint 2) classify every id-like input key via tool-ownership-registry.ts:
 * the walker reaches nested keys (C4) and throws on node kinds it cannot see
 * through (C5), no key is unclassified (C6), the check can say "no" (C7) and no
 * unowned entry is uncited or stale (C8). C9–C14 (Sprint 3) prove every owned-id
 * tool is probed or exempt, with schema-valid probes that name a synthetic id and
 * cover every action, cited reasons and a ratcheted finding count; executing the
 * probes (FC1/FC2) arrives in Sprints 4–5.
 *
 * THE MIRROR IS DIFFED AGAINST route.ts, NEVER TRANSCRIBED. A C2 failure means
 * the route spreads a factory the census does not build (or vice versa): update
 * ROUTE_FACTORIES in support/chat-tool-map.ts, never this assertion.
 */
import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// server-only is a Next.js build guard imported transitively by the tools
// barrel (calculation-tools) — no-op it in the test runner.
vi.mock("server-only", () => ({}));

import { CENSUS_ROUTE_PROJECT, ROUTE_FACTORIES, SYNTHETIC_PROBE_IDS, buildChatToolMap } from "./support/chat-tool-map";
import type { AIEnv } from "@/lib/ai/provider";
import {
  OWNERSHIP_EXEMPT,
  OWNERSHIP_PROBES,
  UNOWNED_GENERIC_ID_TOOLS,
  UNOWNED_ID_KEYS,
  collectIdKeys,
  coverageGaps,
  isIdLikeKey,
  unclassifiedIdKeys,
} from "@/lib/ai/tools/tool-ownership-registry";

const TOOLS_DIR = join(process.cwd(), "src/lib/ai/tools");
const ROUTE_FILE = join(process.cwd(), "src/app/api/v1/ai/chat/route.ts");
const INDEX_FILE = join(TOOLS_DIR, "index.ts");
// Factories read env at EXECUTE time (tool-tier-registry.test.ts:24-29), so a stub suffices here.
const TOOLS = buildChatToolMap({ DB: {} } as unknown as AIEnv, "user-census");

/** 24 built by createAllTools (index.ts) + 11 route-only (ROUTE_FACTORIES). */
const EXPECTED_FACTORY_COUNT = 35;

/** Probes that FAIL today because of a recorded defect (SPEC §2.6 F1–F3, F1 closed by EBATT-637; F3 closed by EBATT-BUGFIX-2182 (#2182); F4 withdrawn by EBATT-700 (#1912)). Ratchet: a fix PR lowers it; only a new census world exposing a pre-existing defect raises it. */
const OPEN_FINDING_COUNT = 1;
const CITES_FILE_LINE = /\.tsx?:\d+/;

/** Tools the Sprint 3 ownership probes target; their absence would make those probes vacuous. */
const PROBE_TARGETS = [
  "createTransmittal",
  "manageRFI",
  "manageDocumentRegister",
  "readExpertAdvice",
  "saveDeliverableToRegister",
  "generateQuoteRequest",
  "submitLoadProfile",
  "executeWorkflowRisk",
] as const;

function exportedFactories(): string[] {
  return readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith(".ts"))
    .flatMap((f) => [...readFileSync(join(TOOLS_DIR, f), "utf8").matchAll(/export (?:async )?function (create\w+Tools?)\b/g)].map((m) => m[1]))
    .filter((name) => name !== "createAllTools");
}

function calledFactories(source: string): Set<string> {
  return new Set([...source.matchAll(/\b(create\w+Tools?)\(/g)].map((m) => m[1]));
}

function idKeyPaths(name: string): string[] {
  return collectIdKeys(TOOLS[name].inputSchema).map((k) => k.path);
}

describe("EBATT-530 chat tool census", () => {
  it("C1 every exported tool factory is built by createAllTools or ROUTE_FACTORIES", () => {
    const built = calledFactories(readFileSync(INDEX_FILE, "utf8"));
    built.delete("createAllTools");
    for (const f of Object.keys(ROUTE_FACTORIES)) built.add(f);
    const factories = exportedFactories();
    expect(
      factories.filter((f) => !built.has(f)),
      "An exported tool factory is neither called by createAllTools nor listed in ROUTE_FACTORIES, so the " +
        "EBATT-530 census never builds its tools. Register it in index.ts or route.ts, then mirror it.",
    ).toEqual([]);
    expect(
      factories.length,
      "The number of exported tool factories changed. Add a new factory deliberately (and update this pin); a " +
        "factory whose declaration the regex misses (e.g. `export const createX = …`) also shows up here.",
    ).toBe(EXPECTED_FACTORY_COUNT);
  });

  it("C2 ROUTE_FACTORIES is exactly what route.ts spreads besides createAllTools", () => {
    const called = calledFactories(readFileSync(ROUTE_FILE, "utf8"));
    called.delete("createAllTools");
    const mirror = new Set(Object.keys(ROUTE_FACTORIES));
    expect(
      { notMirrored: [...called].filter((f) => !mirror.has(f)), notInRoute: [...mirror].filter((f) => !called.has(f)) },
      "route.ts and support/chat-tool-map.ts disagree. Every factory the route spreads must be built by the " +
        "EBATT-530 census, or its tools escape the ownership registry. Update ROUTE_FACTORIES, never this assertion.",
    ).toEqual({ notMirrored: [], notInRoute: [] });
  });

  it("C2b route.ts defines exactly one inline tool (the anonymous checkActiveWorkflow stub)", () => {
    const src = readFileSync(ROUTE_FILE, "utf8");
    const message =
      "A new inline tool({ in route.ts escapes the factory census. Move it into a factory under src/lib/ai/tools/.";
    expect([...src.matchAll(/\btool\(\{/g)].length, message).toBe(1);
    expect(src, message).toContain("checkActiveWorkflow: tool({");
  });

  it("C3 the built map contains the tools the ownership probes will target (non-vacuity)", () => {
    for (const name of PROBE_TARGETS) {
      expect(Object.keys(TOOLS)).toContain(name);
      expect(TOOLS[name].inputSchema, `${name} has no inputSchema`).toBeDefined();
    }
  });

  it("C4 collectIdKeys finds nested owned keys through arrays and discriminated unions", () => {
    expect(idKeyPaths("createTransmittal")).toEqual(
      expect.arrayContaining(["projectId", "items[].versionId", "recipients[].partyId"]),
    );
    expect(idKeyPaths("manageRFI")).toEqual(expect.arrayContaining(["projectId", "links[].versionId", "rfiId"]));
    // sourceData is a ZodDiscriminatedUnion (quotes/schemas.ts:153); walking it must not throw AND must
    // reach an arm's keys, or the union is invisible to the census.
    expect(idKeyPaths("generateQuoteRequest")).toEqual(
      expect.arrayContaining(["projectId", "sourceData.topologyId", "sourceData.simulationId"]),
    );
  });

  it("C5 collectIdKeys throws on a zod node kind it cannot see through", () => {
    expect(() => collectIdKeys(z.object({ a: z.tuple([z.string()]) }))).toThrow(/unhandled zod node ZodTuple at "a\."/);
    expect(() => collectIdKeys(z.object({ a: z.lazy(() => z.string()) }))).toThrow(/unhandled zod node ZodLazy at "a\."/);
  });

  it("C6 every id-like input key of every chat tool is classified", () => {
    expect(
      unclassifiedIdKeys(TOOLS),
      "Classify each key in tool-ownership-registry.ts: OWNED_ID_KEYS if it names a row a user owns, " +
        "UNOWNED_ID_KEYS / UNOWNED_GENERIC_ID_TOOLS with a file:line reason otherwise. When unsure, it is OWNED.",
    ).toEqual([]);
  });

  it("C7 negative control: an unclassified key and an unowned-tool generic id are both flagged", () => {
    const fake = {
      fake: { inputSchema: z.object({ meetingId: z.string(), nested: z.array(z.object({ id: z.string() })) }) },
    };
    expect(unclassifiedIdKeys(fake)).toEqual(["fake.meetingId", "fake.nested[].id"]);
    expect(["id", "apiKey", "user_id", "docIds"].filter(isIdLikeKey)).toEqual(["id", "apiKey", "user_id", "docIds"]);
    expect(["valid", "paid", "monkey", "keyboard"].filter(isIdLikeKey)).toEqual([]);
  });

  it("C8 every unowned classification cites file:line and names something real", () => {
    for (const [k, why] of [...Object.entries(UNOWNED_ID_KEYS), ...Object.entries(UNOWNED_GENERIC_ID_TOOLS)]) {
      expect(why, `${k}: reason must cite file:line`).toMatch(/\.tsx?:\d+/);
    }
    const allKeys = new Set(Object.values(TOOLS).flatMap((t) => collectIdKeys(t.inputSchema).map((k) => k.key)));
    expect(Object.keys(UNOWNED_ID_KEYS).filter((k) => !allKeys.has(k)), "stale UNOWNED_ID_KEYS entry").toEqual([]);
    const genericless = Object.keys(UNOWNED_GENERIC_ID_TOOLS).filter(
      (name) =>
        !(name in TOOLS) ||
        !collectIdKeys(TOOLS[name].inputSchema).some((k) => ["id", "ids", "key", "keys"].includes(k.key)),
    );
    expect(genericless, "stale UNOWNED_GENERIC_ID_TOOLS entry").toEqual([]);
  });

  it("C9 every tool with an owned id key is probed or exempt", () => {
    expect(
      coverageGaps(TOOLS).uncovered,
      "Each tool takes an owned id but has no probe and no exemption. Add a probe to OWNERSHIP_PROBES in " +
        "tool-ownership-registry.ts (or an exemption citing file:line). Never add an openFinding to go green.",
    ).toEqual([]);
    // Negative control: the check can say "no".
    const fake = { fooAction: { inputSchema: z.object({ projectId: z.string() }) } };
    expect(coverageGaps(fake).uncovered).toEqual(["fooAction"]);
  });

  it("C10 no registry entry is stale or listed twice", () => {
    const { stale, doubled } = coverageGaps(TOOLS);
    expect({ stale, doubled }, "Remove entries naming a tool with no owned key; a tool is probed OR exempt").toEqual({
      stale: [],
      doubled: [],
    });
  });

  it.each(Object.entries(OWNERSHIP_PROBES))(
    "C11/C12 %s probes are schema-valid, name a synthetic id, cover every action",
    (name, entry) => {
      expect(TOOLS[name], `${name} is not in the chat tool map`).toBeDefined();
      const schema = TOOLS[name].inputSchema as z.ZodTypeAny;
      const ids = Object.values(SYNTHETIC_PROBE_IDS);
      const parsed = entry.probes.map((p) => schema.parse(p.input(SYNTHETIC_PROBE_IDS)) as Record<string, unknown>);
      for (const value of parsed) {
        expect(ids.some((id) => JSON.stringify(value).includes(id)), `${name}: probe names no synthetic id`).toBe(true);
      }
      const action = schema instanceof z.ZodObject ? schema.shape.action : undefined;
      if (action instanceof z.ZodEnum) {
        expect(new Set(parsed.map((v) => v.action)), `${name}: every action needs a probe`).toEqual(
          new Set(action.options),
        );
      }
    },
  );

  it("C11b synthetic probe ids are distinct and never the route closure id", () => {
    const ids = Object.values(SYNTHETIC_PROBE_IDS);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).not.toContain(CENSUS_ROUTE_PROJECT);
  });

  it("C12b both action-enum tools are actually checked (non-vacuity of C12)", () => {
    const actions = (name: string): unknown[] =>
      OWNERSHIP_PROBES[name].probes.map((p) => p.input(SYNTHETIC_PROBE_IDS).action);
    expect(actions("manageDocumentRegister")).toEqual(["list", "transition", "verify_chain"]);
    expect(actions("manageRFI")).toEqual(["create", "list", "transition"]);
    // C12 only runs when `action` is a bare ZodEnum on a ZodObject; an .optional()/.default() wrap
    // would skip it silently, so pin the schema shape itself.
    for (const name of ["manageDocumentRegister", "manageRFI"]) {
      const schema = TOOLS[name].inputSchema;
      expect(schema, `${name}: inputSchema must be a ZodObject`).toBeInstanceOf(z.ZodObject);
      expect((schema as z.ZodObject<z.ZodRawShape>).shape.action, `${name}: action must be a bare ZodEnum`).toBeInstanceOf(z.ZodEnum);
    }
  });

  it("C13 every exemption and every openFinding cites file:line", () => {
    for (const [name, why] of Object.entries(OWNERSHIP_EXEMPT)) expect(why, `${name}: exemption`).toMatch(CITES_FILE_LINE);
    for (const [name, entry] of Object.entries(OWNERSHIP_PROBES)) {
      for (const p of entry.probes) if (p.openFinding !== undefined) expect(p.openFinding, name).toMatch(CITES_FILE_LINE);
    }
  });

  it("C14 the number of pinned findings is exactly OPEN_FINDING_COUNT (ratchet)", () => {
    const pinned = Object.values(OWNERSHIP_PROBES)
      .flatMap((e) => e.probes)
      .filter((p) => p.openFinding !== undefined);
    expect(
      pinned.length,
      "A fix deletes its openFinding AND lowers OPEN_FINDING_COUNT in the same PR. Never add an openFinding " +
        "to make a new tool green: a new failing probe is a finding for the operator (SPEC §5 rebase rule).",
    ).toBe(OPEN_FINDING_COUNT);
  });
});
