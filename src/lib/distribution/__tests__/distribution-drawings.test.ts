import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requestSchema } from "@/app/api/v1/projects/[id]/drawings/_shared";
import { data as optimal } from "../../3d/fixtures/optimal";
import { composeDrawingSet, hashDrawingInputs } from "../../drawings/sheet-composer";
import type { ComposeDrawingSetInput, ComposedDrawingSet } from "../../drawings/sheet-composer";
import type { DrawingSheet } from "../../drawings/sheet-model";
import { DISTRIBUTION_SLD_VIEW_ID } from "../../drawings/project-distribution-sld";
import { revertDf1Sheets } from "../../drawings/__tests__/fixtures/df1-layout-revert";
import { revertDf2Sheets } from "../../drawings/__tests__/fixtures/df2-label-revert";
import { revertDf4Sheets } from "../../drawings/__tests__/fixtures/df4-tick-reserve-revert";
import { revertDf5Sheets } from "../../drawings/__tests__/fixtures/df5-view-pad-revert";
import { revertDl7Set } from "../../drawings/__tests__/fixtures/dl7-floor3d-revert";
import { revertDl8Set, revertDl8Sheets } from "../../drawings/__tests__/fixtures/dl8-schedule-revert";
import { revertBf2373Set } from "../../drawings/__tests__/fixtures/bf2373-plan-mirror-revert";
import { revertE780Set } from "../../drawings/__tests__/fixtures/e780-hatch-clip-revert";
import { revertE800Set } from "../../drawings/__tests__/fixtures/e800-door-revert";
import { revertE806Set } from "../../drawings/__tests__/fixtures/e806-figure-size-revert";
import { revertE808Set } from "../../drawings/__tests__/fixtures/e808-title-block-revert";
import { TWO_STRING_TWO_BUS } from "../fixtures/two-string-two-bus";
import { distributionBomLines, ratingsAsEntered, RATINGS_AS_ENTERED_NOTE, topologyDevices } from "../topology-bom";

/** RA-627d/f copy this body inline: keep it literal. Parsed per call, so no test shares a mutable input. */
const cabinetBody = (): ReturnType<typeof requestSchema.parse> => requestSchema.parse({
  systemData: optimal,
  room: { roomLengthM: 4, roomWidthM: 3,
    cabinets: [{ rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }], ports: [] },
  electrical: {},
  issueDate: "2026-10-07",
});
const rackBody = (): ReturnType<typeof requestSchema.parse> => requestSchema.parse({
  ...cabinetBody(),
  rack: { frameName: "RK-2T", frameWidthMm: 1200, frameHeightMm: 1000, frameDepthMm: 500, tierCount: 2,
    tierSpacingMm: 400, tierDeckElevationsMm: [100, 500], tierDepthPositions: [1, 1], perTierBatteryCounts: [4, 4],
    unitsAlongLength: 4, batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 }, rackCount: 1,
    seismicRating: null, frameWeightKg: null, floorLoadingKgM2: null, reviewStatus: "unreviewed" },
});
const toInput = (body: ReturnType<typeof requestSchema.parse>): ComposeDrawingSetInput =>
  ({ ...body, projectName: "RA-627", projectCode: null, revisions: [] });

/** The prepare route's sheetsByType shape and key order, with the per-project title-block fields nulled. */
function normalised(set: ComposedDrawingSet): Record<string, DrawingSheet[]> {
  const strip = (sheets: DrawingSheet[]): DrawingSheet[] => sheets.map((s) =>
    ({ ...s, titleBlock: { ...s.titleBlock, projectName: null as unknown as string, projectCode: null, docNumber: null } }));
  return { FLOOR: strip(set.floor), ELEVATION_2D: strip(set.elevation), FLOOR3D: strip(set.floor3d) };
}
const withDistribution = (): ComposeDrawingSetInput => ({ ...toInput(cabinetBody()), distribution: TWO_STRING_TWO_BUS });
const sha256 = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");

