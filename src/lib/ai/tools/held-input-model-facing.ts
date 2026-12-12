/**
 * EBATT-553 (#1239): what the model is shown for held keys in a project chat, and the
 * plain-language note written for the user when a model value overrides a held one (D-4).
 * EBATT-559 (#1239 part 3): the confirm flag, the gate's pure functions and its wording.
 * Re-exported from project-held-inputs.ts, which `wrap()`s the tools with these.
 *
 * Deliberately free of `server-only` chains, like project-held-inputs.ts: the §8.A probe and
 * the Sprint 2 card test import it.
 */
import { z } from "zod";
import { stableStringify } from "../per-turn-tool-cache";
import type { ProjectBasis } from "./project-held-inputs";

/** A non-null, non-array object (moved from project-held-inputs.ts). */
export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** EBATT-980: a guard's verdict. `refusal` replaces the tool result; `notes` merge into a successful one. */
export interface GuardVerdict {
  refusal?: unknown;
  notes?: Record<string, unknown>;
}

/** EBATT-980: the guard's success notes ride a plain, non-error result; an error result is never decorated. */
export function mergeGuardNotes(output: unknown, notes: Record<string, unknown> | undefined): unknown {
  if (!notes || !isPlainObject(output) || "error" in output) return output;
  return { ...output, ...notes };
}

/** "VRLA" vs "vrla": reported in projectBasis, but never noted (D-553-4) or asked about (EBATT-559). */
export const caseOnly = (a: unknown, b: unknown): boolean =>
  typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();

/** EBATT-559: equal for a fill when JSON-equal with object keys in any order ({hours, minutes} = {minutes, hours}). */
export const sameHeldValue = (a: unknown, b: unknown): boolean => stableStringify(a) === stableStringify(b);

/** #1239: appended to every held key's model-facing description in a project chat. */
export const HELD_KEY_NOTE =
  "Omit to use the project's saved value; pass it only if the user asks for a different value.";

/** EBATT-559 (#1239 part 3): the wrapper's own input key; never reaches a tool. */
export const CONFIRM_OVERRIDE_KEY = "confirmOverride";

/** EBATT-559: the model-facing description of `confirmOverride`. */
export const CONFIRM_OVERRIDE_NOTE =
  "Only after a needsConfirmation result: the keys the user explicitly agreed, in this conversation, to replace " +
  "for this calculation only. Never set it pre-emptively or on your own judgement. The project's saved value is not changed.";

/** "(default 25)", "(IEEE 485 default 1.25 for lead-acid)": a stated default invites the model to pass it. */
const DEFAULT_MENTION = /\s*\([^)]*\bdefault\b[^)]*\)/gi;

/**
 * #1239: the schema the model is shown in a project chat. Each held key is optional, has no
 * `.default()` (the AI SDK's zod 3 converter emits it as JSON `default`, which the model then
 * passed as a value, and under D-4 a passed value wins) and says to omit it. Other keys are
 * untouched; the ORIGINAL schema still parses the filled input, so its defaults still apply.
 * EBATT-559: a non-empty `confirm` adds `confirmOverride`, a closed enum of those keys.
 */
export function modelFacingSchema(
  schema: z.ZodObject<z.ZodRawShape>,
  keys: readonly string[],
  confirm: readonly string[] = [],
): z.ZodObject<z.ZodRawShape> {
  const held: Record<string, z.ZodTypeAny> = {};
  for (const key of keys) {
    const field = schema.shape[key] as z.ZodTypeAny | undefined;
    if (!field) continue;
    const inner = (field instanceof z.ZodDefault ? field.removeDefault() : field) as z.ZodTypeAny;
    const base = (field.description ?? "").replace(DEFAULT_MENTION, "").trim().replace(/\.$/, "");
    held[key] = inner.optional().describe(base ? `${base}. ${HELD_KEY_NOTE}` : HELD_KEY_NOTE);
  }
  if (confirm.length > 0) {
    held[CONFIRM_OVERRIDE_KEY] = z
      .array(z.enum(confirm as [string, ...string[]]))
      .optional()
      .describe(CONFIRM_OVERRIDE_NOTE);
  }
  return schema.extend(held);
}

