import { describe, expect, it } from "vitest";
import { COMPONENT_TYPES } from "../../components/types";
import { TWO_STRING_TWO_BUS } from "../fixtures/two-string-two-bus";
import {
  CATALOGUE_TYPE_OF_KIND, distributionTopologySchema, type DistributionDevice, type DistributionTopology,
} from "../topology-schema";

type Path = PropertyKey[];

/** Every device slot of a topology, in schema order. */
function devicesOf(t: DistributionTopology): DistributionDevice[] {
  return [
    ...t.strings.flatMap((s) => [s.isolator, s.protection]),
    t.busTie?.device, t.lvd?.device,
    ...t.changeovers.map((c) => c.device),
    ...t.feeders.map((f) => f.device),
  ].filter((d): d is DistributionDevice => d !== undefined);
}

/** Issues of a failed parse of the fixture after `mutate`; an empty list if it parsed. */
function issuesAfter(mutate: (t: DistributionTopology) => void): { path: Path; code: string }[] {
  const t = structuredClone(TWO_STRING_TWO_BUS);
  mutate(t);
  const result = distributionTopologySchema.safeParse(t);
  return result.success ? [] : result.error.issues;
}

const hasIssueAt = (issues: { path: Path }[], path: Path): boolean =>
  issues.some((i) => JSON.stringify(i.path) === JSON.stringify(path));

describe("distributionTopologySchema", () => {
  it("should parse the two-string fixture and return the same bytes", () => {
    const parsed = distributionTopologySchema.parse(TWO_STRING_TWO_BUS);
    expect(JSON.stringify(parsed)).toBe(JSON.stringify(TWO_STRING_TWO_BUS));
  });

  it("should cover every DeviceKind across the fixture's 10 devices", () => {
    const devices = devicesOf(TWO_STRING_TWO_BUS);
    expect(devices).toHaveLength(10);
    const kinds = [...new Set(devices.map((d) => d.kind))].sort();
    expect(kinds).toEqual(Object.keys(CATALOGUE_TYPE_OF_KIND).sort());
  });

  it("should map device kinds only to real catalogue types", () => {
    const types = Object.values(CATALOGUE_TYPE_OF_KIND).filter((v) => v !== null);
    expect(types.length).toBeGreaterThan(0);
    for (const type of types) expect(COMPONENT_TYPES).toContain(type);
  });

  it.each<[string, (t: DistributionTopology) => void, Path]>([
    ["a string on a missing bus", (t) => { t.strings[0].bus = "B9"; }, ["strings", 0, "bus"]],
    ["a tag used twice across kinds", (t) => { t.feeders[0].id = "B1"; }, ["feeders", 0, "id"]],
    ["a bus-tie joining one bus to itself", (t) => { t.busTie!.buses = ["B1", "B1"]; }, ["busTie", "buses"]],
    ["a changeover with the same source twice", (t) => { t.changeovers[0].sources = ["B1", "B1"]; },
      ["changeovers", 0, "sources"]],
    ["a feeder from nothing", (t) => { t.feeders[0].from = "X9"; }, ["feeders", 0, "from"]],
    ["a breaker with a componentId", (t) => { t.strings[1].protection!.componentId = "x"; },
      ["strings", 1, "protection", "componentId"]],
    ["a formula-leading model", (t) => { t.strings[0].protection!.model = "=HYPERLINK(\"x\")"; },
      ["strings", 0, "protection", "model"]],
    ["9 poles", (t) => { t.strings[0].isolator!.poles = 9; }, ["strings", 0, "isolator", "poles"]],
    ["a formula-leading trip characteristic", (t) => { t.strings[1].protection!.trip_characteristic = "+x"; },
      ["strings", 1, "protection", "trip_characteristic"]],
    ["a null bus-tie (omit, never null)", (t) => { (t as { busTie: unknown }).busTie = null; }, ["busTie"]],
    ["5 buses", (t) => { t.buses.push({ id: "B3" }, { id: "B4" }, { id: "B5" }); }, ["buses"]],
    ["0 strings", (t) => { t.strings = []; }, ["strings"]],
    ["a zero rated current", (t) => { t.busTie!.device.current_a = 0; }, ["busTie", "device", "current_a"]],
  ])("should reject %s", (_label, mutate, path) => {
    const issues = issuesAfter(mutate);
    expect(issues.length).toBeGreaterThan(0);
    expect(hasIssueAt(issues, path)).toBe(true);
  });

  it("should reject an unknown key on a device as unrecognized", () => {
    const issues = issuesAfter((t) => { Object.assign(t.strings[0].isolator!, { colour: "red" }); });
    expect(issues.some((i) => i.code === "unrecognized_keys"
      && JSON.stringify(i.path) === JSON.stringify(["strings", 0, "isolator"]))).toBe(true);
  });

  it.each(["-B1", "=B1"])("should reject the tag %s, which does not start alphanumeric", (id) => {
    const issues = issuesAfter((t) => { t.buses[0].id = id; });
    expect(hasIssueAt(issues, ["buses", 0, "id"])).toBe(true);
  });
});
