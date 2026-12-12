import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";
import type { PowerComponentInput } from "../../components/types";
import {
  CATALOGUE_TYPES, DEVICE_FIELD_LABELS, HAND_ENTRY_NOTE, NOT_A_NUMBER, SLOT_KINDS, STARTER_TOPOLOGY, TAG_PREFIX, addBus, addBusTie, addChangeover, addFeeder, addLvd,
  addString, catalogueUrl, deviceFromRow, nextTag, referencesTo, removeBus, removeChangeover, removeFeeder, removeLink,
  ratingFromText, removeString, topologyIssues, updateIn, updateLink,
} from "../topology-edit";
import { CATALOGUE_TYPE_OF_KIND, distributionTopologySchema, type DeviceKind, type DistributionTopology } from "../topology-schema";
import { TWO_STRING_TWO_BUS as FIXTURE } from "../fixtures/two-string-two-bus";

type Topology = DistributionTopology;
type Slot = keyof typeof SLOT_KINDS;
const parse = (t: unknown): ReturnType<typeof distributionTopologySchema.safeParse> => distributionTopologySchema.safeParse(t);
const times = (n: number, op: (t: Topology) => Topology, t: Topology): Topology =>
  Array.from({ length: n }).reduce<Topology>((acc) => op(acc), t);

/** Where each slot's device sits in FIXTURE (it has two buses, so every slot exists). */
const SLOT_PATH: Record<Slot, (string | number)[]> = {
  isolator: ["strings", 0, "isolator"], protection: ["strings", 0, "protection"], busTie: ["busTie", "device"],
  lvd: ["lvd", "device"], changeover: ["changeovers", 0, "device"], feeder: ["feeders", 0, "device"],
};
function withSlot(slot: Slot, device: unknown): unknown {
  type Node = Record<string | number, unknown>;
  const t: Node = structuredClone(FIXTURE);
  const path = SLOT_PATH[slot];
  const parent = path.slice(0, -1).reduce<Node>((node, key) => node[key] as Node, t);
  parent[path[path.length - 1]] = device;
  return t;
}

describe("topology-edit (EBATT-633 S1)", () => {
  it("should parse the starter topology to the same bytes", () => {
    const parsed = parse(STARTER_TOPOLOGY);
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(parsed.data)).toBe(JSON.stringify(STARTER_TOPOLOGY));
  });

  it("should give one more than the highest number of a prefix, counting a non-numeric suffix as 0", () => {
    expect(Object.values(TAG_PREFIX).map((p) => nextTag(FIXTURE, p))).toEqual(["B3", "S3", "T2", "K2", "C2", "F4"]);
    expect(nextTag({ ...STARTER_TOPOLOGY, buses: [{ id: "QF-3" }] }, "Q")).toBe("Q1");
    expect(nextTag({ ...STARTER_TOPOLOGY, buses: [{ id: "S7" }, { id: "B1" }] }, "S")).toBe("S8");
  });

  it("should accept a device kind in a slot exactly when SLOT_KINDS lists it", () => {
    for (const slot of Object.keys(SLOT_KINDS) as Slot[]) {
      for (const kind of Object.keys(CATALOGUE_TYPE_OF_KIND) as DeviceKind[]) {
        const allowed = (SLOT_KINDS[slot] as readonly DeviceKind[]).includes(kind);
        expect(parse(withSlot(slot, { kind, model: "x" })).success, `${slot} ${kind}`).toBe(allowed);
      }
    }
  });

  it("should rebuild TWO_STRING_TWO_BUS from the starter topology without mutating it", () => {
    const before = JSON.stringify(STARTER_TOPOLOGY);
    const { busTie, lvd, changeovers, strings, feeders } = FIXTURE;
    if (!busTie || !lvd) throw new Error("fixture has a bus-tie and an LVD");
    let t = updateIn(addString(addBus(STARTER_TOPOLOGY)), "strings", "S2", { bus: "B2" });
    for (const { id, isolator, protection } of strings) t = updateIn(t, "strings", id, { isolator, protection });
    t = updateLink(addBusTie(t), "busTie", { device: busTie.device });
    t = updateLink(addLvd(t), "lvd", { device: lvd.device });
    t = updateIn(addChangeover(t), "changeovers", "C1", { device: changeovers[0].device });
    t = times(3, addFeeder, t);
    for (const { id, ...rest } of feeders) t = updateIn(t, "feeders", id, rest);
    expect(isDeepStrictEqual(t, FIXTURE)).toBe(true);
    expect(JSON.stringify(distributionTopologySchema.parse(t))).toBe(JSON.stringify(FIXTURE));
    expect(JSON.stringify(STARTER_TOPOLOGY)).toBe(before);
  });

  it("should return the same object at each limit and when a link cannot be added", () => {
    const fourBuses = times(3, addBus, STARTER_TOPOLOGY);
    expect(fourBuses.buses).toHaveLength(4);
    expect(addBus(fourBuses)).toBe(fourBuses);
    const strings16 = times(15, addString, STARTER_TOPOLOGY);
    expect(strings16.strings).toHaveLength(16);
    expect(addString(strings16)).toBe(strings16);
    const feeders24 = times(24, addFeeder, STARTER_TOPOLOGY);
    expect(feeders24.feeders).toHaveLength(24);
    expect(addFeeder(feeders24)).toBe(feeders24);
    const changeovers4 = times(4, addChangeover, addBus(STARTER_TOPOLOGY));
    expect(changeovers4.changeovers).toHaveLength(4);
    expect(addChangeover(changeovers4)).toBe(changeovers4);
    expect(addChangeover(STARTER_TOPOLOGY)).toBe(STARTER_TOPOLOGY);
    expect(addBusTie(STARTER_TOPOLOGY)).toBe(STARTER_TOPOLOGY);
    expect(addBusTie(FIXTURE)).toBe(FIXTURE);
    expect(addLvd(FIXTURE)).toBe(FIXTURE);
  });

  it("should guard removals of referenced elements and never reuse a tag", () => {
    expect(referencesTo(FIXTURE, "B1")).toEqual(["S1", "T1", "K1", "C1", "F1"]);
    expect(referencesTo(FIXTURE, "C1")).toEqual(["F3"]);
    expect(removeBus(FIXTURE, "B1")).toBe(FIXTURE);
    expect(removeChangeover(FIXTURE, "C1")).toBe(FIXTURE);
    expect(removeString(STARTER_TOPOLOGY, "S1")).toBe(STARTER_TOPOLOGY);
    expect(removeBus(addBus(STARTER_TOPOLOGY), "B2").buses).toEqual([{ id: "B1" }]);
    expect(addFeeder(removeFeeder(FIXTURE, "F1")).feeders.map((f) => f.id)).toEqual(["F2", "F3", "F4"]);
  });

  it("should omit a key rather than set it to undefined", () => {
    expect("isolator" in updateIn(FIXTURE, "strings", "S1", { isolator: undefined }).strings[0]).toBe(false);
    expect("busTie" in removeLink(FIXTURE, "busTie")).toBe(false);
  });

  it("should key schema issues by dotted path", () => {
    expect(topologyIssues(FIXTURE)).toEqual({});
    expect(Object.keys(topologyIssues(addBusTie(addBus(STARTER_TOPOLOGY))))).toEqual(["busTie.device.model"]);
    expect(Object.keys(topologyIssues({ ...STARTER_TOPOLOGY, strings: [{ id: "S1", bus: "B9" }] }))).toContain("strings.0.bus");
  });
});

