/** DISTSWMODEL (EBATT-627) §8.A topology: 2 strings on 2 buses with a bus-tie, plus an LVD, a changeover and
 *  three feeders, so every DeviceKind appears; 10 devices. Invented test data: not a design, not catalogue rows
 *  (the pick's componentId need not exist). Keys are in schema order, so a parse returns the same bytes. */
import type { DistributionTopology } from "../topology-schema";

export const TWO_STRING_TWO_BUS: DistributionTopology = {
  buses: [{ id: "B1" }, { id: "B2" }],
  strings: [
    { id: "S1", bus: "B1",
      isolator: { kind: "isolator", model: "Isolator 250 A (test)", current_a: 250, voltage_dc: 60, poles: 2 },
      protection: { kind: "fuse", componentId: "test-fuse-nh1", model: "NH1 gG 160 A (test)", current_a: 160,
        breaking_capacity_ka: 50, trip_characteristic: "gG" } },
    { id: "S2", bus: "B2",
      isolator: { kind: "isolator", model: "Isolator 250 A (test)", current_a: 250, voltage_dc: 60, poles: 2 },
      protection: { kind: "breaker", manufacturer: "Test", model: "MCCB 160 A (test)", current_a: 160,
        breaking_capacity_ka: 25, poles: 2, trip_characteristic: "C" } },
  ],
  busTie: { id: "T1", buses: ["B1", "B2"], device: { kind: "bus_tie", model: "Tie switch 400 A (test)", current_a: 400 } },
  lvd: { id: "K1", bus: "B1", device: { kind: "lvd", model: "LVD contactor 400 A (test)", current_a: 400 } },
  changeovers: [{ id: "C1", sources: ["B1", "B2"], device: { kind: "changeover", model: "Changeover 125 A (test)", current_a: 125 } }],
  feeders: [
    { id: "F1", from: "B1", load: "Telecom load A", device: { kind: "fuse", model: "Fuse 63 A (test)", current_a: 63 } },
    { id: "F2", from: "B2", load: "Telecom load B", device: { kind: "distribution", model: "DC panel (test)" } },
    { id: "F3", from: "C1", load: "Critical load",
      device: { kind: "breaker", model: "MCB 32 A (test)", current_a: 32, breaking_capacity_ka: 10, trip_characteristic: "C" } },
  ],
};
