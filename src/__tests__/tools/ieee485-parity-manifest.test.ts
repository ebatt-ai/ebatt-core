// @vitest-environment jsdom
/**
 * EBATT-421 Sprint 2 — the parity model's NON-VACUITY SELF-TEST.
 *
 * `vitest.config.ts` sets `environment: "node"` globally, so the jsdom pragma
 * above MUST stay on line 1 — this file builds real DOM fragments.
 *
 * Everything here is SYNTHETIC: hand-built inventories and hand-built DOM. No
 * component is rendered (that is Sprint 3). The point of this file is to prove,
 * on every CI run, that `findCoverageFailures` actually FAILS when a control
 * goes missing — case 2 is that proof. A reviewer who cannot find it should
 * reject the sprint.
 */
import { afterEach, describe, expect, it } from "vitest";
import {
  PARITY_EXCLUSIONS,
  collectControlInventory,
  countUnnamedControls,
  findCoverageFailures,
  normaliseName,
  type ControlCategory,
  type ControlIdentity,
} from "./ieee485-parity-manifest";

function identity(category: ControlCategory, label: string): ControlIdentity {
  return { key: `${category}:${normaliseName(label)}`, category, label };
}

const containers: HTMLElement[] = [];

/** A detached-but-documented container, so `aria-labelledby` can resolve ids. */
function fragment(html: string): HTMLElement {
  const container = document.createElement("div");
  container.innerHTML = html;
  document.body.appendChild(container);
  containers.push(container);
  return container;
}

afterEach(() => {
  while (containers.length > 0) containers.pop()?.remove();
});

describe("findCoverageFailures", () => {
  it("returns [] when the two inventories are identical", () => {
    const inventory = [
      identity("input", "Operating Temperature"),
      identity("action", "Calculate Battery Capacity"),
    ];
    expect(findCoverageFailures(inventory, inventory, [])).toEqual([]);
  });

  it("returns a Legacy identity that Cosmic lacks, naming it via label", () => {
    // Case 2 — THE NON-VACUITY PROOF. If this ever passes with an empty array,
    // the guard asserts nothing and must not be trusted.
    const legacy = [
      identity("input", "Operating Temperature"),
      identity("input", "Design Margin"),
    ];
    const cosmic = [identity("input", "Design Margin")];

    const failures = findCoverageFailures(legacy, cosmic, []);

    expect(failures).toHaveLength(1);
    expect(failures[0].key).toBe("input:operating temperature");
    // The ORIGINAL casing survives, so the failure message names the control a
    // human recognises rather than the normalised key.
    expect(failures[0].label).toBe("Operating Temperature");
  });

  it("does not return an absent identity that is excluded by exact key", () => {
    const legacy = [identity("action", "IEEE 485 Methodology")];
    const excluded = [
      {
        key: "action:ieee 485 methodology",
        reason: "Replaced by MethodPopover bodies.",
        citation: "EBATT-412",
      },
    ];
    expect(findCoverageFailures(legacy, [], excluded)).toEqual([]);
  });

  it("never treats a Cosmic-only identity as a failure (parity is one-directional)", () => {
    const legacy = [identity("input", "Design Margin")];
    const cosmic = [
      identity("input", "Design Margin"),
      identity("action", "Send to Design Studio"),
      identity("action", "Add Charger"),
    ];
    expect(findCoverageFailures(legacy, cosmic, [])).toEqual([]);
  });

  it("does not let an exclusion key that is a mere PREFIX excuse an identity", () => {
    // Case 6 — pins exact-match against a future "helpful" loosening to
    // startsWith/regex, which would silently cover unreviewed controls.
    const legacy = [identity("input", "Operating Temperature")];
    const prefixOnly = [
      {
        key: "input:operating",
        reason: "Deliberately too broad — must NOT excuse the full key.",
        citation: "self-test case 6",
      },
    ];

    const failures = findCoverageFailures(legacy, [], prefixOnly);

    expect(failures).toHaveLength(1);
    expect(failures[0].key).toBe("input:operating temperature");
  });
});

