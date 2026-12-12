import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// Donor harness: cabinet-trim.test.tsx. BatteryTerminals' only hook is
// useQualityMode and Batteries is hook-free, so direct calls are safe.
const harness = vi.hoisted(() => ({ mode: "engineering" }));
vi.mock("../canvas/QualityModeContext", () => ({
  useQualityMode: () => harness.mode,
}));

import { Detailed } from "@react-three/drei/core/Detailed";
import { Instance, Instances } from "@react-three/drei/core/Instances";
import {
  DETAIL_SCENE,
  intercellLinks,
  terminalLocalOffsets,
} from "@/lib/3d/detail-scene";
import { MATERIAL_PRESETS } from "@/lib/3d/material-presets";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import processBatterySystemData from "@/lib/3d/process-battery-system";
import Batteries from "../canvas/Batteries";
import Block from "../canvas/Block";
import BatteryTerminals from "../canvas/details/BatteryTerminals";

type Vec3 = [number, number, number];

// Recursive element collector (donor: cabinet-trim.test.tsx).
function collectElements(node: React.ReactNode, type: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    if (child.type === type) out.push(child);
    out.push(...collectElements((child.props as { children?: React.ReactNode }).children, type));
  }
  return out;
}
const childElements = (el: ReactElement): ReactElement[] =>
  Children.toArray((el.props as { children?: React.ReactNode }).children)
    .filter(isValidElement) as ReactElement[];
// Detail meshes live inside the near LOD level (first Detailed child).
const nearLevel = (el: ReactElement): ReactElement => childElements(el)[0];

const batteryM = { width: 0.2, height: 0.4, depth: 0.3 };
// Same physical row (equal y/z): adjacent gaps 0.3 m → 2 links.
const rowCenters = [
  { x: 0, y: 0.2, z: 0.1 },
  { x: 0.3, y: 0.2, z: 0.1 },
  { x: 0.6, y: 0.2, z: 0.1 },
];

