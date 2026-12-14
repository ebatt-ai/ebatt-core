/** EBATT-924: normalisation helpers for the reply check (SPEC §4.2). Pure; ProjectRecord is type-only. */
import type { ProjectRecord } from "@/lib/ai/project-record";
import type { ReplyCheckQuantity, ReplyCheckRecord } from "./types";
/** Relative tolerance for `sameQuantity`; named so no detector carries a bare number. */
export const QUANTITY_TOLERANCE_RELATIVE = 0.005;
export interface TextQuantity extends ReplyCheckQuantity { index: number; }
const SIMPLE_UNITS: Readonly<Record<string, ReplyCheckQuantity["unit"]>> = { v: "V", volt: "V", volts: "V", a: "A", amp: "A", amps: "A", ampere: "A", amperes: "A", ah: "Ah", w: "W", watt: "W", watts: "W", min: "min", mins: "min", minute: "min", minutes: "min", "°c": "°C", c: "°C", celsius: "°C" };
/** `2 kW` → `2000 W`, `4 h` → `240 min`; null for a unit the check does not source. */
export function canonicalQuantity(value: number, unit: string): ReplyCheckQuantity | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const u = unit.trim().toLowerCase().replace(/\s+/g, "");
  if (u === "kw") return { value: value * 1000, unit: "W" };
  if (["h", "hr", "hrs", "hour", "hours"].includes(u)) return { value: value * 60, unit: "min" };
  const mapped = SIMPLE_UNITS[u];
  return mapped ? { value, unit: mapped } : null;
}
const QUANTITY_RE = /(-?\d[\d,]*(?:\.\d+)?)\s*(kWh|kW|Ah|A|V|W|hours?|hrs?|h|minutes?|mins?|min|°C|C)(?![A-Za-z])/gi;
/** Numbers with V/A/Ah/W/kW/h/min/°C in a string, with their match index. */
export function extractQuantities(text: string): TextQuantity[] {
  const out: TextQuantity[] = [];
  for (const match of text.matchAll(QUANTITY_RE)) {
    const quantity = canonicalQuantity(Number(match[1].replace(/,/g, "")), match[2]);
    if (quantity && match.index != null) out.push({ ...quantity, index: match.index });
  }
  return out;
}
const DIMENSIONLESS = /(factor|ratio|percent|margin|score|count|index|version)$/;
/**
 * Ordered: first match wins. The key is lower-cased with `_`, `-` and spaces removed
 * (`ambient_temperature_min` → `ambienttemperaturemin`). Temperature and Vpc rules run
 * BEFORE every `/c$/`, `/min$/` and `/a$/` fallback, and an hour key returns "h" so
 * canonicalQuantity folds it to minutes; a key returning "min" would never fold.
 */
const KEY_UNITS: ReadonlyArray<readonly [RegExp, string | null]> = [
  // Temperature first: ambientTemperatureMin must never be read as minutes.
  [/ambienttemperature(min|max)?$/, "°C"],
  [/sizingtemperature$/, "°C"],
  [/temperaturecelsius$/, "°C"],
  [/temperature(c|min|max)?$/, "°C"],
  // Per-cell voltage before the generic "c" fallback.
  [/(endofdischarge)?vpc$/, "V"],
  [/endvoltagepercell$/, "V"],
  [/percell$/, "V"],
  [/voltage$/, "V"],
  // Duration and autonomy. An hour key returns "h": canonicalQuantity multiplies it by 60.
  [/durationminutes?$/, "min"],
  [/durationhours?$/, "h"],
  [/durationseconds?$|durationms$/, null],
  [/backupduration$/, "h"],
  [/backuptimeminutes?$|backuptime$/, "min"],
  [/starttime$|endtime$/, "min"],
  [/minutes?$|mins?$/, "min"],
  [/hours?$|hrs?$/, "h"],
  // Energy and power. kWh is deliberately unsupported (canonicalQuantity returns null).
  [/kwh$/, null],
  [/kw$/, "kW"],
  [/watts?$|w$/, "W"],
  // Capacity.
  [/ah$/, "Ah"],
  // Current: continuous load, load amps, generic current, then a final "-a" fallback.
  [/continuousload$/, "A"],
  [/loadamps?$/, "A"],
  [/amperes?$|amps?$/, "A"],
  [/current$/, "A"],
  [/celsius$/, "°C"],
  [/°c$/, "°C"],
  [/v$/, "V"],
  [/a$/, "A"],
  [/c$/, "°C"],
];
function unitFromKey(key: string): string | null {
  const normalised = key.toLowerCase().replace(/[_\-\s]/g, "");
  if (DIMENSIONLESS.test(normalised)) return null;
  for (const [pattern, unit] of KEY_UNITS) if (pattern.test(normalised)) return unit;
  return null;
}
const asRecord = (v: unknown): Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const hasOwn = (record: Record<string, unknown>, key: string): boolean =>
  Object.prototype.hasOwnProperty.call(record, key);
