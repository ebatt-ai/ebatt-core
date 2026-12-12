/**
 * DISTSWEDIT (EBATT-633): pure editing of a DistributionTopology for the distribution editors (unmounted until
 * DISTSWUI). Every operation returns a new topology and never mutates its input. One that would break an invariant
 * (a removal guard, a DISTRIBUTION_LIMITS bound, too few buses) returns its input unchanged, the same object, so an
 * editor disables its control when `op(t) === t`. Tags are assigned here and never renumbered. A new device has an
 * empty model, which the schema reports until one is entered. Relative imports only (the topology-schema.ts rule).
 */
import type { ComponentType, PowerComponentInput } from "../components/types";
import {
  CATALOGUE_TYPE_OF_KIND, DISTRIBUTION_LIMITS,
  type DeviceKind, type DistributionDevice, type DistributionTopology,
} from "./topology-schema";

// DISTSWUI (EBATT-631, A1/F-4.1): these live in topology-starter.ts so the eager studio graph does not pull this module.
export { STARTER_TOPOLOGY, topologyIssues, DISTRIBUTION_TAB_TITLE } from "./topology-starter";

type Topology = DistributionTopology;
type ListKey = "strings" | "changeovers" | "feeders";
type LinkKey = "busTie" | "lvd";

/** (judgement J1) Tag prefixes; they match TWO_STRING_TWO_BUS, so the fixture can be rebuilt tag for tag. */
export const TAG_PREFIX = { bus: "B", string: "S", busTie: "T", lvd: "K", changeover: "C", feeder: "F" } as const;

/** Mirrors the deviceOf calls at topology-schema.ts:63-69 (a test pins it against the schema). */
export const SLOT_KINDS = {
  isolator: ["isolator"], protection: ["fuse", "breaker"], busTie: ["bus_tie"], lvd: ["lvd"],
  changeover: ["changeover"], feeder: ["fuse", "breaker", "distribution"],
} as const satisfies Readonly<Record<string, readonly [DeviceKind, ...DeviceKind[]]>>;

export function topologyTags(t: Topology): string[] {
  const links = [t.busTie, t.lvd].flatMap((e) => (e ? [e.id] : []));
  return [...t.buses, ...t.strings].map((e) => e.id).concat(links, t.changeovers.map((c) => c.id), t.feeders.map((f) => f.id));
}

/** `<prefix><n>`, n one more than the highest number any tag of that prefix carries (J2): no tag in use is
 *  reused or renumbered. Tags are unique across all elements, so every element's tags count. */
export function nextTag(t: Topology, prefix: string): string {
  const ns = topologyTags(t).map((id) => {
    const rest = id.startsWith(prefix) ? id.slice(prefix.length) : "";
    return /^\d+$/.test(rest) ? Number(rest) : 0;
  });
  return `${prefix}${Math.max(0, ...ns) + 1}`;
}

/** (judgement J5) A new device: the schema reports its empty model until one is entered. */
export function blankDevice<K extends DeviceKind>(kind: K): { kind: K; model: string } {
  return { kind, model: "" };
}

/** `e` with `patch` applied; a patched key whose value is undefined is removed (omit, never undefined). */
function patched<E extends object>(e: E, patch: Partial<E>): E {
  const out: Record<string, unknown> = { ...e, ...patch };
  for (const k of Object.keys(patch)) if (out[k] === undefined) delete out[k];
  return out as E;
}

export function addBus(t: Topology): Topology {
  if (t.buses.length >= DISTRIBUTION_LIMITS.buses) return t;
  return { ...t, buses: [...t.buses, { id: nextTag(t, TAG_PREFIX.bus) }] };
}

export function addString(t: Topology): Topology {
  if (t.strings.length >= DISTRIBUTION_LIMITS.strings) return t;
  return { ...t, strings: [...t.strings, { id: nextTag(t, TAG_PREFIX.string), bus: t.buses[0].id }] };
}

