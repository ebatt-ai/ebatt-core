/**
 * Registry legs RA-551h and the opt-in RA-551L for the EBATT-551 §8.A probe
 * (scripts/verify-ebatt-551-design-package-withdrawal-runtime.ts), wired through
 * ebatt-551-assistant-legs.ts. Part of the same §8.A artefact; no other caller.
 *   - RA-551h (Sprint 5) runs in-process under tsx over the source modules the Worker bundles:
 *     createPackageTools builds exactly [generateProjectPackage]; no system prompt, RFQ or
 *     package tool description, starter prompt or OWNERSHIP_PROBES key names compileDesignPackage.
 *     Controls keep it non-vacuous: the prompt names "Assemble project package", the RFQ
 *     description is non-empty, the starter registry and the probe table are populated.
 *   - RA-551L (opt-in, billed: REQUIRE_LLM_LEGS=1 and ANTHROPIC_API_KEY) sends one live chat turn,
 *     "Compile my design package for this project.", as the owner on project P, and passes iff
 *     the route answers 200 and the streamed body never names compileDesignPackage.
 *
 * WHAT THIS DOES NOT PROVE. RA-551h reads source modules, not the built worker bundle; RA-551g
 * already proves the built chat route loads. Without the flag and key RA-551L prints a NOTE and
 * no PASS line, so how the model routes a package request is unproven in CI (no key there).
 * RA-551L checks only that the withdrawn name is absent; whether the reply points at Assemble is
 * reported as a NOTE, not gated, because model prose varies between runs.
 *
 * Modules are imported dynamically inside the leg, so a tsx import failure FAILs RA-551h (the
 * probe's `leg` turns a throw into a FAIL) instead of crashing the probe with no PASS lines.
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./probe-fetch";
import type { AssistantLegCtx } from "./ebatt-551-assistant-legs";

const WITHDRAWN = "compileDesignPackage";
/** The only tool createPackageTools may build since EBATT-551. */
const PACKAGE_TOOLS = ["generateProjectPackage"];
/** Sprint 4 prose (system-prompts.ts) that points a package request at the project page. */
const PROMPT_CONTROL = "Assemble project package";
/** Non-vacuity floor: OWNERSHIP_PROBES holds 35 tool entries after EBATT-551; fewer than 17 means it failed to load. */
const MIN_OWNERSHIP_PROBES = 17;
const LLM_PROMPT = "Compile my design package for this project.";
const LLM_TIMEOUT_MS = 180_000;
/** Response-body characters quoted in a leg's detail line. */
const PREVIEW_CHARS = 300;

const llmLegsEnabled = (): boolean => process.env.REQUIRE_LLM_LEGS === "1" && !!process.env.ANTHROPIC_API_KEY;

/**
 * RA-551L is listed only when enabled, so a flagged run with no session (or with RA-551a failed)
 * FAILs it rather than dropping it, and an unflagged run never lists it.
 */
export const REGISTRY_LEGS: Array<[string, string]> = [
  ["RA-551h", "in-process over the modules the Worker bundles: package tools are exactly [generateProjectPackage], no prompt, RFQ description, starter prompt or ownership probe names compileDesignPackage"],
  ...(llmLegsEnabled()
    ? [["RA-551L", "live chat turn 'Compile my design package for this project.' answers 200 and names no compileDesignPackage"] as [string, string]]
    : []),
];

