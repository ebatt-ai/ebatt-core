/**
 * EBATT-924 Sprint 4: the reply check on the live chat stream. A `StreamTextTransform`
 * runs upstream of the SDK's `eventProcessor`, so `onFinish`'s text, `collectTurnParts`
 * and the persisted row all see the corrected reply. A text part is buffered from
 * `text-start` to `text-end` and released at its end (SPEC §7), so a violating sentence
 * never reaches the client. Fail-open on a check error, fail-closed on a violation: one
 * bounded repair call, then paragraph fallback sentences. Server-side only; not exported
 * from the pure barrel.
 */
import { generateText, type LanguageModel, type ModelMessage, type StreamTextTransform, type TextStreamPart, type ToolSet } from "ai";
import { buildAnthropicOptions } from "../provider-options";
import { checkReply } from "./check";
import { quantitiesFromUnknown, splitSentences } from "./normalise";
import { collectEarlierToolResults } from "./turn-history";
import { REPLY_FALLBACK_SENTENCES, REPLY_VIOLATION_KINDS, type ReplyCheckInput, type ReplyCheckRecord, type ReplyCheckResult, type ReplyCheckToolResult, type ReplyViolation, type ReplyViolationKind } from "./types";

/** Upper bound on the one non-streaming repair call; a timeout is a failed repair. */
export const REPAIR_TIMEOUT_MS = 20_000;
const MAX_REPAIR_OUTPUT_TOKENS = 8000;
const PARAGRAPH_SPLIT = /\n{2,}/;
const REPAIR_SYSTEM_PROMPT = "You are correcting one reply from a battery engineering assistant. Rewrite the reply so that every listed violation is fixed and every other fact, heading and table is preserved. Return only the corrected reply, with no preamble.";
const REPAIR_KIND_INSTRUCTIONS: Readonly<Record<string, string>> = {
  method_misnamed: 'Name the method "LFP-1 (eBatt method, ADR-077)" and never write "IEEE 485" for a lithium result.',
  excluded_recommended: "Do not recommend or qualify the named battery model.",
  below_requirement: "State the shortfall against the required capacity.",
  unsourced_number: "Remove the figure or attribute it to the tool result.",
};

export interface ReplyCheckTransformOptions {
  model: LanguageModel; record: ReplyCheckRecord | null; userText: string; threadId: string | null; messageId: string | null;
  modelId: string; requestId: string;
  /** Earlier turns' final tool results: figure sourcing only, never the design detectors. */
  seedToolResults?: ReadonlyArray<ReplyCheckToolResult>;
  /** Injected by unit tests; defaults to repairReply(model, …). */
  repair?: (args: { text: string; violations: ReplyViolation[] }) => Promise<string>;
  /** Injected by unit tests to prove fail-open; defaults to checkReply. */
  check?: (input: ReplyCheckInput) => ReplyCheckResult;
  /** Injected by unit tests; defaults to console.log(JSON.stringify(line)). */
  log?: (line: Record<string, unknown>) => void;
}

type TextEndPart<TOOLS extends ToolSet> = Extract<TextStreamPart<TOOLS>, { type: "text-end" }>;
type StreamController<TOOLS extends ToolSet> = TransformStreamDefaultController<TextStreamPart<TOOLS>>;
interface OpenBuffer<TOOLS extends ToolSet> { id: string; parts: TextStreamPart<TOOLS>[]; text: string; }

