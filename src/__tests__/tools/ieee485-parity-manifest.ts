/**
 * ieee485-parity-manifest — EBATT-421 Sprints 2-4
 *
 * The control-identity model behind the Cosmic↔Legacy IEEE 485 parity guard:
 * the exclusion ledger, the DOM→inventory derivation, and the coverage check.
 * Imported by `ieee485-parity-manifest.test.ts` (the executed self-test) and by
 * `ieee485-cosmic-legacy-parity.test.tsx` (the live guard). DELIBERATELY NOT
 * NAMED `*.test.*`: vitest's default include would collect it as a zero-case
 * suite and fail the run.
 *
 * THREE STANDING RULES — do not relax any of them without a named ruling:
 *  1. Parity is ONE-DIRECTIONAL, COSMIC ⊇ LEGACY (spec §2.1). A Cosmic-only
 *     identity is never a failure; asserting set *equality* would be wrong.
 *  2. When the guard goes red, port the missing control into Cosmic or add a
 *     reviewed `PARITY_EXCLUSIONS` row naming the ruling that permits it. Never
 *     delete an assertion, empty the ledger, or weaken a comparison to vacuity.
 *  3. Exclusions match by EXACT KEY ONLY — never a prefix, never a regex, since
 *     a widening match silently covers controls nobody reviewed (self-test
 *     case 6).
 *
 * Full rationale, the measured inventories, the exclusion ledger's history, the
 * deliberate spec §4.2 name-resolution deviation and the red demonstration:
 * `docs/architecture-status/EBATT-421-cosmic-legacy-parity.md`.
 */

/** What kind of surface an identity describes. Asserted per category so a
 *  failure message can say which contract broke. */
export type ControlCategory = "input" | "action" | "readout";

/** A control identity, derived from the rendered DOM — never from a line
 *  number, which drifts on every edit to a 1,900-line component. */
export interface ControlIdentity {
  /** Stable key: `${category}:${normalisedAccessibleName}`. */
  key: string;
  category: ControlCategory;
  /** The accessible name as rendered, before normalisation, for messages. */
  label: string;
}

/** The exclusion ledger and its row type live in `ieee485-parity-exclusions.ts`
 *  — split out by Sprint 4 so this file clears the 300-line ceiling without
 *  shortening a reviewed row. Re-exported here so importers are unaffected. */
export {
  PARITY_EXCLUSIONS,
  type ParityExclusion,
} from "./ieee485-parity-exclusions";
import { PARITY_EXCLUSIONS, type ParityExclusion } from "./ieee485-parity-exclusions";

/** How far up the ancestor chain the structural label fallback may walk. Capped
 *  so a label two unrelated levels up cannot be claimed by the wrong control
 *  (plan §9 K5). `NumberInput` needs depth 1. */
const MAX_LABEL_ANCESTOR_DEPTH = 4;

/** The readout idiom both variants render (Legacy:1105-1111, Cosmic:1455-1462),
 *  keyed on the prefix BEFORE the colon so the identity survives a value change:
 *  `Duration: 30 min` and `Duration: 90 min` are the same control. Exactly these
 *  three keys can ever be emitted, which is why the guard floors the measured
 *  readout count rather than trusting the category to be non-empty. */
const READOUT_PREFIXES = ["duration", "current", "energy"] as const;

/** Leading/trailing decorative glyphs written as TEXT, not as an icon. Cosmic's
 *  add-load button is `+ Add Load` (Cosmic:1483); Legacy's is an <svg> <Plus>
 *  then `Add Load` (Legacy:1128-1134), and an SVG contributes no text — same
 *  control, same handler, so without this strip the guard reports a Cosmic gap
 *  that does not exist. Spec §11 R4: fix such a name-derivation artefact IN THE
 *  NORMALISATION, never behind an exclusion. Case 14 pins it; anchored to the
 *  ends, so interior punctuation survives.
 *
 *  GLYPH-ONLY CONSEQUENCE, DELIBERATE (reviewer finding M1): a name that is
 *  ONLY glyphs is consumed entirely, so `normaliseName("×") === ""` and the
 *  control is reported unnamed and skipped. That is SYMMETRIC with an icon-only
 *  <svg> button, which contributes no text and is likewise skipped; keying it as
 *  `action:×` instead would manufacture a coverage failure between two controls
 *  that are at parity — the false-failure class spec §11 R4 forbids. It is not
 *  silent: `countUnnamedControls` counts exactly these, and the guard caps them
 *  at `UNNAMED_LEGACY_CEILING`. Measured 0 on both variants in both states at
 *  Sprint 4. Self-test case 15 pins it. */
