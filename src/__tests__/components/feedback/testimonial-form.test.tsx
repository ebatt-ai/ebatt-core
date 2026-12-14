// @vitest-environment jsdom
/**
 * EBATT-970 Sprint 2/3 (SPEC §8.1 cases 7-22): the testimonial form. The real form, card and
 * feature list render; nothing is mocked (the form imports no fetch, provider or next/link).
 *
 * Two query traps: the "You've used this" mark joins the feature checkbox's accessible name, and
 * the feature labels reappear in the preview's "Happy with:" line — so feature labels are found by
 * role+regex or within(), never getByText. The highlight layer also duplicates the words, so the
 * marked claims are read through data-testid="claim-highlights" and its <mark> nodes.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import {
  TestimonialForm,
  type TestimonialDraft,
  type TestimonialFormProps,
} from "@/components/feedback/TestimonialForm";
import { checkClaims } from "@/lib/testimonials/claims";
import type { TestimonialFeatureId } from "@/lib/testimonials/types";

afterEach(cleanup);

const PREFILL = { firstName: "Sarah", lastInitial: "K", company: "Meridian Energy" };
const CONSENT =
  "eBatt.ai may publish these words, unedited, on its home page with the name above. " +
  "I can withdraw them at any time from this panel.";

type SubmitDraft = (draft: TestimonialDraft) => void;

function renderForm({
  usedFeatures = ["ieee485"] as readonly TestimonialFeatureId[],
  prefill = PREFILL,
  onSubmit = vi.fn<SubmitDraft>(),
  submitting,
  disabled,
  serverRefusal,
}: {
  usedFeatures?: readonly TestimonialFeatureId[];
  prefill?: TestimonialFormProps["prefill"];
  onSubmit?: SubmitDraft;
  submitting?: boolean;
  disabled?: boolean;
  serverRefusal?: TestimonialFormProps["serverRefusal"];
} = {}) {
  const view = render(
    <TestimonialForm
      usedFeatures={usedFeatures}
      prefill={prefill}
      onSubmit={onSubmit}
      submitting={submitting}
      disabled={disabled}
      serverRefusal={serverRefusal}
    />,
  );
  return { onSubmit, container: view.container };
}

function wordsBox(): HTMLTextAreaElement {
  return screen.getByLabelText("Your words") as HTMLTextAreaElement;
}

function sendButton(): HTMLElement {
  return screen.getByRole("button", { name: "Send for review" });
}

function consentBox(): HTMLElement {
  return screen.getByRole("checkbox", { name: CONSENT });
}

function marks(): HTMLElement[] {
  return Array.from(screen.getByTestId("claim-highlights").querySelectorAll("mark"));
}

describe("EBATT-970 Sprint 2 — TestimonialForm", () => {
  it("case 7: renders the heading, the words field and its help line", () => {
    renderForm();
    expect(
      screen.getByRole("heading", { name: "Tell other engineers what eBatt.ai did for you" }),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText("What did eBatt.ai do for you?")).toBeInTheDocument();
    expect(
      screen.getByText(
        "We publish them exactly as you write them, or not at all. 20 to 600 characters.",
      ),
    ).toBeInTheDocument();
    const words = wordsBox();
    expect(words.tagName).toBe("TEXTAREA");
    expect(words).toHaveValue("");
  });

  it("case 8: nine feature checkboxes, all unticked, with the used mark only on the used one", () => {
    renderForm();
    const features = screen.getByRole("group", { name: "Which features are you happy with?" });
    const boxes = within(features).getAllByRole("checkbox");
    expect(boxes).toHaveLength(9);
    for (const box of boxes) expect(box).not.toBeChecked();

    const usedMarks = screen.getAllByText("You've used this");
    expect(usedMarks).toHaveLength(1);
    const usedLabel = usedMarks[0].closest("label");
    expect(usedLabel).not.toBeNull();
    expect(
      within(usedLabel as HTMLLabelElement).getByRole("checkbox", {
        name: /IEEE 485 battery sizing/,
      }),
    ).not.toBeChecked();
  });

  it("case 9: a used tick shows on the preview, an unproven tick does not", () => {
    const { container } = renderForm({ usedFeatures: ["ieee485"] });
    const figure = container.querySelector("figure");
    expect(figure).not.toBeNull();

    fireEvent.click(screen.getByRole("checkbox", { name: /AI assistant/ }));
    expect(figure?.textContent).not.toContain("Happy with:");

    fireEvent.click(screen.getByRole("checkbox", { name: /IEEE 485 battery sizing/ }));
    expect(figure?.textContent).toContain("Happy with: IEEE 485 battery sizing");
  });

  it("case 10: the three radios carry the exact PRD labels, initial selected when the name exists", () => {
    renderForm();
    expect(
      screen.getByRole("radio", { name: 'First name and initial — shown as "Sarah K."' }),
    ).toBeChecked();
    expect(
      screen.getByRole("radio", {
        name: 'Role and country — shown as "Electrical engineer, Australia"',
      }),
    ).not.toBeChecked();
    expect(
      screen.getByRole("radio", { name: 'Company — shown as "Sarah K., Meridian Energy"' }),
    ).not.toBeChecked();
  });

  it("case 10: role_country is selected when the account has no name", () => {
    renderForm({ prefill: { firstName: null, lastInitial: null, company: null } });
    expect(
      screen.getByRole("radio", {
        name: 'Role and country — shown as "Electrical engineer, Australia"',
      }),
    ).toBeChecked();
  });

  it("case 11: role_country reveals Role and Country with example placeholders", () => {
    renderForm();
    fireEvent.click(
      screen.getByRole("radio", {
        name: 'Role and country — shown as "Electrical engineer, Australia"',
      }),
    );
    expect(screen.getByRole("textbox", { name: "Role" })).toHaveAttribute(
      "placeholder",
      "Electrical engineer",
    );
    expect(screen.getByRole("textbox", { name: "Country" })).toHaveAttribute(
      "placeholder",
      "Australia",
    );
  });

  it("case 11: company reveals the prefilled Company field and the permission tick", () => {
    renderForm();
    fireEvent.click(
      screen.getByRole("radio", { name: 'Company — shown as "Sarah K., Meridian Energy"' }),
    );
    expect(screen.getByRole("textbox", { name: "Company" })).toHaveValue("Meridian Energy");
    expect(
      screen.getByRole("checkbox", { name: "I'm allowed to name my company" }),
    ).toBeInTheDocument();
  });

  it("case 11: initial and company are disabled and role_country is chosen when no name exists", () => {
    renderForm({ prefill: { firstName: null, lastInitial: null, company: null } });
    expect(screen.getByRole("radio", { name: /First name and initial/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /^Company —/ })).toBeDisabled();
    expect(screen.getByRole("radio", { name: /Role and country/ })).toBeChecked();
  });

  it("case 12: the preview renders the current words and the actual byline, not the examples", () => {
    const { container } = renderForm();
    fireEvent.change(wordsBox(), {
      target: { value: "UPS sizing for a remote substation" },
    });
    fireEvent.click(screen.getByRole("radio", { name: /Role and country/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Role" }), {
      target: { value: "Power systems engineer" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Country" }), {
      target: { value: "New Zealand" },
    });

    const figure = container.querySelector("figure");
    expect(figure?.textContent).toContain("UPS sizing for a remote substation");
    expect(figure?.textContent).toContain("Power systems engineer, New Zealand");
    expect(figure?.textContent).not.toContain("Electrical engineer, Australia");
  });

  it("case 13: the preview contains no date, star, rating or count", () => {
    const { container } = renderForm();
    fireEvent.change(wordsBox(), {
      target: { value: "The IEEE 485 sizing walked me through every factor." },
    });
    const text = container.querySelector("figure")?.textContent ?? "";
    expect(text).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(text).not.toMatch(/[★☆]|\bstars?\b|\brating\b/i);
    expect(text).not.toMatch(/\b\d+\s+(?:people|engineers|users|testimonials)\b/i);
  });

  it("case 14: submitting emits the trimmed draft with style, ticks and fields", () => {
    const { onSubmit } = renderForm();
    fireEvent.change(wordsBox(), {
      target: { value: "  The IEEE 485 sizing walked me through every factor.  " },
    });
    fireEvent.click(screen.getByRole("checkbox", { name: /IEEE 485 battery sizing/ }));
    fireEvent.click(screen.getByRole("radio", { name: /Role and country/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Role" }), {
      target: { value: "Electrical engineer" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "Country" }), {
      target: { value: "Australia" },
    });
    fireEvent.click(consentBox());
    fireEvent.click(sendButton());

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith({
      body: "The IEEE 485 sizing walked me through every factor.",
      nameStyle: "role_country",
      role: "Electrical engineer",
      country: "Australia",
      company: "Meridian Energy",
      companyPermission: false,
      featuresTicked: ["ieee485"],
      consent: true,
    });
  });

  it("case 15: 'passed inspection' renders one compliance mark around that span", () => {
    renderForm();
    fireEvent.change(wordsBox(), { target: { value: "the design passed inspection" } });
    const found = marks();
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveTextContent("passed inspection");
    expect(found[0]).toHaveClass("bg-red-500/40", "text-white");
    expect(found[0]).not.toHaveClass("text-transparent");
  });

  it("case 16: safety, savings and superlatives mark; a company name does not", () => {
    renderForm();
    const cases = [
      { body: "made our battery room safe", className: "bg-orange-500/40" },
      { body: "saved us 30% on cells", className: "bg-yellow-500/40" },
      { body: "the best sizing tool", className: "bg-purple-500/40" },
    ];
    for (const { body, className } of cases) {
      fireEvent.change(wordsBox(), { target: { value: body } });
      const found = marks();
      expect(found).toHaveLength(1);
      expect(found[0].className).toContain(className);
      expect(body).toContain(found[0].textContent ?? "");
    }

    fireEvent.change(wordsBox(), { target: { value: "Northvolt cells sized in ten minutes" } });
    expect(marks()).toHaveLength(0);
  });

  it("case 17: the server's names spans render for the submitted body and clear on edit", () => {
    const body = "Acme cells worked well";
    renderForm({
      serverRefusal: {
        body,
        matches: [{ class: "names", start: 0, end: 4, text: "Acme" }],
      },
    });
    fireEvent.change(wordsBox(), { target: { value: body } });
    const found = marks();
    expect(found).toHaveLength(1);
    expect(found[0]).toHaveClass("bg-pink-500/40", "text-white");
    expect(found[0]).toHaveTextContent("Acme");
    for (const mark of found) expect(mark).not.toHaveClass("text-transparent");

    fireEvent.change(wordsBox(), { target: { value: "Acme cells worked badly" } });
    expect(marks()).toHaveLength(0);
  });

  it("case 17b: a leading space clears the server's names span instead of shifting it", () => {
    const body = "Acme cells worked well";
    renderForm({
      serverRefusal: {
        body,
        matches: [{ class: "names", start: 0, end: 4, text: "Acme" }],
      },
    });
    fireEvent.change(wordsBox(), { target: { value: body } });
    expect(marks()).toHaveLength(1);
    expect(marks()[0]).toHaveTextContent("Acme");
    expect(marks()[0]).toHaveClass("bg-pink-500/40", "text-white");

    fireEvent.change(wordsBox(), { target: { value: " Acme cells worked well" } });
    expect(marks()).toHaveLength(0);
  });

  it("case 18: the consent checkbox carries the exact string and starts unticked", () => {
    renderForm();
    const box = consentBox();
    expect(box).not.toBeChecked();
    expect(box.closest("label")?.textContent).toContain(CONSENT);
  });

  it("case 19: Send needs consent and a 20-600 character body", () => {
    renderForm();
    fireEvent.change(wordsBox(), { target: { value: "a".repeat(20) } });
    expect(sendButton()).toBeDisabled();

    fireEvent.click(consentBox());
    expect(sendButton()).toBeEnabled();

    fireEvent.change(wordsBox(), { target: { value: "a".repeat(19) } });
    expect(sendButton()).toBeDisabled();

    fireEvent.change(wordsBox(), { target: { value: "a".repeat(20) } });
    expect(sendButton()).toBeEnabled();

    fireEvent.change(wordsBox(), { target: { value: "a".repeat(600) } });
    expect(sendButton()).toBeEnabled();

    fireEvent.change(wordsBox(), { target: { value: "a".repeat(601) } });
    if (wordsBox().value.length === 601) {
      expect(sendButton()).toBeDisabled();
    } else {
      expect(wordsBox()).toHaveAttribute("maxLength", "600");
      expect(wordsBox().value.length).toBe(600);
    }
  });

  it("case 19: role_country keeps Send disabled until both fields are filled", () => {
    renderForm();
    fireEvent.change(wordsBox(), { target: { value: "a".repeat(30) } });
    fireEvent.click(consentBox());
    fireEvent.click(screen.getByRole("radio", { name: /Role and country/ }));
    expect(sendButton()).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: "Role" }), {
      target: { value: "Electrical engineer" },
    });
    expect(sendButton()).toBeDisabled();

    fireEvent.change(screen.getByRole("textbox", { name: "Country" }), {
      target: { value: "Australia" },
    });
    expect(sendButton()).toBeEnabled();
  });

  it("case 19: company keeps Send disabled until the permission tick", () => {
    renderForm();
    fireEvent.change(wordsBox(), { target: { value: "a".repeat(30) } });
    fireEvent.click(consentBox());
    fireEvent.click(screen.getByRole("radio", { name: /Company —/ }));
    expect(sendButton()).toBeDisabled();

    fireEvent.click(screen.getByRole("checkbox", { name: "I'm allowed to name my company" }));
    expect(sendButton()).toBeEnabled();
  });

  it("case 20: the submitting and disabled props each disable Send", () => {
    renderForm({ submitting: true });
    fireEvent.change(wordsBox(), { target: { value: "a".repeat(30) } });
    fireEvent.click(consentBox());
    expect(sendButton()).toBeDisabled();
    cleanup();

    renderForm({ disabled: true });
    fireEvent.change(wordsBox(), { target: { value: "a".repeat(30) } });
    fireEvent.click(consentBox());
    expect(sendButton()).toBeDisabled();
  });

  it("case 21: a click without consent emits nothing; with consent it emits consent: true", () => {
    const { onSubmit } = renderForm();
    fireEvent.change(wordsBox(), {
      target: { value: "The IEEE 485 sizing walked me through every factor." },
    });
    fireEvent.click(sendButton());
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(consentBox());
    fireEvent.click(sendButton());
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ consent: true }));
  });

  it("case 22: the live and server highlights use the same four/five classes and keep the words", () => {
    const body =
      "passed inspection and is safe. saved us 30% on cells. the best tool from Northvolt.";
    renderForm();
    fireEvent.change(wordsBox(), { target: { value: body } });

    const live = marks();
    expect(live).toHaveLength(4);
    expect(live.map((mark) => mark.className)).toEqual(
      expect.arrayContaining([
        "bg-red-500/40 text-white",
        "bg-orange-500/40 text-white",
        "bg-yellow-500/40 text-white",
        "bg-purple-500/40 text-white",
      ]),
    );
    for (const mark of live) expect(body).toContain(mark.textContent ?? "");
    for (const mark of live) expect(mark).not.toHaveClass("text-transparent");
    cleanup();

    const start = body.indexOf("Northvolt");
    renderForm({
      serverRefusal: {
        body,
        matches: [
          ...checkClaims({ words: body, names: [] }),
          { class: "names", start, end: start + "Northvolt".length, text: "Northvolt" },
        ],
      },
    });
    fireEvent.change(wordsBox(), { target: { value: body } });

    const server = marks();
    expect(server).toHaveLength(5);
    expect(server.map((mark) => mark.className)).toContain("bg-pink-500/40 text-white");
    for (const mark of server) expect(body).toContain(mark.textContent ?? "");
    for (const mark of server) expect(mark).not.toHaveClass("text-transparent");
  });
});
