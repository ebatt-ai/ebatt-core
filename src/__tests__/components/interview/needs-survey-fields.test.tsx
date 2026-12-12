// @vitest-environment jsdom
/**
 * EBATT-723 Sprint 5 (SPEC §4.9; A7; plan §57.1): the registration survey's five controlled
 * fields — the role select and its revealed "Something else", the seven sector checkboxes in offer
 * order, the three textareas with their length limits, the touch-target and 16 px text rules, the
 * stale "other" that must not travel with a different role, and a partial view rendering only what
 * the server sent.
 *
 * The expected label strings are SPEC §4.9's literals, not values derived from the component, and
 * the two length limits are imported from the schema module the component may not read at runtime,
 * so a local constant that drifts fails here.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { useState } from "react";
import {
  NEEDS_SURVEY_OTHER_MAX_CHARS,
  NEEDS_SURVEY_ROLE_CHOICES,
  NEEDS_SURVEY_TEXT_MAX_CHARS,
} from "@/lib/interviews/needs-survey-bodies";
import type { NeedsSurveyQuestionView } from "@/lib/interviews/needs-survey-bodies";
import { EMPTY_NEEDS_SURVEY_DRAFT } from "@/lib/interviews/needs-survey-api";
import type { NeedsSurveyDraft } from "@/lib/interviews/needs-survey-api";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";
import NeedsSurveyFields from "@/components/interview/NeedsSurveyFields";

/** SPEC §9.4's five texts, in NS order, with the answer kind each one has. */
const QUESTIONS: readonly NeedsSurveyQuestionView[] = [
  { id: "NS.01", order: 1, rev: 1, text: "What does your firm do?", answerKind: "role" },
  { id: "NS.02", order: 2, rev: 1, text: "Which sectors do you serve?", answerKind: "sectors" },
  { id: "NS.03", order: 3, rev: 1, text: "What brought you to eBatt today?", answerKind: "text" },
  { id: "NS.04", order: 4, rev: 1, text: "What do you use today for sizing or quoting?", answerKind: "text" },
  { id: "NS.05", order: 5, rev: 1, text: "What would this have to do for you to pay for it?", answerKind: "text" },
];
const ROLE_TEXT = QUESTIONS[0].text;
const SECTORS_TEXT = QUESTIONS[1].text;
const TEXT_TEXTS = [QUESTIONS[2].text, QUESTIONS[3].text, QUESTIONS[4].text];
/** SPEC §4.9's PROVISIONAL role copy, in `NEEDS_SURVEY_ROLE_CHOICES` order. */
const ROLE_LABELS = [
  "OEM / Brand Publisher",
  "Distributor",
  "DC System Integrator",
  "Solar / Hybrid Designer-Installer",
  "BESS OEM",
  "Specifier / Consulting Engineer",
  "Buyer organisation",
  "Something else",
];
/** SPEC §5 S5's owner S-5 sector names, in `INTERVIEW_SECTORS` order. */
const SECTOR_LABELS = [
  "Telecom standby", "Utility and substation", "Data centre and UPS", "Industrial and mining",
  "Solar and hybrid", "Off-grid and rural", "Grid-scale storage",
];
const CHOICES = { roles: NEEDS_SURVEY_ROLE_CHOICES, sectors: INTERVIEW_SECTORS };

/** A controlled harness: the draft lives in state, so every reported change is rendered back. */
function Harness(props: {
  onChange: (draft: NeedsSurveyDraft) => void;
  questions?: readonly NeedsSurveyQuestionView[];
  initial?: NeedsSurveyDraft;
}): ReactElement {
  const [draft, setDraft] = useState<NeedsSurveyDraft>(props.initial ?? EMPTY_NEEDS_SURVEY_DRAFT);
  const shapes = props.questions ?? QUESTIONS;
  return (
    <NeedsSurveyFields questions={shapes} choices={CHOICES} draft={draft}
      onChange={(next) => { setDraft(next); props.onChange(next); }} />
  );
}

function renderFields(
  over: Partial<{ questions: readonly NeedsSurveyQuestionView[]; initial: NeedsSurveyDraft }> = {},
): ReturnType<typeof vi.fn> {
  const onChange = vi.fn<(draft: NeedsSurveyDraft) => void>();
  render(<Harness onChange={onChange} questions={over.questions} initial={over.initial} />);
  return onChange;
}

afterEach(cleanup);