const DECORATIVE_AFFIX = /^[+\-−–—×✕✖•·*›»]+\s*|\s*[+\-−–—×✕✖•·*›»]+$/g;

/** Trim, collapse internal whitespace, casefold, drop decorative end glyphs.
 *  Applied before keying so that styling differences between the two design
 *  systems cannot manufacture a false coverage failure. */
export function normaliseName(raw: string): string {
  const collapsed = raw.replace(/\s+/g, " ").trim().toLowerCase();
  return collapsed.replace(DECORATIVE_AFFIX, "").trim();
}

/** An element's text with nested interactive elements removed. Cosmic nests
 *  `<MethodHint/>` — a <button> — INSIDE the <label> (Cosmic:1221-1227), so raw
 *  `textContent` would manufacture a false mismatch against Legacy's plain
 *  label. Case 10 pins this. */
function textWithoutNestedControls(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('button, [role="button"]').forEach((n) => n.remove());
  return clone.textContent ?? "";
}

/** `label[for=id]` within the container, found by attribute comparison rather
 *  than a CSS selector so an id needing escaping cannot throw. */
function labelForId(container: HTMLElement, id: string): Element | null {
  for (const label of Array.from(container.querySelectorAll("label[for]"))) {
    if (label.getAttribute("for") === id) return label;
  }
  return null;
}

/** The structural fallback: the nearest preceding-sibling <label>, searched at
 *  each ancestor level up to `MAX_LABEL_ANCESTOR_DEPTH`, bounded by `container`.
 *  This is the Legacy idiom, and it is what makes the Legacy inventory
 *  non-empty at all. */
function precedingSiblingLabel(
  el: Element,
  container: HTMLElement,
): Element | null {
  let node: Element | null = el;
  for (
    let depth = 0;
    depth < MAX_LABEL_ANCESTOR_DEPTH && node !== null && node !== container;
    depth += 1
  ) {
    for (
      let sib = node.previousElementSibling;
      sib !== null;
      sib = sib.previousElementSibling
    ) {
      if (sib.tagName === "LABEL") return sib;
    }
    node = node.parentElement;
  }
  return null;
}

/** Elements whose accessible name comes from their own CONTENTS (the ARIA
 *  "name from content" rule). A <button> is named by its text; an <input>,
 *  <select> or <textarea> NEVER is. */
function namesFromContent(el: Element): boolean {
  return el.tagName === "BUTTON" || el.getAttribute("role") === "button";
}

/**
 * Resolve a control's accessible name, stopping at the first non-empty result.
 * Name-from-content (<button>): aria-label → aria-labelledby → own text, and
 * NOTHING else. Form control (<input>/<select>/<textarea>): aria-label →
 * aria-labelledby → label[for] → wrapping <label> → structural
 * preceding-sibling <label> → placeholder. The split is load-bearing in BOTH
 * directions (cases 7, 12, 13), and returning "" makes a control unnamed rather
 * than mis-keyed — callers MUST skip those, never key them as `action:`.
 * Why each branch exists, and the spec §4.2 deviation the structural fallback
 * represents: the record doc §6.
 */