describe("BatteryTerminals — instanced posts + intercell links (EBATT-313 Sprint 5)", () => {
  it("case 1: engineering mode returns null; empty centers return null even in presentation", () => {
    harness.mode = "engineering";
    expect(BatteryTerminals({ centers: rowCenters, batteryM, links: [] })).toBeNull();
    harness.mode = "presentation";
    expect(BatteryTerminals({ centers: [], batteryM, links: [] })).toBeNull();
  });

  it("case 2: N centers mount ONE terminals Instances (limit 2N) with 2N posts at terminalLocalOffsets", () => {
    harness.mode = "presentation";
    const el = BatteryTerminals({ centers: rowCenters, batteryM, links: [] }) as ReactElement;
    expect(el.type).toBe(Detailed);
    const instancesEls = collectElements(nearLevel(el), Instances);
    expect(instancesEls).toHaveLength(1); // D3: no empty links Instances
    expect((instancesEls[0].props as { limit: number }).limit).toBe(6);
    const kids = childElements(instancesEls[0]);
    const geom = kids.find((k) => k.type === "cylinderGeometry") as ReactElement;
    expect((geom.props as { args: number[] }).args).toEqual([
      DETAIL_SCENE.TERMINAL_RADIUS_M, DETAIL_SCENE.TERMINAL_RADIUS_M,
      DETAIL_SCENE.TERMINAL_HEIGHT_M, 12]);
    const posts = kids.filter((k) => k.type === Instance);
    expect(posts).toHaveLength(6);
    const offsets = terminalLocalOffsets(batteryM);
    rowCenters.forEach((c, i) => offsets.forEach((o, j) => {
      expect((posts[2 * i + j].props as { position: Vec3 }).position)
        .toEqual([c.x + o.x, c.y + o.y, c.z + o.z]);
    }));
  });

  it("case 3: links Instances matches intercellLinks output with per-segment X scale (D5); no links Instances when empty", () => {
    harness.mode = "presentation";
    const links = intercellLinks(rowCenters, batteryM);
    expect(links).toHaveLength(2);
    const el = BatteryTerminals({ centers: rowCenters, batteryM, links }) as ReactElement;
    const instancesEls = collectElements(nearLevel(el), Instances);
    expect(instancesEls).toHaveLength(2);
    const linksEl = instancesEls[1];
    expect((linksEl.props as { limit: number }).limit).toBe(links.length);
    const kids = childElements(linksEl);
    const geom = kids.find((k) => k.type === "boxGeometry") as ReactElement;
    expect((geom.props as { args: Vec3 }).args).toEqual([
      1, DETAIL_SCENE.LINK_SECTION_M, DETAIL_SCENE.LINK_SECTION_M]);
    const bars = kids.filter((k) => k.type === Instance);
    expect(bars).toHaveLength(links.length);
    links.forEach((s, i) => {
      const props = bars[i].props as { position: Vec3; scale: Vec3 };
      expect(props.position).toEqual([s.x, s.y, s.z]);
      expect(props.scale).toEqual([s.lengthM, 1, 1]);
    });
    // Single battery → no links → exactly one Instances mounts (D3).
    const single = BatteryTerminals({
      centers: [rowCenters[0]], batteryM, links: [],
    }) as ReactElement;
    expect(collectElements(nearLevel(single), Instances)).toHaveLength(1);
  });

  it("case 4: Batteries collects exactly the rendered UN-nudged centers and appends one BatteryTerminals (D1/D7)", () => {
    const data = processBatterySystemData(optimalData);
    // Capped: 3 of the fixture's 4 (2 shelves × 2 width × 1 depth).
    const capped = Batteries({ data, targetBatteryCount: 3 });
    const terminals = capped.filter((e) => e.type === BatteryTerminals);
    expect(terminals).toHaveLength(1);
    const props = terminals[0].props as {
      centers: { x: number; y: number; z: number }[];
      batteryM: unknown;
      links: unknown;
    };
    expect(props.centers).toHaveLength(3);
    expect(props.batteryM).toBe(data.battery); // same reference
    expect(props.links).toEqual(intercellLinks(props.centers, data.battery));
    // Uncapped D1 pin: the processed optimal fixture's TOP shelf trips the
    // above_terminals check (2 error + 2 normal blocks), so error Blocks are
    // nudged +0.0001 while their collected centers stay UN-nudged — which
    // makes the collection point distinguishable. Normal blocks match exactly.
    const uncapped = Batteries({ data });
    const blocks = uncapped.filter((e) => e.type === Block);
    expect(blocks).toHaveLength(4);
    const centers = (uncapped.filter((e) => e.type === BatteryTerminals)[0]
      .props as { centers: { x: number; y: number; z: number }[] }).centers;
    const nudges = blocks.map((b) => {
      const p = b.props as { materialProps: { color: string } };
      return p.materialProps.color === data.rendering.battery_error_color
        ? 0.0001 // Batteries' error-state positionNudge
        : 0;
    });
    expect(nudges.filter((n) => n > 0)).toHaveLength(2); // fixture sanity
    centers.forEach((c, i) => {
      expect((blocks[i].props as { position: Vec3 }).position)
        .toEqual([c.x + nudges[i], c.y + nudges[i], c.z + nudges[i]]);
    });
  });

  it("case 5: Detailed frame pins distances [0, TERMINAL_LOD_DISTANCE_M] and an empty far level", () => {
    harness.mode = "presentation";
    const el = BatteryTerminals({ centers: rowCenters, batteryM, links: [] }) as ReactElement;
    expect((el.props as { distances: number[] }).distances)
      .toEqual([0, DETAIL_SCENE.TERMINAL_LOD_DISTANCE_M]);
    const levels = childElements(el);
    expect(levels).toHaveLength(2);
    expect(levels[1].type).toBe("group");
    expect((levels[1].props as { children?: React.ReactNode }).children).toBeUndefined();
  });

  it("case 6: materials spread rackFrame presets over the frozen colors", () => {
    harness.mode = "presentation";
    const links = intercellLinks(rowCenters, batteryM);
    const el = BatteryTerminals({ centers: rowCenters, batteryM, links }) as ReactElement;
    const [terminalsEl, linksEl] = collectElements(nearLevel(el), Instances);
    const matOf = (parent: ReactElement): unknown =>
      childElements(parent).find((k) => k.type === "meshStandardMaterial")?.props;
    expect(matOf(terminalsEl)).toEqual({
      color: DETAIL_SCENE.TERMINAL_COLOR, ...MATERIAL_PRESETS.rackFrame });
    expect(matOf(linksEl)).toEqual({
      color: DETAIL_SCENE.LINK_COLOR, ...MATERIAL_PRESETS.rackFrame });
  });
});