describe("PARITY_EXCLUSIONS ledger hygiene", () => {
  it("gives every entry a non-empty reason and citation, and no duplicate keys", () => {
    expect(PARITY_EXCLUSIONS.length).toBeGreaterThan(0);
    for (const exclusion of PARITY_EXCLUSIONS) {
      expect(exclusion.key.trim()).not.toBe("");
      expect(exclusion.reason.trim()).not.toBe("");
      expect(exclusion.citation.trim()).not.toBe("");
    }
    const keys = PARITY_EXCLUSIONS.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("collectControlInventory", () => {
  it("emits one identity per input and button, normalising whitespace and case", () => {
    const container = fragment(`
      <label for="temp">  Operating   TEMPERATURE  </label>
      <input id="temp" type="number" />
      <button>  Calculate   Battery Capacity </button>
    `);

    const inventory = collectControlInventory(container);

    expect(inventory.map((i) => i.key).sort()).toEqual([
      "action:calculate battery capacity",
      "input:operating temperature",
    ]);
  });

  it("skips a control with no resolvable name and counts it as unnamed", () => {
    // Case 8 — Legacy's remove-load button (:926-932) is a bare <Trash2> SVG
    // with no text, no aria-label and no title. Keying it as `action:` would
    // let any unnamed Cosmic icon button cover it trivially.
    const container = fragment(`
      <button><svg aria-hidden="true"></svg></button>
      <button>Add Load</button>
    `);

    const inventory = collectControlInventory(container);

    expect(inventory.map((i) => i.key)).toEqual(["action:add load"]);
    expect(inventory.some((i) => i.key === "action:")).toBe(false);
    expect(countUnnamedControls(container)).toBe(1);
  });

  it("resolves a name from a preceding-sibling label with no htmlFor and no id", () => {
    // Case 9 — NEVER CUT. This is the Legacy idiom (SelectInput Legacy:159-166,
    // NumberInput Legacy:188-201). Without this fallback the derived Legacy inventory
    // collapses to ~1 entry and the entire Sprint 3 guard is vacuous.
    const container = fragment(`
      <div><label>Type</label><select><option>AC</option></select></div>
      <div><label>Power (kW)</label><div><input type="number" /></div></div>
    `);

    const inventory = collectControlInventory(container);

    expect(inventory.map((i) => i.key).sort()).toEqual([
      "input:power (kw)",
      "input:type",
    ]);
  });

  it("strips a nested interactive element before reading a label's text", () => {
    // Case 10 — NEVER CUT. Cosmic nests <MethodHint/>, which renders a
    // <button>, inside the <label> (Cosmic:1221-1227). Raw textContent would
    // manufacture a false mismatch against Legacy's plain label.
    const container = fragment(`
      <label for="t">Operating Temperature<button>How Kt is calculated</button></label>
      <input id="t" type="number" />
    `);

    const inventory = collectControlInventory(container);

    expect(inventory.some((i) => i.key === "input:operating temperature")).toBe(
      true,
    );
    expect(
      inventory.some((i) => i.key.startsWith("input:operating temperature how")),
    ).toBe(false);
  });

  it("keys a readout on its prefix, independent of the interpolated value", () => {
    // Case 11 — the identity must survive a numeric change, or the guard would
    // redden on every recalculation.
    const first = collectControlInventory(
      fragment("<span>Duration: 30 min</span>"),
    );
    const second = collectControlInventory(
      fragment("<span>Duration: 90 min</span>"),
    );

    expect(first.map((i) => i.key)).toEqual(["readout:duration"]);
    expect(second.map((i) => i.key)).toEqual(["readout:duration"]);
    expect(findCoverageFailures(first, second, [])).toEqual([]);
  });

  it("does not let an unnamed button borrow a sibling control's label", () => {
    // Case 12 — pins the BUTTON half of the name-from-content split
    // (`resolveControlName`, the `namesFromContent` early return). Case 7 pins
    // only the ORDERING half: a NAMED button preferring its own text. The rule
    // is defensive ARIA correctness, not a repair of a live Legacy shape — no
    // Legacy button reaches a <label> through the backwards-only structural
    // walk (<Trash2> :926-932 is in the header row :921; the labelled grid :935
    // is a FOLLOWING sibling). Nearest over-reach shape: the battery-type tiles
    // (:724-729), immune only because those buttons carry own text.
    const container = fragment(`
      <div>
        <label>Power (kW)</label>
        <input type="number" />
        <button><svg aria-hidden="true"></svg></button>
      </div>
    `);

    const inventory = collectControlInventory(container);

    expect(inventory.map((i) => i.key)).toEqual(["input:power (kw)"]);
    expect(inventory.some((i) => i.key === "action:power (kw)")).toBe(false);
    expect(countUnnamedControls(container)).toBe(1);
  });

  it("reports an unlabelled select as unnamed instead of keying it on its options", () => {
    // Case 13 — pins the FORM-CONTROL half of the same split: no own-text
    // fallback. A <select>'s textContent is its <option> list, so an own-text
    // fallback would invent an identity out of the option values instead of
    // reporting the control as the unnamed one it is. No label, no id, no
    // aria-label, no placeholder — every other branch must miss.
    const container = fragment(
      `<select><option>AC Load</option><option>DC Load</option></select>`,
    );

    const inventory = collectControlInventory(container);

    expect(inventory).toEqual([]);
    expect(countUnnamedControls(container)).toBe(1);
  });

  it("keys a text-glyph-prefixed button the same as its icon-prefixed twin", () => {
    // Case 14 — added by Sprint 3 from a MEASURED false failure, per spec §11 R4
    // ("fix the normalisation, never hide it behind an exclusion"). Cosmic writes
    // its add-load affordance as the text `+ Add Load` (Cosmic:1483); Legacy uses
    // an <svg> <Plus> plus `Add Load` (Legacy:1128-1134), and an SVG contributes
    // no text. Same control, same handler — so they must key alike, or the guard
    // reports a Cosmic gap that does not exist AND an exclusion papering over it
    // would blind the guard to a real deletion of that button.
    const container = fragment(`
      <button>+ Add Load</button>
      <button><svg aria-hidden="true"></svg>Add Load</button>
      <button>Inverter Eff. •</button>
    `);

    const inventory = collectControlInventory(container);

    // Two buttons, ONE identity — plus a trailing glyph stripped as well.
    expect(inventory.map((i) => i.key).sort()).toEqual([
      "action:add load",
      "action:inverter eff.",
    ]);
    // Interior punctuation is untouched: the strip is anchored to the ends only.
    expect(normaliseName("Lithium-Ion")).toBe("lithium-ion");
  });

  it("treats a glyph-ONLY name as unnamed, symmetrically with an icon-only button", () => {
    // Case 15 — added by Sprint 4 to PIN the disposition of reviewer finding M1
    // rather than change it. `DECORATIVE_AFFIX` consumes a glyph-ONLY name, so
    // `normaliseName("×") === ""` and the control is skipped. DELIBERATE: the
    // suggested remedy (fall back to the unstripped name) would key Legacy's
    // text-glyph close button as `action:×` while Cosmic's icon-only <svg>
    // equivalent stays unnamed — manufacturing a coverage failure between two
    // controls AT PARITY, the class spec §11 R4 forbids. Glyph-only and
    // icon-only are the same case. Not silent either: countUnnamedControls
    // counts these and the guard caps them at UNNAMED_LEGACY_CEILING (measured
    // 0, both variants, both states). Full argument: the record doc §6.
    expect(normaliseName("×")).toBe("");
    expect(normaliseName("+")).toBe("");

    const container = fragment(`
      <button>×</button>
      <button><svg aria-hidden="true"></svg></button>
      <button>× Close</button>
    `);

    const inventory = collectControlInventory(container);

    // The glyph-only button and the icon-only button are treated identically —
    // both unnamed, both skipped. A name that merely CARRIES a glyph survives.
    expect(inventory.map((i) => i.key)).toEqual(["action:close"]);
    expect(countUnnamedControls(container)).toBe(2);
  });
});
