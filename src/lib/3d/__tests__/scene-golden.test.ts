import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildSceneGoldens,
  canonicalJson,
  GOLDEN_INPUT_IDS,
  GOLDEN_VOLATILE_TIMESTAMP,
} from "./fixtures/scene-golden-inputs";
import { unitKind } from "../scene-types";
import { applyChargerRole } from "@/app/room-layout-3d/sector-wiring";

const GOLDEN_PATH = fileURLToPath(new URL("./fixtures/scene-goldens.json", import.meta.url));

describe("scene goldens — ADR-024 / EBATT-565", () => {
  const goldens = buildSceneGoldens();
  const actual = canonicalJson(goldens);

  it("reproduces the committed goldens byte-for-byte (UPDATE_SCENE_GOLDENS=1 regenerates)", () => {
    if (process.env.UPDATE_SCENE_GOLDENS === "1") writeFileSync(GOLDEN_PATH, actual);
    expect(existsSync(GOLDEN_PATH)).toBe(true);
    const committed = readFileSync(GOLDEN_PATH, "utf8");
    expect(JSON.parse(actual)).toEqual(JSON.parse(committed)); // readable diff first
    expect(actual).toBe(committed);                            // then the byte gate
  });

  it("covers every unit shape and scene summary", () => {
    expect(Object.keys(goldens)).toEqual([...GOLDEN_INPUT_IDS]);
    expect(goldens["cabinet-charger-envelope"].scene.chargerEnvelope).toBeDefined();
    expect(goldens["cabinet-charger-envelope"].scene.cabinets[0].batteryCount).toBe(0);
    expect(goldens["cabinet-charger-clone"].scene.chargerEnvelope).toBeUndefined();
    expect(goldens["cabinet-charger-clone"].scene.cabinets[0].batteryCount).toBeGreaterThan(0);
    expect(goldens.rack.scene.rackConfig).toBeDefined();
    expect(goldens.rack.drawingModel.rack).not.toBeNull();
    expect(goldens.dc.scene.dcSystem).toBeDefined();
    expect(goldens.dc.scene.cabinets).toHaveLength(2);
    expect(goldens["mechanical-handshake"].scene.cabinets.length).toBeGreaterThan(0);
  });

  it("pins the only volatile field (layout-calculator project timestamps) — plan P1", () => {
    const isoStamps = actual.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g) ?? [];
    expect(isoStamps.length).toBeGreaterThan(0);
    expect(new Set(isoStamps)).toEqual(new Set([GOLDEN_VOLATILE_TIMESTAMP]));
    expect(actual).toContain(`"created": "${GOLDEN_VOLATILE_TIMESTAMP}"`);
  });

  // ── Sprint 2: every producer writes the ADR-024 discriminant ──────────────
  const kinds = (id: keyof typeof goldens): Array<string | undefined> =>
    goldens[id].scene.cabinets.map((u) => u.kind);
  const CHARGER_FIRST = ["chargerCabinet", "cabinet", "cabinet", "cabinet"];

  it("K1: writes the expected kind on every unit of every golden scene", () => {
    expect(kinds("cabinet-charger-envelope")).toEqual(CHARGER_FIRST);
    expect(kinds("cabinet-charger-clone")).toEqual(CHARGER_FIRST);
    expect(kinds("rack")).toEqual(Array(4).fill("openRack"));
    expect(kinds("dc")).toEqual(["dcEnclosure", "dcEnclosure"]);
    const mech = kinds("mechanical-handshake");
    expect(mech.length).toBeGreaterThanOrEqual(1);
    expect(mech.every((k) => k === "cabinet")).toBe(true);
  });

  it("K2: writes role only on dcEnclosure units", () => {
    const roles = goldens.dc.scene.cabinets.map((u) => (u.kind === "dcEnclosure" ? u.role : undefined));
    expect(roles).toEqual(["charger", "battery"]);
    for (const id of GOLDEN_INPUT_IDS.filter((g) => g !== "dc")) {
      for (const u of goldens[id].scene.cabinets) expect("role" in u).toBe(false);
    }
  });

  it("K3: no longer writes the legacy cabinetRole (ADR-024, Sprint 6)", () => {
    for (const u of goldens.dc.scene.cabinets) expect("cabinetRole" in u).toBe(false);
    expect(goldens["cabinet-charger-envelope"].scene.cabinets[0].kind).toBe("chargerCabinet");
    expect(goldens["cabinet-charger-clone"].scene.cabinets[0].kind).toBe("chargerCabinet");
  });

  it("K4: unitKind returns u.kind for every unit of every golden scene", () => {
    for (const id of GOLDEN_INPUT_IDS) {
      for (const u of goldens[id].scene.cabinets) expect(unitKind(u)).toBe(u.kind);
    }
  });

  it.each([
    ["cabinet-charger-clone", 1, "cabinet"],
    ["cabinet-charger-envelope", 0, "chargerCabinet"],
    ["rack", 0, "openRack"],
    ["dc", 0, "dcEnclosure"],
  ] as const)("K5: unitKind(%s[%i]) → %s", (id, i, expected) => {
    expect(unitKind(goldens[id].scene.cabinets[i])).toBe(expected);
  });

  it("K6: applyChargerRole leaves a non-cabinet slot 0 untouched", () => {
    const slot0 = applyChargerRole(goldens.rack.scene, true).cabinets[0];
    expect(slot0.kind).toBe("openRack");
    expect("cabinetRole" in slot0).toBe(false);
  });

  it("K7: no unit in any golden scene has a cabinetRole key", () => {
    for (const id of GOLDEN_INPUT_IDS) {
      for (const u of goldens[id].scene.cabinets) expect(Object.keys(u)).not.toContain("cabinetRole");
    }
    expect(actual).not.toContain('"cabinetRole"');
  });
});