/** Buffers one text part, checks it at text-end, repairs once, then falls back. */
export function createReplyCheckTransform<TOOLS extends ToolSet>(options: ReplyCheckTransformOptions): StreamTextTransform<TOOLS> {
  return () => {
    const results: ReplyCheckToolResult[] = [];
    // EBATT-957 Sprint 2: fold the earlier turns' quantities into the record once; the
    // three design detectors keep reading the current turn's `results`. Operator
    // amendment 3: no edit to types.ts/check.ts and no widening of check.ts:67's gate.
    const seedQuantities = (options.seedToolResults ?? []).flatMap((r) => quantitiesFromUnknown(r.output));
    const checkRecord: ReplyCheckRecord | null =
      options.record == null && seedQuantities.length === 0
        ? null
        : {
            quantities: [...(options.record?.quantities ?? []), ...seedQuantities],
            requiredCapacityAh: options.record?.requiredCapacityAh ?? null,
          };
    let open: OpenBuffer<TOOLS> | null = null;
    const check = options.check ?? checkReply;
    const repair = options.repair ?? ((args: { text: string; violations: ReplyViolation[] }) => repairReply(options.model, args.text, args.violations, options.modelId));
    const log = options.log ?? ((line: Record<string, unknown>) => { console.log(JSON.stringify(line)); });
    const enqueueBuffered = (buffered: OpenBuffer<TOOLS>, terminating: TextEndPart<TOOLS> | null, controller: StreamController<TOOLS>): void => {
      buffered.parts.forEach((part) => controller.enqueue(part));
      if (terminating) controller.enqueue(terminating);
    };
    const emitCorrected = (id: string, text: string, controller: StreamController<TOOLS>): void => {
      controller.enqueue({ type: "text-start", id } as TextStreamPart<TOOLS>);
      controller.enqueue({ type: "text-delta", id, text } as TextStreamPart<TOOLS>);
      controller.enqueue({ type: "text-end", id } as TextStreamPart<TOOLS>);
    };
    const logHit = (stage: string, result: ReplyCheckResult, repaired: boolean, replaced: boolean, repairMs: number): void => log({
      event: "assistant_reply_check", requestId: options.requestId, threadId: options.threadId, messageId: options.messageId, modelId: options.modelId, stage,
      kinds: result.violations.map((v) => v.kind), violations: result.violations.map((v) => ({ kind: v.kind, match: v.match })), repaired, replaced, repairMs,
    });
    // Releases the open buffer with the check's verdict; `terminating` is the original text-end, or null on a flush.
    const finishPart = async (controller: StreamController<TOOLS>, terminating: TextEndPart<TOOLS> | null): Promise<void> => {
      const buffered = open;
      open = null;
      if (!buffered) { if (terminating) controller.enqueue(terminating); return; }
      const { id, text } = buffered;
      const stage = terminating ? "text-end" : "flush";
      let result: ReplyCheckResult;
      try {
        result = check({ text, toolResults: results, record: checkRecord, userText: options.userText });
      } catch (err) {
        log({ event: "assistant_reply_check_error", requestId: options.requestId, threadId: options.threadId, messageId: options.messageId, modelId: options.modelId, stage, error: messageOf(err) });
        enqueueBuffered(buffered, terminating, controller);
        return;
      }
      if (result.violations.length === 0) { enqueueBuffered(buffered, terminating, controller); return; }
      let repairedText: string | null = null;
      const repairStart = Date.now();
      try { repairedText = await repair({ text, violations: result.violations }); } catch { repairedText = null; }
      const repairMs = Date.now() - repairStart;
      let remaining = result.violations;
      if (repairedText != null) {
        try { remaining = check({ text: repairedText, toolResults: results, record: checkRecord, userText: options.userText }).violations; }
        catch { remaining = result.violations; }
      }
      if (repairedText != null && remaining.length === 0) {
        logHit(stage, result, true, false, repairMs);
        emitCorrected(id, repairedText, controller);
        return;
      }
      logHit(stage, result, false, true, repairMs);
      emitCorrected(id, replaceOffendingParagraphs(repairedText ?? text, remaining.length > 0 ? remaining : result.violations), controller);
    };
    return new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      async transform(part, controller) {
        switch (part.type) {
          case "text-start":
            if (open) await finishPart(controller, null);
            open = { id: part.id, parts: [part], text: "" };
            return;
          case "text-delta":
            if (open && part.id === open.id) { open.text += part.text; open.parts.push(part); return; }
            controller.enqueue(part);
            return;
          case "text-end":
            if (open && part.id === open.id) await finishPart(controller, part);
            else controller.enqueue(part);
            return;
          case "finish-step":
          case "finish":
            if (open) await finishPart(controller, null);
            controller.enqueue(part);
            return;
          case "abort":
          case "error":
            if (open) { const buffered = open; open = null; enqueueBuffered(buffered, null, controller); }
            controller.enqueue(part);
            return;
          case "tool-result":
            if (part.preliminary !== true) results.push({ toolName: part.toolName, input: part.input, output: part.output });
            controller.enqueue(part);
            return;
          default:
            controller.enqueue(part);
        }
      },
      async flush(controller) { if (open) await finishPart(controller, null); },
    });
  };
}