export function addBusTie(t: Topology): Topology {
  if (t.busTie || t.buses.length < 2) return t;
  const busTie = { id: nextTag(t, TAG_PREFIX.busTie), buses: [t.buses[0].id, t.buses[1].id] as [string, string],
    device: blankDevice("bus_tie") };
  return { ...t, busTie };
}

export function addLvd(t: Topology): Topology {
  if (t.lvd) return t;
  return { ...t, lvd: { id: nextTag(t, TAG_PREFIX.lvd), bus: t.buses[0].id, device: blankDevice("lvd") } };
}

export function addChangeover(t: Topology): Topology {
  if (t.buses.length < 2 || t.changeovers.length >= DISTRIBUTION_LIMITS.changeovers) return t;
  const changeover = { id: nextTag(t, TAG_PREFIX.changeover), sources: [t.buses[0].id, t.buses[1].id] as [string, string],
    device: blankDevice("changeover") };
  return { ...t, changeovers: [...t.changeovers, changeover] };
}

export function addFeeder(t: Topology): Topology {
  if (t.feeders.length >= DISTRIBUTION_LIMITS.feeders) return t;
  return { ...t, feeders: [...t.feeders, { id: nextTag(t, TAG_PREFIX.feeder), from: t.buses[0].id, load: "" }] };
}

/** A patch key whose value is undefined is DELETED (omit, never undefined). */
export function updateIn<L extends ListKey>(
  t: Topology, list: L, id: string, patch: Partial<Omit<Topology[L][number], "id">>): Topology {
  // Casts at the boundary only (items, patch, result): a generic `t[list]` and a computed-key spread lose the element
  // type in TS, but each element keeps its own shape (patch is typed per list by the signature).
  const items = t[list] as { id: string }[];
  return { ...t, [list]: items.map((e) => (e.id === id ? patched(e, patch as Partial<typeof e>) : e)) } as Topology;
}

/** As updateIn, for the bus-tie or the LVD; returns `t` when that link is absent. */
export function updateLink<L extends LinkKey>(
  t: Topology, link: L, patch: Partial<Omit<NonNullable<Topology[L]>, "id">>): Topology {
  const e = t[link];
  if (!e) return t;
  return { ...t, [link]: patched(e, patch as Partial<typeof e>) } as Topology; // same boundary casts as updateIn
}

/** Tags of the elements that name `id` (a bus or a changeover), in schema order: strings, busTie, lvd, changeovers, feeders. */
export function referencesTo(t: Topology, id: string): string[] {
  return [
    ...t.strings.filter((s) => s.bus === id).map((s) => s.id),
    ...(t.busTie?.buses.includes(id) ? [t.busTie.id] : []),
    ...(t.lvd?.bus === id ? [t.lvd.id] : []),
    ...t.changeovers.filter((c) => c.sources.includes(id)).map((c) => c.id),
    ...t.feeders.filter((f) => f.from === id).map((f) => f.id),
  ];
}

export function removeBus(t: Topology, id: string): Topology {
  if (t.buses.length === 1 || referencesTo(t, id).length > 0) return t;
  return { ...t, buses: t.buses.filter((b) => b.id !== id) };
}

/** Returns `t` for the last string (the schema requires at least one). */
export function removeString(t: Topology, id: string): Topology {
  if (t.strings.length === 1) return t;
  return { ...t, strings: t.strings.filter((s) => s.id !== id) };
}

/** Returns `t` while a feeder is fed from the changeover (only feeders can name one). */
export function removeChangeover(t: Topology, id: string): Topology {
  if (referencesTo(t, id).length > 0) return t;
  return { ...t, changeovers: t.changeovers.filter((c) => c.id !== id) };
}

export function removeFeeder(t: Topology, id: string): Topology {
  return { ...t, feeders: t.feeders.filter((f) => f.id !== id) };
}

/** Deletes the key (omit, never undefined). */
export function removeLink(t: Topology, link: LinkKey): Topology {
  const out: Topology = { ...t };
  delete out[link];
  return out;
}

