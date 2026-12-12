// @vitest-environment jsdom
/**
 * EBATT-730 Sprint 4 — the record-sheet fields (plan §S4.6 6b). The component is controlled and
 * sends no request, so `operator-api` is imported unmodified and every edit is observed only through
 * the `onChange` spy. Fixtures are full `ReviewFormInput` objects with fixed values.
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it, vi } from "vitest";

import RecordSheetFields, { MODEL_CHANGE_QUESTION } from "@/components/admin-interviews/RecordSheetFields";
import type { ReviewFormInput } from "@/lib/interviews/operator-api";
import { INTERVIEW_PAYMENT_FORMS } from "@/lib/interviews/vocab";

const INPUT: ReviewFormInput = {
  callDate: "2026-11-10",
  callMedium: "phone",
  callNotes: "Spoke for 20 minutes",
  closingPaymentForm: "per_lead",
  closingNoNumber: "EUR 40",
  surprised: "Quotes",
  modelChangeOccurred: "yes",
  modelChangeNote: "Price",
};

const PAYMENT_LABEL = "Closing payment form";
const NO_NUMBER_LABEL = "The number that makes it a no";
const SURPRISED_LABEL = "What surprised";
const NOTE_LABEL = "Note on the condition";

function renderFields(input: ReviewFormInput = INPUT, disabled = false) {
  const onChange = vi.fn();
  const view = render(<RecordSheetFields input={input} disabled={disabled} onChange={onChange} />);
  return { ...view, onChange };
}

function paymentSelect(): HTMLElement {
  return screen.getByLabelText(PAYMENT_LABEL);
}

function modelSelect(): HTMLElement {
  return screen.getByLabelText(MODEL_CHANGE_QUESTION);
}

afterEach(cleanup);

describe("EBATT-730 Sprint 4 — the record-sheet controls", () => {
  it("case 1: renders the group and the five controls showing the given values", () => {
    renderFields();
    expect(screen.getByRole("group", { name: "Record sheet" })).toBeInTheDocument();
    expect(paymentSelect()).toHaveValue("per_lead");
    expect(screen.getByLabelText(NO_NUMBER_LABEL)).toHaveValue("EUR 40");
    expect(screen.getByLabelText(SURPRISED_LABEL)).toHaveValue("Quotes");
    expect(modelSelect()).toHaveValue("yes");
    expect(screen.getByLabelText(NOTE_LABEL)).toHaveValue("Price");
  });

  it("case 2: the option lists are 'Not recorded' then the vocabulary, in vocabulary order", () => {
    renderFields();
    const paymentOptions = Array.from(paymentSelect().querySelectorAll("option"));
    expect(paymentOptions.map((option) => option.value))
      .toEqual(["", ...INTERVIEW_PAYMENT_FORMS]);
    expect(paymentOptions.map((option) => option.textContent))
      .toEqual(["Not recorded", "Yearly fee", "Per lead", "Percent of orders", "None", "Other"]);

    const modelOptions = Array.from(modelSelect().querySelectorAll("option"));
    expect(modelOptions.map((option) => option.value)).toEqual(["", "yes", "no"]);
    expect(modelOptions.map((option) => option.textContent)).toEqual(["Not recorded", "Yes", "No"]);
  });

  it("case 3: each edit hands up exactly the one field it changed", () => {
    const { onChange } = renderFields();
    const edits: [HTMLElement, string, Record<string, string>][] = [
      [paymentSelect(), "none", { closingPaymentForm: "none" }],
      [screen.getByLabelText(NO_NUMBER_LABEL), "EUR 50", { closingNoNumber: "EUR 50" }],
      [screen.getByLabelText(SURPRISED_LABEL), "x", { surprised: "x" }],
      [modelSelect(), "no", { modelChangeOccurred: "no" }],
      [screen.getByLabelText(NOTE_LABEL), "y", { modelChangeNote: "y" }],
    ];
    for (const [control, value, partial] of edits) {
      onChange.mockClear();
      fireEvent.change(control, { target: { value } });
      expect(onChange).toHaveBeenCalledTimes(1);
      expect(onChange).toHaveBeenCalledWith(partial);
    }
  });

  it("case 4: the number is capped at the short maximum and both notes at the long one", () => {
    renderFields();
    expect(screen.getByLabelText(NO_NUMBER_LABEL)).toHaveAttribute("maxlength", "200");
    expect(screen.getByLabelText(SURPRISED_LABEL)).toHaveAttribute("maxlength", "4000");
    expect(screen.getByLabelText(NOTE_LABEL)).toHaveAttribute("maxlength", "4000");
  });

  it("case 5: disabled disables all five controls; false enables all five", () => {
    const { rerender, onChange } = renderFields(INPUT, true);
    const controls = [
      paymentSelect(), screen.getByLabelText(NO_NUMBER_LABEL), screen.getByLabelText(SURPRISED_LABEL),
      modelSelect(), screen.getByLabelText(NOTE_LABEL),
    ];
    for (const control of controls) expect(control).toBeDisabled();
    rerender(<RecordSheetFields input={INPUT} disabled={false} onChange={onChange} />);
    for (const control of controls) expect(control).toBeEnabled();
  });

  it("case 6: it holds no state, so a rerender shows the new input", () => {
    const { rerender, onChange } = renderFields();
    expect(paymentSelect()).toHaveValue("per_lead");
    rerender(<RecordSheetFields
      input={{ ...INPUT, closingPaymentForm: "other", surprised: "Changed" }}
      disabled={false}
      onChange={onChange}
    />);
    expect(paymentSelect()).toHaveValue("other");
    expect(screen.getByLabelText(SURPRISED_LABEL)).toHaveValue("Changed");
  });

  it("case 7: the model-change question is the spec's step-3 wording", () => {
    expect(MODEL_CHANGE_QUESTION).toBe("Did the guide's 'changes the model if' condition occur?");
  });
});