const normaliseWhitespace = (text: string): string => text.replace(/\s+/g, " ").trim();

const LIST_MARKER_ONLY = /^\s*(?:[-*+]|\d+\.)\s*$/;
const LIST_LINE = /^(?:[-*+]|\d+\.)\s/;
/** GFM-permissive delimiter row; local because the renderer module is client-side (keep in step by intent). */
const TABLE_DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** Collapse spaces/tabs within a line and trim it, keeping a list line's leading whitespace (A2.4). */
function normaliseLine(line: string): string {
  const indent = /^[ \t]*/.exec(line)?.[0] ?? "";
  const body = line.slice(indent.length);
  if (LIST_LINE.test(body)) return `${indent}${body.replace(/[ \t]+/g, " ").trimEnd()}`;
  return line.replace(/[ \t]+/g, " ").trim();
}

const fallbackFor = (violations: ReplyViolation[]): string => {
  const kinds = new Set(violations.map((v) => v.kind));
  return REPLY_VIOLATION_KINDS.filter((kind) => kinds.has(kind)).map((kind) => REPLY_FALLBACK_SENTENCES[kind]).join(" ");
};

const UNSOURCED_NUMBER: ReplyViolationKind = "unsourced_number";

/** Removes the given sentences from one paragraph, right to left so earlier offsets stay valid. */
function removeSentences(paragraph: string, sentences: ReadonlyArray<string>): string {
  const targets = new Set(sentences.map(normaliseWhitespace));
  const lines = paragraph.split("\n");
  const lineStarts: number[] = [];
  let offset = 0;
  for (const line of lines) {
    lineStarts.push(offset);
    offset += line.length + 1;
  }
  const kept = [...lines];
  const flagged = new Array<boolean>(lines.length).fill(false);
  const ranges = splitSentences(paragraph)
    .filter((range) => targets.has(normaliseWhitespace(range.text)))
    .sort((a, b) => b.start - a.start);
  for (const range of ranges) {
    let index = 0;
    for (let line = 0; line < lineStarts.length; line += 1) {
      if (lineStarts[line] <= range.start) index = line;
      else break;
    }
    // A splitSentences range never crosses "\n", so it belongs to exactly one line.
    flagged[index] = true;
    const start = range.start - lineStarts[index];
    const end = range.end - lineStarts[index];
    kept[index] = `${kept[index].slice(0, start)}${kept[index].slice(end)}`;
  }

  // A2 rules 1-2: a table without its header, or without a surviving body row, is not a table.
  // Removing only the header line used to leave a bare delimiter row for the renderer to print.
  const blanked = new Array<boolean>(lines.length).fill(false);
  for (let i = 0; i + 1 < lines.length; i += 1) {
    if (!lines[i].includes("|") || !TABLE_DELIMITER_ROW.test(lines[i + 1])) continue;
    let bodyEnd = i + 2;
    while (bodyEnd < lines.length && lines[bodyEnd].trim() !== "" && lines[bodyEnd].includes("|")) {
      bodyEnd += 1;
    }
    let everyBodyRowBlank = bodyEnd > i + 2;
    for (let row = i + 2; row < bodyEnd; row += 1) {
      if (kept[row].trim() !== "") {
        everyBodyRowBlank = false;
        break;
      }
    }
    if (flagged[i] || everyBodyRowBlank) {
      for (let line = i; line < bodyEnd; line += 1) blanked[line] = true;
    }
    i = bodyEnd - 1;
  }

  const out: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = blanked[i] ? "" : kept[i];
    // A2 rule 3: a line left holding only a list marker ("3.", "-") renders nothing meaningful.
    if (line.trim() === "" || LIST_MARKER_ONLY.test(line)) continue;
    out.push(normaliseLine(line));
  }
  return out.join("\n");
}