function walk(value: unknown, key: string | null, out: ReplyCheckQuantity[]): void {
  if (Array.isArray(value)) { for (const item of value) walk(item, key, out); return; }
  if (typeof value === "object" && value !== null) {
    const record = value as Record<string, unknown>;
    // EBATT-3361: the override triple carries both figures under named properties;
    // the unit is the VALUE of `key` (`{ key: "autonomyMinutes", project: 480, proposed: 360 }`).
    if (typeof record.key === "string" && hasOwn(record, "project") && (hasOwn(record, "proposed") || hasOwn(record, "used"))) {
      walk(record.project, record.key, out);
      walk(record.proposed, record.key, out);
      walk(record.used, record.key, out);
      for (const [childKey, child] of Object.entries(record)) {
        if (childKey === "project" || childKey === "proposed" || childKey === "used") continue;
        walk(child, childKey, out);
      }
      return;
    }
    for (const [childKey, child] of Object.entries(value)) walk(child, childKey, out);
    return;
  }
  if (typeof value !== "number" || key == null) return;
  const unit = unitFromKey(key);
  const quantity = unit == null ? null : canonicalQuantity(value, unit);
  if (quantity) out.push(quantity);
}
/** Recursively walk a tool output; infer a unit from the key (`requiredCapacityAh`, `loadKw`, …). */
export function quantitiesFromUnknown(value: unknown): ReplyCheckQuantity[] {
  const out: ReplyCheckQuantity[] = [];
  walk(value, null, out);
  return out;
}
/** The project record's values as canonical quantities, plus the saved required capacity. */
export function recordQuantities(record: ProjectRecord): ReplyCheckRecord {
  const quantities: ReplyCheckQuantity[] = [];
  const values = record.values;
  const range = asRecord(values.temperatureRangeC);
  const steps = asRecord(values.loadProfile).steps;
  const snapshot = asRecord(record.selectedBattery?.snapshot);
  const pairs: Array<[unknown, string]> = [
    [values.systemVoltageV, "V"], [values.backupTimeMinutes, "min"], [values.sizingTemperatureC, "°C"], [values.endOfDischargeVpc, "V"], [range.min, "°C"], [range.max, "°C"],
    [record.ieee485?.requiredCellCapacityAh, "Ah"], [snapshot.capacityAh, "Ah"], [snapshot.blockVoltageV, "V"],
  ];
  if (Array.isArray(steps)) for (const step of steps) pairs.push([asRecord(step).durationMinutes, "min"], [asRecord(step).loadKw, "kW"]);
  for (const [value, unit] of pairs) {
    const n = finite(value);
    const quantity = n == null ? null : canonicalQuantity(n, unit);
    if (quantity) quantities.push(quantity);
  }
  const required = finite(record.ieee485?.requiredCellCapacityAh);
  return { quantities, requiredCapacityAh: required != null && required > 0 ? required : null };
}
/** Sentence boundaries at `.`/`!`/`?` followed by whitespace or end, and at newlines. */
export function splitSentences(text: string): Array<{ text: string; start: number; end: number }> {
  const out: Array<{ text: string; start: number; end: number }> = [];
  let start = 0;
  const push = (end: number): void => {
    let s = start; let e = end;
    while (s < e && /\s/.test(text[s])) s += 1;
    while (e > s && /\s/.test(text[e - 1])) e -= 1;
    if (e > s) out.push({ text: text.slice(s, e), start: s, end: e });
    start = end;
  };
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i], prev = text[i - 1] ?? "", next = text[i + 1] ?? "";
    if (ch === "\n") { push(i); start = i + 1; continue; }
    if (ch !== "." && ch !== "!" && ch !== "?") continue;
    if (ch === "." && /\d/.test(prev) && /\d/.test(next)) continue;
    if (next === "" || /\s/.test(next)) push(i + 1);
  }
  push(text.length);
  return out;
}
/** The sentence containing `index`, or the whole text when no boundary matches. */
export function sentenceAt(text: string, index: number): string {
  const found = splitSentences(text).find((s) => s.start <= index && index < s.end);
  return found ? found.text : text;
}
/** Case/whitespace-insensitive model-name match inside one sentence. */
export function containsModelName(sentence: string, modelName: string): boolean {
  const haystack = sentence.replace(/\s+/g, " ").toLowerCase();
  const name = modelName.replace(/\s+/g, " ").toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
  return name ? new RegExp(`(^|[^a-z0-9])${name}(?![a-z0-9])`, "i").test(haystack) : false;
}
/** True when two canonical quantities agree within 0.5% (or 0.001 for small values). */
export function sameQuantity(a: ReplyCheckQuantity, b: ReplyCheckQuantity): boolean {
  if (a.unit !== b.unit) return false;
  const tolerance = Math.max(0.001, Math.abs(a.value) * QUANTITY_TOLERANCE_RELATIVE, Math.abs(b.value) * QUANTITY_TOLERANCE_RELATIVE);
  return Math.abs(a.value - b.value) <= tolerance;
}
