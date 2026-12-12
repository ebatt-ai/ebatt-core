/**
 * DISTSWMODEL (EBATT-627): a Design Studio DC distribution topology. Buses; battery strings, each on one bus
 * with an optional isolator and an optional fuse or breaker; an optional bus-tie between two distinct buses;
 * an optional LVD on one bus; changeovers between two distinct buses; feeders from a bus or a changeover.
 * A device is a catalogue pick (componentId plus the row's make, model and ratings, copied when picked) or
 * hand entry. Ratings are stored as entered and never computed. Persisted as studioSelection.distribution
 * (absent = today's single-path system) and carried in the drawings request body (DP5).
 * Imports zod and ../components only: client-safe, no `@/` alias.
 */
import { z } from "zod";
import { NO_FORMULA_LEAD, RATING_FIELD_SCHEMAS } from "../components/schemas";
import type { ComponentType } from "../components/types";

/** (judgement) Wire-data bounds, not engineering limits. They cap the SLD layout's work on the
 *  side-effect-free prepare route, as equipmentSchema's bounds do (drawings/_shared.ts:103-106). */
export const DISTRIBUTION_LIMITS = { buses: 4, strings: 16, changeovers: 4, feeders: 24 } as const;
/** A. (judgement) Bounds a hand-entered rated current; not a rating claim. */
export const MAX_DEVICE_CURRENT_A = 10_000;
/** V DC: the IEC 60364 low-voltage DC ceiling, the STUDIO_BATTERY_MAX_NOMINAL_V precedent. */
export const MAX_DEVICE_VOLTAGE_DC = 1500;

/** What a device does → the catalogue type a pick of that kind has; null = hand entry only. */
export const CATALOGUE_TYPE_OF_KIND = {
  isolator: "battery_isolator", fuse: "battery_fuse", breaker: null, bus_tie: "bus_tie", lvd: "lvd",
  changeover: "battery_changeover", distribution: "dc_distribution",
} as const satisfies Readonly<Record<string, ComponentType | null>>;
export type DeviceKind = keyof typeof CATALOGUE_TYPE_OF_KIND;

/** Display names: SLD labels, the S-03 schedule and the BOM descriptions. */
export const DEVICE_KIND_LABELS: Readonly<Record<DeviceKind, string>> = {
  isolator: "Battery isolator", fuse: "Fuse", breaker: "Circuit breaker", bus_tie: "Bus tie",
  lvd: "Low-voltage disconnect", changeover: "Changeover switch", distribution: "DC distribution",
};

/** A drawing tag ("B1", "S2", "QF-3"), unique within one topology; starts alphanumeric (DP1). */
const tag = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$/, "a tag is 1–16 letters, digits, '.', '_' or '-'");
/** Free text that reaches the studio BOM CSV (bomToCsv): DP1's leading-character rule. */
const text = (max: number) => z.string()
  .regex(NO_FORMULA_LEAD, "must not start with =, +, -, @, tab or CR: a spreadsheet would read it as a formula")
  .trim().min(1).max(max);

/** One device of `kinds`. Optional ratings carry the catalogue column names (0079 + 0084).
 *  Return type inferred on purpose: DistributionDevice derives from it, and the zod effects type is unreadable. */
function deviceOf<K extends DeviceKind>(kinds: readonly [K, ...K[]]) {
  return z.object({
    kind: z.enum(kinds),
    componentId: z.string().min(1).max(100).optional(), // a catalogue pick (power_components.id); absent = hand entry
    manufacturer: text(120).optional(),
    model: text(120),
    current_a: z.number().finite().positive().max(MAX_DEVICE_CURRENT_A).optional(),
    voltage_dc: z.number().finite().positive().max(MAX_DEVICE_VOLTAGE_DC).optional(),
    breaking_capacity_ka: RATING_FIELD_SCHEMAS.breaking_capacity_ka.optional(),
    poles: RATING_FIELD_SCHEMAS.poles.optional(),
    trip_characteristic: RATING_FIELD_SCHEMAS.trip_characteristic.optional(),
  // `as K`: inside the generic, zod 3's addQuestionMarks cannot prove `kind` required; z.enum makes it so.
  }).strict().refine((d) => d.componentId === undefined || CATALOGUE_TYPE_OF_KIND[d.kind as K] !== null, {
    path: ["componentId"], message: "a breaker has no catalogue type: enter it by hand",
  });
}