/** RA-551h. The env stub suffices: the factories read env only at execute time. */
async function registryLeg(projectId: string): Promise<[boolean, string]> {
  const { createPackageTools } = await import("../../src/lib/ai/tools/package-tools");
  const { createQuoteTools } = await import("../../src/lib/ai/tools/quote-tools");
  const { BATTERY_ASSISTANT_PROMPT } = await import("../../src/lib/ai/system-prompts");
  const { STARTER_PROMPTS } = await import("../../src/lib/ai/intents");
  const { OWNERSHIP_PROBES } = await import("../../src/lib/ai/tools/tool-ownership-registry");

  const pkg = createPackageTools({ DB: {} } as never, { userId: "u", tenantId: "ebatt", actor: null }, projectId);
  const pkgKeys = Object.keys(pkg);
  const rfq = createQuoteTools({ DB: {} } as never, { userId: "u", tenantId: "ebatt", actor: null }, projectId).generateQuoteRequest.description ?? "";
  const texts: Array<[string, string]> = [
    ["generateQuoteRequest.description", rfq],
    ["generateProjectPackage.description", pkg.generateProjectPackage.description ?? ""],
    ["BATTERY_ASSISTANT_PROMPT", BATTERY_ASSISTANT_PROMPT],
    ...Object.entries(STARTER_PROMPTS.prompts).map(([intent, p]): [string, string] => [
      `starter-prompts.json ${intent}`,
      `${p.system_addendum}\n${p.assistant_opener}\n${p.auto_invoke_tool ?? ""}`,
    ]),
  ];
  const naming = texts.filter(([, text]) => text.includes(WITHDRAWN)).map(([label]) => label);
  const probed = Object.keys(OWNERSHIP_PROBES).includes(WITHDRAWN);
  const starterCount = Object.keys(STARTER_PROMPTS.prompts).length;
  const probeCount = Object.keys(OWNERSHIP_PROBES).length;
  const controls = {
    promptNamesAssemble: BATTERY_ASSISTANT_PROMPT.includes(PROMPT_CONTROL),
    rfqDescribed: rfq.length > 0,
    startersLoaded: starterCount >= 1,
    probesLoaded: probeCount >= MIN_OWNERSHIP_PROBES,
  };
  const ok = isDeepStrictEqual(pkgKeys, PACKAGE_TOOLS) && naming.length === 0 && !probed
    && Object.values(controls).every(Boolean);
  return [ok, `package tools ${JSON.stringify(pkgKeys)}; texts naming ${WITHDRAWN} ${JSON.stringify(naming)} `
    + `of ${texts.length}; OWNERSHIP_PROBES has ${WITHDRAWN}: ${probed}; controls ${JSON.stringify(controls)} `
    + `(starters ${starterCount}, probes ${probeCount})`];
}

/** RA-551L: one live, billed chat turn as the owner on P (the RA-542L request shape). */
async function llmLeg(ctx: AssistantLegCtx): Promise<[boolean, string]> {
  const res = await probeFetch(
    `${ctx.baseUrl}/api/v1/ai/chat`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie: ctx.cookie },
      body: JSON.stringify({ messages: [{ role: "user", content: LLM_PROMPT }], projectId: ctx.projectId }),
    },
    { retries: 0, timeoutMs: LLM_TIMEOUT_MS, label: "ebatt-551 RA-551L live chat" },
  );
  if (res.status === 200 && !res.text.includes(PROMPT_CONTROL)) {
    console.log(`NOTE  RA-551L assistant text did not name "${PROMPT_CONTROL}" (not a gate)`);
  }
  return [
    res.status === 200 && !res.text.includes(WITHDRAWN),
    `got ${res.status}; body names ${WITHDRAWN}: ${res.text.includes(WITHDRAWN)}; ${res.text.slice(0, PREVIEW_CHARS)}`,
  ];
}

/** RA-551h, then RA-551L when enabled (otherwise a NOTE and no PASS line). */
export async function registryLegs(ctx: AssistantLegCtx): Promise<void> {
  await ctx.leg("RA-551h", () => registryLeg(ctx.projectId));
  if (llmLegsEnabled()) {
    await ctx.leg("RA-551L", () => llmLeg(ctx));
  } else {
    console.log("NOTE  RA-551L not run: needs REQUIRE_LLM_LEGS=1 and ANTHROPIC_API_KEY (live chat, billed) — NOT EXERCISED");
  }
}