/** #1239: the user-facing name (and unit) of every key a fill can report as overridden. */
export const OVERRIDE_LABELS: Readonly<Record<string, readonly [label: string, unit?: string]>> = {
  systemVoltage: ["system voltage", " V"], dcVoltage: ["system voltage", " V"],
  batteryType: ["chemistry"], chemistry: ["chemistry"], chemistryPreference: ["chemistry"],
  autonomyMinutes: ["backup time", " min"], dischargeTimeMinutes: ["backup time", " min"],
  backupTimeMinutes: ["backup time", " min"], backupDuration: ["backup time"],
  temperature: ["sizing temperature", " °C"], temperatureCelsius: ["design temperature", " °C"],
  temperatureMin: ["minimum site temperature", " °C"], temperatureMax: ["maximum site temperature", " °C"],
  designMargin: ["design margin"], agingFactor: ["aging factor"],
  endVoltagePerCell: ["end-of-discharge voltage", " V/cell"],
  applicationType: ["application"], projectType: ["application"],
  hydrogenProductionRate: ["hydrogen production", " m³/h"], ventilationFlow: ["ventilation flow", " m³/h"],
  roomHeight: ["room height", " m"], altitudeMeters: ["site altitude", " m"],
  airChangesPerHour: ["air changes per hour"], room: ["room size"],
};

/** #1239: a held or model value in plain language with its unit ("15 °C", "8 h 0 min"). */
export function shownValue(key: string, v: unknown): string {
  if (key === "room" && isPlainObject(v)) return `${String(v.length)} × ${String(v.width)} × ${String(v.height)} m`;
  if (key === "backupDuration" && isPlainObject(v)) return `${String(v.hours)} h ${String(v.minutes)} min`;
  return typeof v === "object" ? JSON.stringify(v) : `${String(v)}${OVERRIDE_LABELS[key]?.[1] ?? ""}`;
}

/** #1239: the overrides in plain language for the user, or null when none is worth showing (D-553-4). */
export function overrideNote(overridden: ProjectBasis["overridden"]): string | null {
  const lines = overridden
    .filter(({ project, used }) => !caseOnly(project, used))
    .map(({ key, project, used }) =>
      `Used ${OVERRIDE_LABELS[key]?.[0] ?? key} ${shownValue(key, used)} instead of the project's ${shownValue(key, project)}.`);
  return lines.length > 0 ? lines.join(" ") : null;
}

/** EBATT-980 (OD-2): the user-facing sentence for document loads a sizing left out; null when none. */
export function exclusionsNote(
  excluded: ReadonlyArray<{ label: string; startMinute: number; endMinute: number }>,
  dischargeMinutes: number,
): string | null {
  if (excluded.length === 0) return null;
  const list = excluded.map((e) => `"${e.label}" at ${e.startMinute}–${e.endMinute} min`).join("; ");
  const pronoun = excluded.length === 1 ? "it" : "them";
  return `Left out of this sizing: ${list}. The document places ${pronoun} after this ${dischargeMinutes}-minute discharge ends.`;
}

/**
 * EBATT-980: the wrapper's `projectBasis` step, kept here so project-held-inputs.ts stays ≤ 300
 * lines. Joins the override note and any guard exclusion note with one space; neither replaces the other.
 */
export function addProjectBasis(output: Record<string, unknown>, basis: ProjectBasis): Record<string, unknown> {
  const note = "error" in output ? null : overrideNote(basis.overridden);
  const existing = typeof output.projectBasisNote === "string" ? output.projectBasisNote : null;
  const joined = [note, existing].filter((s): s is string => s != null && s !== "").join(" ");
  return { ...output, projectBasis: basis, ...(joined ? { projectBasisNote: joined } : {}) };
}

/** The distinct schema paths still rejected after the fill ("batteryType", "room.height", "(input)"). */
export function missingPaths(error: z.ZodError): string[] {
  return [...new Set(error.issues.map((i) => i.path.join(".") || "(input)"))];
}

/** The model-facing error for keys the original schema still rejects after the fill (moved from project-held-inputs.ts). */
export function missingMessage(error: z.ZodError): string {
  return `Missing or invalid inputs the project does not hold: ${missingPaths(error).join(", ")}. Ask the user for these only.`;
}

/**
 * EBATT-BUGFIX-2475 (#2475): user-facing names for the keys the missing-input refusal can report.
 * Consulted before OVERRIDE_LABELS, whose `batteryType`/`chemistry` label ("chemistry") would read
 * "Chemistry is not set on this project."; the issue's words and RA-2475a fix "battery chemistry".
 */
export const MISSING_INPUT_LABELS: Readonly<Record<string, string>> = {
  batteryType: "battery chemistry", chemistry: "battery chemistry",
  totalLoadWatts: "total load", momentaryLoadWatts: "momentary load",
  documentedLoad: "a load the document states",
  momentaryDurationSeconds: "momentary load duration",
  requiredCapacityAh: "required capacity", minCapacityAh: "minimum capacity",
  maxCapacityAh: "maximum capacity", peakCurrentA: "peak current",
  batteryZone: "battery zone", ventilationPorts: "ventilation ports",
  requirements: "project requirements",
  "room.length": "room length", "room.width": "room width", "room.height": "room height",
  "(input)": "input",
};