/** Replaces only the paragraphs that carry a violation; keeps the clean ones. */
export function replaceOffendingParagraphs(text: string, violations: ReplyViolation[]): string {
  if (violations.length === 0) return text;
  const paragraphs = text.split(PARAGRAPH_SPLIT);
  let changed = false;
  const replaced = paragraphs.map((paragraph) => {
    const normalised = normaliseWhitespace(paragraph);
    const matching = violations.filter((v) => {
      const sentence = normaliseWhitespace(v.sentence);
      return sentence.length > 0 && normalised.includes(sentence);
    });
    if (matching.length === 0) return paragraph;
    changed = true;
    const paragraphLevel = matching.filter((v) => v.kind !== UNSOURCED_NUMBER);
    if (paragraphLevel.length > 0) return fallbackFor(paragraphLevel);
    const kept = removeSentences(paragraph, matching.map((v) => v.sentence));
    return kept.length > 0 ? kept : fallbackFor(matching);
  });
  return changed ? replaced.join("\n\n") : fallbackFor(violations);
}

function buildRepairPrompt(text: string, violations: ReplyViolation[]): string {
  const lines = violations.map((v) => {
    const instruction = REPAIR_KIND_INSTRUCTIONS[v.kind] ?? "Fix the stated violation.";
    return `- kind: ${v.kind}; match: ${v.match}; sentence: ${v.sentence}.${v.detail ? ` Detail: ${v.detail}` : ""} ${instruction}`;
  });
  return `Reply:\n${text}\n\nViolations:\n${lines.join("\n")}`;
}

/** The one non-streaming repair call. Bounded by REPAIR_TIMEOUT_MS via an AbortController. */
export async function repairReply(model: LanguageModel, text: string, violations: ReplyViolation[], modelId: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REPAIR_TIMEOUT_MS);
  try {
    const result = await generateText({ model, system: REPAIR_SYSTEM_PROMPT, prompt: buildRepairPrompt(text, violations), maxOutputTokens: MAX_REPAIR_OUTPUT_TOKENS, providerOptions: buildAnthropicOptions(modelId), abortSignal: controller.signal });
    const repaired = result.text.trim();
    if (repaired.length === 0) throw new Error("Repair returned no text.");
    return repaired;
  } finally {
    clearTimeout(timer);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The nearest preceding user message's text; whitespace-joined text parts. Pure. */
export function lastUserText(messages: ReadonlyArray<ModelMessage>): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== "user") continue;
    return typeof message.content === "string" ? message.content : message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n");
  }
  return "";
}

/**
 * The last user turn's text plus the earlier turns' tool results, for one transform
 * call (EBATT-957 Sprint 2, EBATT-3361). Reads the unpruned conversational history kept
 * for the check — not the pruned prompt the provider receives — so a turn the context
 * pruner removed still sources a figure.
 */
export function replyCheckHistory(messages: ReadonlyArray<ModelMessage>): {
  userText: string;
  seedToolResults: ReplyCheckToolResult[];
} {
  return { userText: lastUserText(messages), seedToolResults: collectEarlierToolResults(messages) };
}