// Captured on pre-change sheet-composer.ts @ HEAD 1eed183a, before the EBATT-627 S-03 hunk. Re-pinned by
// EBATT-749 (DOOR label moved into the swing, the only delta; the revert assertion below proves it by
// recovering the PRE_EBATT_749_* values). CABINET_OUTPUT_SHA256 is the value RA-627f (Sprint 5) computes
// from the prepare response for CABINET_BODY: this test is its source, and
// scripts/lib/ebatt-627-distswmodel-fixtures.ts holds the same cabinet value for RA legs 1860, 1930 and 1940.
// Re-pinned by EBATT-751 (DF-1): every view is placed with its dimension margin and overhang, inside the
// single 10 mm frame, above the 190 pt title strip and left of the schedules column on a sheet with rows.
// The extents do not move here (ports: [], so no vent triangle). The revert case below recovers the
// PRE_EBATT_751_* values through revertDf1Sheets.
// Re-pinned by EBATT-752 (DF-4): every view with a vertical dimension is placed 2.475 pt (DIM_TICK_REACH_PT)
// lower so its top 45° tick stays inside the frame. The DF-4 revert case below recovers the PRE_EBATT_752_*
// values through revertDf4Sheets.
// Re-pinned by EBATT-753: drawableRect keeps every view VIEW_PAD_PT (5 mm) inside the frame line and above the
// title strip. The DF-5 revert case below recovers the PRE_EBATT_753_* values through revertDf5Sheets.
// Re-pinned by EBATT-758 (DL-7): without a snapshot no 3D-01 sheet is composed; the revert case below recovers the
// PRE_EBATT_758_* values through revertDl7Set, which every older revert case applies first.
// Re-pinned by EBATT-759 (DL-8): every S-02 BOM row covers the header's five columns (spans on the payload and
// floor-loading rows, the payload row rebuilt per amendment A1) and S-01 carries bomTitle. The DL-8 revert case
// below recovers the PRE_EBATT_759_* values through revertDl8Sheets; every older revert case applies revertDl8Set
// innermost.
// Re-pinned by EBATT-BUGFIX-2373 (GA-plan cabinets, tags, CLEARANCE hatches and y ticks mirrored north-up). The
// plan-mirror revert case below recovers the PRE_EBATT_BUGFIX_2373_* values through revertBf2373Set, which every
// older revert case applies first (innermost). The inputs hashes do not move: the inputs are unchanged.
// Re-pinned by EBATT-780 (CLEARANCE hatches clipped to the room, less every footprint, one per piece). The hatch-clip
// revert case below recovers the PRE_EBATT_780_* values through revertE780Set. The older revert cases rebuild the
// ga-plan from revertBf2373Set's own frozen copy, so they are unedited. The inputs hashes do not move.
const PRE_EBATT_749_CABINET_OUTPUT_SHA256 = "5d870160d9cab896ce86fe23341cc0f20b835705ef25c8f7975ff7711c1cf87d";
const PRE_EBATT_749_RACK_OUTPUT_SHA256 = "b522b0d60203a70af1fb65952752a9823ce6042ee0e963377a360cbbfe248b36";
const PRE_EBATT_751_CABINET_OUTPUT_SHA256 = "2ba2af9170d8c70f9d7d8031c7554d3a62d8a331556446674f6f2cccb76fb81b";
const PRE_EBATT_751_RACK_OUTPUT_SHA256 = "6a10d16e7ac620d3ff8ebee44153938f004e9d1a4a347f0b2ee54721a51afc95";
const PRE_EBATT_752_CABINET_OUTPUT_SHA256 = "ffc837983dcc31eab5ccf8374c80fa1e0ffd1fb4ceaabfa705cb613ef19e74da";
const PRE_EBATT_752_RACK_OUTPUT_SHA256 = "6921f0be05cbfc5cb25533de18d4ea68a28976ee06ffd90cfdbb662cdaa5d613";
const PRE_EBATT_753_CABINET_OUTPUT_SHA256 = "b39ae29e30f01cfd03745b73d0b6ba52f595fb984809d493330a23f06d72e123";
const PRE_EBATT_753_RACK_OUTPUT_SHA256 = "014816925b3d6839a7da08981ab85a0f59ec9405ea17f8ce798dd2a2f40f2648";
const PRE_EBATT_758_CABINET_OUTPUT_SHA256 = "f3b15bbe0bc6b44e7396ddefd218704483a5392e5ddc071e9b7b074040de3c2c";
const PRE_EBATT_758_RACK_OUTPUT_SHA256 = "17f08c1962a5bf2e1fe7c073df606929752cec5fa157f559939212424ebbd046";
const PRE_EBATT_759_CABINET_OUTPUT_SHA256 = "3cefefbb2ecb6f94419240083432b81dacfa875076c810456a8f9a266f7152a4";
const PRE_EBATT_759_RACK_OUTPUT_SHA256 = "3cac051bc6b3bf01711c345e6460eb28cce55c520644edcf5e84485c56a9722c";
const PRE_EBATT_BUGFIX_2373_CABINET_OUTPUT_SHA256 = "0c254d1906acc8f17a74c4b2ff87d02d3a9323067af38762a86714d058a71772";
const PRE_EBATT_BUGFIX_2373_RACK_OUTPUT_SHA256 = "8955213fd02c78b6be57530bc759bca0deefd8e14ca486fef8a485c225bb4478";
const PRE_EBATT_780_CABINET_OUTPUT_SHA256 = "76c98f79a06b585c710ebbd575b97bc3e0ad4e682deffd7c52660fb6d88d3485";
const PRE_EBATT_780_RACK_OUTPUT_SHA256 = "0d83968a1c3c3abb7bfaf3d703c47aef550b4ffaf1860894b8cf03286c6315cf";
// EBATT-800 re-pin: the invented 900 mm corner door and its DOOR label leave every ga-plan. The pre-EBATT-800 case
// below recovers these old forward values through revertE800Set alone; the hatch-clip case applies it innermost.
const PRE_EBATT_800_CABINET_OUTPUT_SHA256 = "95522fbd5440b8ae7378ba7f1ff549d188a04d249555287c9d33ff24dea90e60";
const PRE_EBATT_800_RACK_OUTPUT_SHA256 = "80ccd98a496f158b9be0f41642d387c4128a596ab50aa31ceef1a925f5fd5bfa";
// EBATT-806 re-pin: the 9.87 pt figure and the 14.8699 pt tier move every viewport. The old current literals are
// kept as PRE_EBATT_806_* and recovered by revertE806Set below.
const PRE_EBATT_806_CABINET_OUTPUT_SHA256 = "afd9069281023b5f6831cc0d117e18d5de6c2d1dbef434a975ffa858182d6153";
const PRE_EBATT_806_RACK_OUTPUT_SHA256 = "e5aef7ab9c9611f5508f78c60a93c30dbc633b33f26e0329f7fdfeb8af52095d";
// EBATT-808 Sprint 3: the title block moves to the column's foot and every draft paginates at the measured column, so
// the distribution rack's schedules (456.0 pt) now continue on S-02/S-03. The cabinet composition does not move. The
// pre-EBATT-808 values are kept and recovered by revertE808Set below; RACK_OUTPUT_SHA256 is re-pinned to the measured
// three-sheet composition. EBATT-808 Sprint 4: the full view height gains the distribution rackBody's E-01 side view
// one step (1:10 → 1:5), so RACK_OUTPUT_SHA256 moves again (measured 318838af…); the cabinet composition is unchanged
// (47d75a70…) and revertE808Set still recovers PRE_EBATT_808_*.
const PRE_EBATT_808_CABINET_OUTPUT_SHA256 = "47d75a70c518ac5ab33d46e507439144b1bb6e070958b558aa1525eb006b9583";
const PRE_EBATT_808_RACK_OUTPUT_SHA256 = "8a4f72365f6dc42f2f85932bab7da632c08354cb6861d07480b6223b4b11357c";
const CABINET_OUTPUT_SHA256 = "47d75a70c518ac5ab33d46e507439144b1bb6e070958b558aa1525eb006b9583";
const CABINET_INPUTS_HASH = "6ade9bced18afae9260324cbb967b0ceb01e45ba5e8bf8739487da1e4f815829";
const RACK_OUTPUT_SHA256 = "318838af6e4e79d8f0dcf820b3d7aec378857790aced199dd5bce511aa160d1f";
const RACK_INPUTS_HASH = "5e641d245da9b4cca96325eb7787fb4aab6132e5406573592c24d13295cca97d";