describe("EBATT-723 Sprint 5 — needs survey fields", () => {
  it("renders the five questions once each, in the view's order", () => {
    const onChange = vi.fn<(draft: NeedsSurveyDraft) => void>();
    const { container } = render(<Harness onChange={onChange} />);
    const rendered = container.textContent ?? "";
    let lastIndex = -1;
    for (const question of QUESTIONS) {
      expect(screen.getAllByText(question.text), question.id).toHaveLength(1);
      const index = rendered.indexOf(question.text);
      expect(index, `${question.id} is out of order`).toBeGreaterThan(lastIndex);
      lastIndex = index;
    }
    expect(screen.getByLabelText(ROLE_TEXT).tagName).toBe("SELECT");
    expect(screen.getByRole("group", { name: SECTORS_TEXT })).toBeInTheDocument();
    for (const text of TEXT_TEXTS) expect(screen.getByLabelText(text).tagName).toBe("TEXTAREA");
  });

  it("offers the seven roles plus Something else, and reveals the other field", async () => {
    const user = userEvent.setup();
    const onChange = renderFields();
    const select = screen.getByLabelText(ROLE_TEXT) as HTMLSelectElement;
    const options = Array.from(select.options).map((option) => option.textContent);
    expect(options).toEqual(["Choose one", ...ROLE_LABELS]);

    await user.selectOptions(select, "integrator");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ role: "integrator" }));
    expect(screen.queryByLabelText("Something else")).toBeNull();

    await user.selectOptions(screen.getByLabelText(ROLE_TEXT), "other");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ role: "other" }));
    expect(screen.getByLabelText("Something else").tagName).toBe("INPUT");
  });

  it("reports sector picks in offer order, not click order, and unchecks", async () => {
    const user = userEvent.setup();
    const onChange = renderFields();
    for (const label of SECTOR_LABELS) {
      const box = screen.getByLabelText(label);
      expect(box).not.toBeChecked();
    }

    await user.click(screen.getByLabelText("Grid-scale storage"));
    await user.click(screen.getByLabelText("Telecom standby"));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      sectors: ["telecom_standby", "grid_scale_storage"],
    }));

    await user.click(screen.getByLabelText("Telecom standby"));
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      sectors: ["grid_scale_storage"],
    }));
  });

  it("caps each textarea and each other input at the schema's limits", () => {
    renderFields({ initial: { ...EMPTY_NEEDS_SURVEY_DRAFT, role: "other" } });
    for (const text of TEXT_TEXTS) {
      expect(screen.getByLabelText(text))
        .toHaveAttribute("maxlength", String(NEEDS_SURVEY_TEXT_MAX_CHARS));
    }
    expect(screen.getByLabelText("Something else"))
      .toHaveAttribute("maxlength", String(NEEDS_SURVEY_OTHER_MAX_CHARS));
    expect(screen.getByLabelText("Other"))
      .toHaveAttribute("maxlength", String(NEEDS_SURVEY_OTHER_MAX_CHARS));
  });

  it("gives every control a 44 px target and 16 px text", () => {
    renderFields({ initial: { ...EMPTY_NEEDS_SURVEY_DRAFT, role: "other" } });
    for (const label of SECTOR_LABELS) {
      const box = screen.getByLabelText(label);
      expect(box.closest("label")).toHaveClass("min-h-11");
      expect(box).toHaveClass("h-5", "accent-rim");
    }
    const fields = [
      screen.getByLabelText(ROLE_TEXT),
      screen.getByLabelText("Something else"),
      screen.getByLabelText("Other"),
      ...TEXT_TEXTS.map((text) => screen.getByLabelText(text)),
    ];
    for (const field of fields) {
      expect(field).toHaveClass("min-h-[44px]");
      expect(field).toHaveClass("text-base");
    }
  });

  it("clears a stale roleOther when the role leaves Something else", async () => {
    const user = userEvent.setup();
    const onChange = renderFields({
      initial: { ...EMPTY_NEEDS_SURVEY_DRAFT, role: "other", roleOther: "Marine systems" },
    });
    expect(screen.getByLabelText("Something else")).toHaveValue("Marine systems");
    await user.selectOptions(screen.getByLabelText(ROLE_TEXT), "installer");
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      role: "installer",
      roleOther: "",
    }));
  });

  it("shows no question id, set version or raw vocabulary value", () => {
    const onChange = vi.fn<(draft: NeedsSurveyDraft) => void>();
    const { container } = render(<Harness onChange={onChange} />);
    const text = container.textContent ?? "";
    expect(text).not.toMatch(/NS\.\d/);
    expect(text).not.toMatch(/NS@\d/);
    expect(text).not.toMatch(/bankVersion|setVersion|contentStatus/);
    expect(text).not.toMatch(/oem_publisher|telecom_standby|grid_scale_storage/);
  });

  it("renders only the questions the view carries", () => {
    renderFields({ questions: [QUESTIONS[0]] });
    expect(screen.getByLabelText(ROLE_TEXT).tagName).toBe("SELECT");
    expect(screen.queryByRole("group")).toBeNull();
    expect(document.querySelector("textarea")).toBeNull();
  });
});