/** Test-only: a partial PowerComponentInput literal with the fields deviceFromRow reads. */
const row = (overrides: Partial<PowerComponentInput>): PowerComponentInput => ({ id: "fuse-160",
  component_type: "battery_fuse", manufacturer_name: "Acme", model_number: "NH00-160", current_a: null, voltage_dc: null,
  ...overrides }) as PowerComponentInput;

describe("topology-edit catalogue helpers (EBATT-633 S3)", () => {
  it("should copy the row and its non-null ratings, omitting null and absent ones", () => {
    const r = row({ current_a: 160, poles: 2 });
    const d = deviceFromRow("fuse", r);
    expect(d).toEqual({ kind: "fuse", componentId: "fuse-160", manufacturer: "Acme", model: "NH00-160", current_a: 160, poles: 2 });
    expect(Object.keys(d ?? {})).toEqual(["kind", "componentId", "manufacturer", "model", "current_a", "poles"]); // no null/absent key
    expect(deviceFromRow("isolator", r)).toBeNull();
    expect(deviceFromRow("breaker", r)).toBeNull();
  });

  it("should emit a picked device in the schema's key order", () => {
    const r = row({ current_a: 160, voltage_dc: 690, breaking_capacity_ka: 100, poles: 2, trip_characteristic: "gG" });
    const d = deviceFromRow("fuse", r);
    const parsed = parse(withSlot("protection", d));
    expect(parsed.success).toBe(true);
    expect(JSON.stringify(d)).toBe(JSON.stringify(parsed.data?.strings[0].protection));
  });

  it("should list the six catalogue types and build the per-type URL", () => {
    expect(CATALOGUE_TYPES).toEqual(["battery_isolator", "battery_fuse", "bus_tie", "lvd", "battery_changeover", "dc_distribution"]);
    expect(catalogueUrl("lvd")).toBe("/api/v1/components?type=lvd");
  });
});

/** Redeclared from scripts/verify-ebatt-627-distswmodel.ts:51 (a script, not an export). */
const CLAIM_WORDS = /coordinat|complian|fault|short-circuit|prospective/i;
const KA_FIGURE = /\d\s*kA\b/;

describe("topology-edit device field helpers (EBATT-633 S4)", () => {
  it("should read a plain decimal, treat blank as not entered and anything else as NaN (J8)", () => {
    expect([ratingFromText(""), ratingFromText(" "), ratingFromText("2.5"), ratingFromText(" 160 ")]).toEqual([undefined, undefined, 2.5, 160]);
    for (const text of ["-5", "1e3", "12a"]) expect(Number.isNaN(ratingFromText(text)), text).toBe(true);
  });

  it("should label the device fields in the schema's key order, with no claim text", () => {
    const d = { trip_characteristic: "gG", poles: 2, breaking_capacity_ka: 10, voltage_dc: 48, current_a: 160,
      model: "NH00", manufacturer: "Acme", componentId: "x", kind: "fuse" };
    const parsed = parse(withSlot("protection", d));
    expect(parsed.success).toBe(true);
    const keys = Object.keys(parsed.data?.strings[0].protection ?? {}).filter((k) => k !== "kind" && k !== "componentId");
    expect(keys).toEqual(Object.keys(DEVICE_FIELD_LABELS));
    const texts = [...Object.values(DEVICE_FIELD_LABELS), HAND_ENTRY_NOTE, NOT_A_NUMBER];
    expect(texts.filter((text) => CLAIM_WORDS.test(text) || KA_FIGURE.test(text))).toEqual([]);
  });
});