describe("EBATT-627 distribution drawings", () => {
  it("should leave the composer output and inputs hash byte-identical when distribution is absent", async () => {
    expect({
      cabinetOutput: sha256(normalised(composeDrawingSet(toInput(cabinetBody())))),
      cabinetInputs: await hashDrawingInputs(toInput(cabinetBody())),
      rackOutput: sha256(normalised(composeDrawingSet(toInput(rackBody())))),
      rackInputs: await hashDrawingInputs(toInput(rackBody())),
    }).toEqual({
      cabinetOutput: CABINET_OUTPUT_SHA256, cabinetInputs: CABINET_INPUTS_HASH,
      rackOutput: RACK_OUTPUT_SHA256, rackInputs: RACK_INPUTS_HASH,
    });
  });

  it("should recover the pre-EBATT-808 output when only the Sprint-3 title block and pagination are reverted", () => {
    const sha = (body: ReturnType<typeof requestSchema.parse>): string =>
      sha256(normalised(revertE808Set(composeDrawingSet(toInput(body)))));
    expect({ cabinet: sha(cabinetBody()), rack: sha(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_808_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_808_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-806 output when only the figure size and tier are reverted", () => {
    const sha = (body: ReturnType<typeof requestSchema.parse>): string =>
      sha256(normalised(revertE806Set(revertE808Set(composeDrawingSet(toInput(body))))));
    expect({ cabinet: sha(cabinetBody()), rack: sha(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_806_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_806_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-780 output when only the hatch clip is reverted", () => {
    // EBATT-800 (OD-2): revertE800Set innermost restores the invented door the pre-780 pin contains.
    const sha = (body: ReturnType<typeof requestSchema.parse>): string =>
      sha256(normalised(revertE780Set(revertE800Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room), toInput(body).room)));
    expect({ cabinet: sha(cabinetBody()), rack: sha(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_780_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_780_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-800 output when only the invented door is restored", () => {
    const sha = (body: ReturnType<typeof requestSchema.parse>): string =>
      sha256(normalised(revertE800Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)));
    expect({ cabinet: sha(cabinetBody()), rack: sha(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_800_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_800_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-BUGFIX-2373 output when only the plan mirror is reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string =>
      sha256(normalised(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)));
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_BUGFIX_2373_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_BUGFIX_2373_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-759 output when only the DL-8 schedule change is reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string => {
      const n = normalised(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room));
      return sha256({ FLOOR: revertDl8Sheets(n.FLOOR), ELEVATION_2D: revertDl8Sheets(n.ELEVATION_2D), FLOOR3D: revertDl8Sheets(n.FLOOR3D) });
    };
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_759_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_759_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-758 output when only the FLOOR3D drop is reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string =>
      sha256(normalised(revertDl7Set(revertDl8Set(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)), toInput(body))));
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_758_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_758_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-753 output when only the view pad is reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string => {
      const n = normalised(revertDl7Set(revertDl8Set(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)), toInput(body)));
      return sha256({ FLOOR: revertDf5Sheets(n.FLOOR), ELEVATION_2D: revertDf5Sheets(n.ELEVATION_2D), FLOOR3D: revertDf5Sheets(n.FLOOR3D) });
    };
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_753_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_753_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-752 output when the view pad and the DF-4 tick reservation are reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string => {
      const n = normalised(revertDl7Set(revertDl8Set(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)), toInput(body)));
      const df4 = (sheets: DrawingSheet[]): DrawingSheet[] => revertDf4Sheets(revertDf5Sheets(sheets));
      return sha256({ FLOOR: df4(n.FLOOR), ELEVATION_2D: df4(n.ELEVATION_2D), FLOOR3D: df4(n.FLOOR3D) });
    };
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_752_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_752_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-751 output when only the DF-1 extents and placement are reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string => {
      const n = normalised(revertDl7Set(revertDl8Set(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)), toInput(body)));
      return sha256({ FLOOR: revertDf1Sheets(n.FLOOR), ELEVATION_2D: revertDf1Sheets(n.ELEVATION_2D), FLOOR3D: revertDf1Sheets(n.FLOOR3D) });
    };
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_751_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_751_RACK_OUTPUT_SHA256,
    });
  });

  it("should recover the pre-EBATT-749 output when DF-1 and the DF-2 label points and anchors are reverted", () => {
    const reverted = (body: ReturnType<typeof requestSchema.parse>): string => {
      const n = normalised(revertDl7Set(revertDl8Set(revertBf2373Set(revertE806Set(revertE808Set(composeDrawingSet(toInput(body)))), toInput(body).room)), toInput(body)));
      return sha256({
        FLOOR: revertDf2Sheets(revertDf1Sheets(n.FLOOR)),
        ELEVATION_2D: revertDf1Sheets(n.ELEVATION_2D),
        FLOOR3D: revertDf1Sheets(n.FLOOR3D),
      });
    };
    expect({ cabinet: reverted(cabinetBody()), rack: reverted(rackBody()) }).toEqual({
      cabinet: PRE_EBATT_749_CABINET_OUTPUT_SHA256, rack: PRE_EBATT_749_RACK_OUTPUT_SHA256,
    });
  });

  const absent = composeDrawingSet(toInput(cabinetBody()));
  const present = composeDrawingSet(withDistribution());
  const s03 = present.floor[2];
  const s04 = present.floor[3];

  it("should add S-03 as the SLD sheet and S-04 as its continuation, not to scale, one row per device", () => {
    // EBATT-808 Sprint 3: the SLD's 478.4 pt of schedules does not fit the 428.2 pt column, so its notes continue
    // on S-04 (OD-1 / A5: A5's ordinary-fixture guard excludes the SLD, raised in the handoff).
    expect(present.floor.map((s) => s.sheetNo)).toEqual(["S-01", "S-02", "S-03", "S-04"]);
    expect(present.floor.map((s) => s.titleBlock.sheetCount)).toEqual([4, 4, 4, 4]);
    expect(present.floor.map((s) => s.titleBlock.sheetIndex)).toEqual([1, 2, 3, 4]);
    expect(s03.titleBlock.scaleNotation).toBe("NTS");
    expect(s03.views.map((v) => v.id)).toEqual([DISTRIBUTION_SLD_VIEW_ID]);
    expect(s03.views[0].viewport).toBeDefined();
    const rows = s03.bom ?? [];
    expect(rows).toHaveLength(11);
    const refs = rows.slice(1).map((r) => r.cells[0]);
    expect(refs).toEqual(topologyDevices(TWO_STRING_TWO_BUS).map((d) => d.ref));
    expect(refs).toEqual(["S1", "S1", "S2", "S2", "T1", "K1", "C1", "F1", "F2", "F3"]);
    expect(rows.slice(1).map((r) => r.cells[4]))
      .toEqual(["Hand entry", "Catalogue: test-fuse-nh1", ...Array<string>(8).fill("Hand entry")]);
    // The device table stays on S-03; the notes that did not fit continue on S-04.
    expect(s03.notes).toEqual([]);
    expect(s04.title).toBe("DC Distribution — Single-Line Diagram (continued)");
    expect(s04.views).toEqual([]);
    expect(s04.titleBlock.scaleNotation).toBe("NTS");
    expect(s04.notes).toContain(RATINGS_AS_ENTERED_NOTE);
  });

  it("should leave ELEVATION_2D, FLOOR3D and S-01/S-02 unchanged apart from the sheet count", () => {
    expect(present.elevation).toEqual(absent.elevation);
    expect(present.floor3d).toEqual(absent.floor3d);
    const recount = (s: DrawingSheet): DrawingSheet => {
      const copy = structuredClone(s);
      copy.titleBlock.sheetCount = 2;
      return copy;
    };
    expect(present.floor.slice(0, 2).map(recount)).toEqual(absent.floor);
    // S-03 keeps the device table and the SLD view; only the notes moved to S-04 (and the group grew a page).
    expect(s03.views).toHaveLength(1);
  });

  it("should change the inputs hash when a distribution topology is present", async () => {
    expect(await hashDrawingInputs(withDistribution())).not.toBe(await hashDrawingInputs(toInput(cabinetBody())));
  });

  it("should print no coordination or fault claim and only entered kA values on S-03", () => {
    const strings = [
      s03.title,
      ...Object.values(s03.titleBlock).filter((v): v is string => typeof v === "string"),
      ...s03.views[0].labels.map((l) => l.text),
      ...(s03.bom ?? []).flatMap((r) => r.cells),
      ...s03.notes,
      ...s04.notes,
    ];
    expect(strings.filter((t) => /coordinat|complian|fault|short-circuit|prospective/i.test(t))).toEqual([]);
    expect(strings.filter((t) => /\b1:\d/.test(t))).toEqual([]);
    const ka = strings.flatMap((t) => [...t.matchAll(/(\d+(?:\.\d+)?)\s*kA/g)].map((m) => m[1]));
    expect(ka.length).toBeGreaterThan(0);
    for (const v of ka) expect(["50", "25", "10"]).toContain(v);
  });

  it("should give one equipment-component BOM line per device, marked as entered", () => {
    const lines = distributionBomLines(TWO_STRING_TWO_BUS);
    expect(lines).toHaveLength(10);
    for (const l of lines) {
      expect(l.category).toBe("equipment-component");
      expect(l.quantity).toBe(1);
      expect(l.description.endsWith("(as entered; verify)")).toBe(true);
    }
    expect(lines[3].model).toBe("Test MCCB 160 A (test)");
    expect(lines[0].model).toBe("Isolator 250 A (test)");
  });

  it("should format ratings exactly as entered, or say not entered", () => {
    const f2 = topologyDevices(TWO_STRING_TWO_BUS)[8];
    expect(f2.device.kind).toBe("distribution");
    expect(ratingsAsEntered(f2.device)).toBe("not entered");
    expect(ratingsAsEntered(TWO_STRING_TWO_BUS.strings[0].protection!)).toBe("160 A \u00b7 50 kA breaking capacity \u00b7 gG");
  });
});