/** camelCase, dots and underscores to lower-case spaces as the last resort before a raw key. */
const humaniseKey = (segment: string): string =>
  segment
    .replace(/[._]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();

/** EBATT-BUGFIX-2475: the user's word for a missing path ("batteryType" → "battery chemistry"). */
export function missingInputLabel(path: string): string {
  const last = path.split(".").pop() ?? path;
  return (
    MISSING_INPUT_LABELS[path] ??
    MISSING_INPUT_LABELS[last] ??
    OVERRIDE_LABELS[path]?.[0] ??
    OVERRIDE_LABELS[last]?.[0] ??
    humaniseKey(last)
  );
}

/**
 * EBATT-BUGFIX-2475 (#2475): the project-held-inputs wrapper declined to compute because the project
 * does not hold inputs the schema still requires. A request for information, not a failure. The
 * `error` string is kept byte-identical so the model still receives the ask-for-only-missing-inputs
 * instruction (RA-2475c, RA-542i). `detail` is EBATT-980's user-facing gap text: the card shows it,
 * the model gets `error`.
 */
export interface NeedsInput { needsInput: true; missing: string[]; error: string; detail?: string }

/** The refusal object: the existing model-facing error plus a marker the card routes on. */
export function missingInputRequest(error: z.ZodError): NeedsInput {
  return { needsInput: true, missing: missingPaths(error), error: missingMessage(error) };
}

/** True for a `missingInputRequest` output, including one rebuilt from stored history. */
export function isNeedsInput(v: unknown): v is NeedsInput {
  return isPlainObject(v) && v.needsInput === true && Array.isArray(v.missing);
}

/** EBATT-559: a gated key whose model value differs from the project's and that the user has not confirmed. */
export interface PendingOverride { key: string; project: unknown; proposed: unknown }

/** EBATT-559: what a wrapped tool returns instead of computing. */
export interface NeedsConfirmation { needsConfirmation: true; overrides: PendingOverride[]; message: string }

/** Separates the wrapper's confirm flag from the tool's own input (a non-object input passes through, as today). */
export function splitConfirm(raw: unknown): { input: Record<string, unknown>; confirmed: readonly string[] } {
  if (!isPlainObject(raw)) return { input: raw as Record<string, unknown>, confirmed: [] };
  const { [CONFIRM_OVERRIDE_KEY]: flag, ...input } = raw;
  return { input, confirmed: Array.isArray(flag) ? flag.filter((k): k is string => typeof k === "string") : [] };
}

/** Overrides on `gated` keys, minus the confirmed and the case-only ones. */
export function pendingOverrides(
  overridden: ProjectBasis["overridden"],
  gated: readonly string[],
  confirmed: readonly string[],
): PendingOverride[] {
  return overridden
    .filter(({ key, project, used }) => gated.includes(key) && !confirmed.includes(key) && !caseOnly(project, used))
    .map(({ key, project, used }) => ({ key, project, proposed: used }));
}

const labelOf = (key: string): string => OVERRIDE_LABELS[key]?.[0] ?? key;

/** The card's two replies, sent verbatim as the user's message; also quoted to the model in `message`. */
export function confirmChoices(overrides: readonly PendingOverride[]): { use: string; keep: string } {
  const list = (pick: (o: PendingOverride) => unknown): string =>
    overrides.map((o) => `${labelOf(o.key)} ${shownValue(o.key, pick(o))}`).join(" and ");
  return { use: `Use ${list((o) => o.proposed)} for this calculation`, keep: `Keep the project's ${list((o) => o.project)}` };
}

/** EBATT-559 (#1239 part 3): the output returned instead of computing, worded for the model. */
export function confirmationRequest(overrides: PendingOverride[]): NeedsConfirmation {
  const { use, keep } = confirmChoices(overrides);
  const keys = overrides.map((o) => o.key);
  const diffs = overrides
    .map((o) => `${labelOf(o.key)} ${shownValue(o.key, o.proposed)} differs from the project's ${shownValue(o.key, o.project)}`)
    .join("; ");
  const message =
    `Not calculated: ${diffs}. Ask the user whether to "${use}" or "${keep}". ` +
    `Call again with ${CONFIRM_OVERRIDE_KEY} ${JSON.stringify(keys)} only after the user explicitly agrees in this conversation; ` +
    `to keep the project's values, call again without ${keys.join(", ")}. Never set ${CONFIRM_OVERRIDE_KEY} on your own.`;
  return { needsConfirmation: true, overrides, message };
}

/** True for a `confirmationRequest` output, including one rebuilt from stored history. */
export function isNeedsConfirmation(v: unknown): v is NeedsConfirmation {
  return isPlainObject(v) && v.needsConfirmation === true && Array.isArray(v.overrides);
}