const busSchema = z.object({ id: tag }).strict();
const stringSchema = z.object({
  id: tag, bus: tag, isolator: deviceOf(["isolator"]).optional(), protection: deviceOf(["fuse", "breaker"]).optional(),
}).strict();
const busTieSchema = z.object({ id: tag, buses: z.tuple([tag, tag]), device: deviceOf(["bus_tie"]) }).strict();
const lvdSchema = z.object({ id: tag, bus: tag, device: deviceOf(["lvd"]) }).strict();
const changeoverSchema = z.object({ id: tag, sources: z.tuple([tag, tag]), device: deviceOf(["changeover"]) }).strict();
const feederSchema = z.object({
  id: tag, from: tag, load: text(60), device: deviceOf(["fuse", "breaker", "distribution"]).optional(),
}).strict();

/** Key order is the stored order (zod output follows the shape): RA-627a compares bytes. */
export const distributionTopologySchema = z.object({
  buses: z.array(busSchema).min(1).max(DISTRIBUTION_LIMITS.buses),
  strings: z.array(stringSchema).min(1).max(DISTRIBUTION_LIMITS.strings),
  busTie: busTieSchema.optional(),
  lvd: lvdSchema.optional(),
  changeovers: z.array(changeoverSchema).max(DISTRIBUTION_LIMITS.changeovers),
  feeders: z.array(feederSchema).max(DISTRIBUTION_LIMITS.feeders),
}).strict().superRefine((t, ctx) => {
  const fail = (path: (string | number)[], message: string): void =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });
  const buses = new Set(t.buses.map((b) => b.id));
  const seen = new Set<string>();
  const unique = (id: string, path: (string | number)[]): void => {
    if (seen.has(id)) fail(path, `tag ${id} is used twice`);
    seen.add(id);
  };
  const onBus = (id: string, path: (string | number)[]): void => {
    if (!buses.has(id)) fail(path, `no bus ${id}`);
  };
  const pair = (ids: [string, string], path: (string | number)[], what: string): void => {
    ids.forEach((id, k) => onBus(id, [...path, k]));
    if (ids[0] === ids[1]) fail(path, `a ${what} joins two distinct buses`);
  };
  t.buses.forEach((b, i) => unique(b.id, ["buses", i, "id"]));
  t.strings.forEach((s, i) => { unique(s.id, ["strings", i, "id"]); onBus(s.bus, ["strings", i, "bus"]); });
  if (t.busTie) { unique(t.busTie.id, ["busTie", "id"]); pair(t.busTie.buses, ["busTie", "buses"], "bus-tie"); }
  if (t.lvd) { unique(t.lvd.id, ["lvd", "id"]); onBus(t.lvd.bus, ["lvd", "bus"]); }
  t.changeovers.forEach((c, i) => {
    unique(c.id, ["changeovers", i, "id"]);
    pair(c.sources, ["changeovers", i, "sources"], "changeover");
  });
  const sources = new Set([...buses, ...t.changeovers.map((c) => c.id)]);
  t.feeders.forEach((f, i) => {
    unique(f.id, ["feeders", i, "id"]);
    if (!sources.has(f.from)) fail(["feeders", i, "from"], `no bus or changeover ${f.from}`);
  });
});

export type DistributionTopology = z.infer<typeof distributionTopologySchema>;
export type DistributionDevice = z.infer<ReturnType<typeof deviceOf<DeviceKind>>>;