export function resolveControlName(
  el: Element,
  container: HTMLElement,
): string {
  const aria = el.getAttribute("aria-label");
  if (aria !== null && normaliseName(aria) !== "") return aria;

  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy !== null) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => el.ownerDocument.getElementById(id))
      .filter((n): n is HTMLElement => n !== null)
      .map((n) => textWithoutNestedControls(n));
    if (normaliseName(parts.join(" ")) !== "") return parts.join(" ");
  }

  // Name from content: a button is named by its text and by nothing else.
  if (namesFromContent(el)) {
    const own = textWithoutNestedControls(el);
    return normaliseName(own) === "" ? "" : own;
  }

  if (el.id !== "") {
    const associated = labelForId(container, el.id);
    if (associated !== null) {
      const text = textWithoutNestedControls(associated);
      if (normaliseName(text) !== "") return text;
    }
  }

  const wrapping = el.closest("label");
  if (wrapping !== null && container.contains(wrapping)) {
    const text = textWithoutNestedControls(wrapping);
    if (normaliseName(text) !== "") return text;
  }

  const structural = precedingSiblingLabel(el, container);
  if (structural !== null) {
    const text = textWithoutNestedControls(structural);
    if (normaliseName(text) !== "") return text;
  }

  const placeholder = el.getAttribute("placeholder");
  if (placeholder !== null && normaliseName(placeholder) !== "")
    return placeholder;

  // Deliberately NO own-text fallback here: see the "name from content" note
  // above. An unnamed form control is reported as unnamed, not mis-keyed.
  return "";
}

/** Controls in `container` that resolve to NO accessible name and were dropped
 *  by `collectControlInventory`. Exposed so a wholesale collapse — a mock
 *  regression stripping every label — is visible rather than silent. */
export function countUnnamedControls(container: HTMLElement): number {
  let unnamed = 0;
  for (const el of Array.from(
    container.querySelectorAll("input, select, textarea, button"),
  )) {
    if (el.getAttribute("type") === "hidden") continue;
    if (normaliseName(resolveControlName(el, container)) === "") unnamed += 1;
  }
  return unnamed;
}

/** Derives the control inventory from a rendered container. Pure over the DOM.
 *  Deduplicated by key: two loads rendering the same "Power (kW)" input are one
 *  identity, because parity is about which control surfaces exist, not how many
 *  times they repeat. */
export function collectControlInventory(
  container: HTMLElement,
): ControlIdentity[] {
  const byKey = new Map<string, ControlIdentity>();

  const add = (category: ControlCategory, label: string): void => {
    const normalised = normaliseName(label);
    if (normalised === "") return;
    const key = `${category}:${normalised}`;
    if (!byKey.has(key)) byKey.set(key, { key, category, label });
  };

  for (const el of Array.from(
    container.querySelectorAll("input, select, textarea"),
  )) {
    if (el.getAttribute("type") === "hidden") continue;
    add("input", resolveControlName(el, container));
  }

  for (const el of Array.from(container.querySelectorAll("button"))) {
    add("action", resolveControlName(el, container));
  }

  for (const el of Array.from(container.querySelectorAll("*"))) {
    const text = normaliseName(textWithoutNestedControls(el));
    for (const prefix of READOUT_PREFIXES) {
      if (text.startsWith(`${prefix}:`)) {
        add("readout", prefix);
        break;
      }
    }
  }

  return Array.from(byKey.values());
}

/** The coverage check: the Legacy identities neither present in `cosmic` nor
 *  excluded. Empty array = parity holds. Pure — the self-test exercises it with
 *  synthetic inventories, which is what makes non-vacuity provable in CI rather
 *  than by a one-off manual demonstration. */
export function findCoverageFailures(
  legacy: readonly ControlIdentity[],
  cosmic: readonly ControlIdentity[],
  exclusions: readonly ParityExclusion[] = PARITY_EXCLUSIONS,
): ControlIdentity[] {
  const covered = new Set(cosmic.map((c) => c.key));
  // Exact-key match only. A prefix or regex exclusion could silently widen to
  // cover a control it was never reviewed for — the failure mode self-test
  // case 6 exists to prevent.
  const excused = new Set(exclusions.map((e) => e.key));
  return legacy.filter((l) => !covered.has(l.key) && !excused.has(l.key));
}