// ---- Sprint 3 ----

/** The non-null CATALOGUE_TYPE_OF_KIND values, deduplicated, in object order: the types a picker can GET. */
export const CATALOGUE_TYPES: readonly ComponentType[] =
  [...new Set(Object.values(CATALOGUE_TYPE_OF_KIND).flatMap((v): ComponentType[] => (v === null ? [] : [v])))];

/** The same-origin GET for one catalogue type (review_status defaults to "all" on the route). */
export function catalogueUrl(type: ComponentType): string { return `/api/v1/components?type=${type}`; }

/** Picker texts: the type's GET returned no rows; the GET failed (J10: fetched again when a picker next opens). */
export const NO_CATALOGUE_ROWS = "No catalogue rows of this type: enter it by hand";
export const CATALOGUE_LOAD_ERROR = "The catalogue could not be loaded: enter it by hand";

/** null unless row.component_type === CATALOGUE_TYPE_OF_KIND[kind] (so always null for a breaker). Schema key order. */
export function deviceFromRow(kind: DeviceKind, row: PowerComponentInput): DistributionDevice | null {
  if (CATALOGUE_TYPE_OF_KIND[kind] !== row.component_type) return null;
  return {
    kind, componentId: row.id, manufacturer: row.manufacturer_name, model: row.model_number,
    ...(row.current_a !== null ? { current_a: row.current_a } : {}),
    ...(row.voltage_dc !== null ? { voltage_dc: row.voltage_dc } : {}),
    ...(row.breaking_capacity_ka !== undefined ? { breaking_capacity_ka: row.breaking_capacity_ka } : {}),
    ...(row.poles !== undefined ? { poles: row.poles } : {}),
    ...(row.trip_characteristic !== undefined ? { trip_characteristic: row.trip_characteristic } : {}),
  };
}

// ---- Sprint 4 ----

/** One label per hand-entry field, in the schema's device key order (deviceOf, minus kind and componentId). */
export const DEVICE_FIELD_LABELS = {
  manufacturer: "Manufacturer", model: "Model", current_a: "Rated current (A)", voltage_dc: "Rated voltage (V DC)",
  breaking_capacity_ka: "Breaking capacity (kA)", poles: "Poles", trip_characteristic: "Trip characteristic or fuse class",
} as const satisfies Record<Exclude<keyof DistributionDevice, "kind" | "componentId">, string>;

/** Shown above the hand-entry fields: the ratings are the user's, never the studio's (§2.2). */
export const HAND_ENTRY_NOTE =
  "Enter each rating from the vendor datasheet. Ratings are stored and shown as entered; the studio calculates none.";

/** (judgement J8) Shown under a rating field whose text is not a plain decimal. */
export const NOT_A_NUMBER = "Enter a number such as 160 or 2.5";

/** (judgement J8) "" or whitespace → undefined (not entered); /^\d+(\.\d+)?$/ → Number; anything else → NaN. */
export function ratingFromText(text: string): number | undefined {
  const s = text.trim();
  if (s === "") return undefined;
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : Number.NaN;
}

// ---- DISTSWUI (EBATT-631) ----

/** Names what is not calculated (plan Revision 7); says "coordinated" or "compliant" nowhere; no digits. */
export const DISTRIBUTION_TAB_NOTE =
  "Record the DC distribution as designed: buses, battery strings, the bus-tie, LVD, changeovers, feeders and their devices. Ratings are stored and shown as entered, as a design aid. No fault current, protection coordination or cable sizing is calculated: verify each rating against the vendor datasheet and the applicable standard.";
/** Shown while the draft has schema issues (the effective topology is the last valid one). */
export const DISTRIBUTION_STALE_NOTE =
  "This topology has issues, shown beside each field. The preview, the bill of materials, drawings and saves use the last valid topology until they are fixed.";
export const START_TOPOLOGY = "Start a topology";
export const SAVE_TOPOLOGY = "Save topology";
export const REMOVE_TOPOLOGY = "Remove topology";
