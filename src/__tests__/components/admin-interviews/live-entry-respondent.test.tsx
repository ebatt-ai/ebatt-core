// @vitest-environment jsdom
/**
 * EBATT-731 Sprint 2 — the live-entry "Who was interviewed" fieldset (spec §4.3, plan S2.5
 * cases 1-8, amendments A2, A5).
 *
 * Only `sendOperatorRequest` is replaced inside the real `operator-api` module (the
 * cohort-detail.test.tsx:17-22 shape), so every helper the component calls is the shipped one. A
 * Harness holds the draft in `useState`, so a typed value round-trips into the prop the component
 * renders. Fixed fixtures only; no timers and no clock. The date is set with `fireEvent.change`
 * because jsdom's `type="date"` input is unreliable under `userEvent.type` keystrokes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import LiveEntryRespondent, {
  type LiveEntryRespondentProps,
} from "@/components/admin-interviews/LiveEntryRespondent";
import {
  LIVE_ENTRY_TEXT_MAX,
  emptyLiveEntryRespondent,
  liveEntryAttestationText,
  liveEntryConsentNoticeText,
  liveEntryVocabLabel,
  type GateViewConsentText,
  type LiveEntryRespondentDraft,
} from "@/lib/interviews/operator-api";
import {
  INTERVIEW_CALL_MEDIA,
  INTERVIEW_CHANNEL_ROLES,
  INTERVIEW_NOTICE_GIVEN_METHODS,
  INTERVIEW_SECTORS,
} from "@/lib/interviews/vocab";

const api = vi.hoisted(() => ({ send: vi.fn() }));

vi.mock("@/lib/interviews/operator-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/interviews/operator-api")>();
  return { ...actual, sendOperatorRequest: api.send };
});

const TODAY = "2026-11-17";
const DRAFT_NOTICE: GateViewConsentText = { version: "consent@1", legalStatus: "draft" };
const APPROVED_NOTICE: GateViewConsentText = { version: "consent@2", legalStatus: "approved" };

interface HarnessProps {
  onChange?: (next: LiveEntryRespondentDraft) => void;
  disabled?: boolean;
  today?: string;
  consentText?: GateViewConsentText;
}

/** A parent that owns the draft, as LiveEntryForm (Sprint 4) will. */
function Harness({
  onChange = () => undefined,
  disabled = false,
  today = TODAY,
  consentText = DRAFT_NOTICE,
}: HarnessProps): React.ReactElement {
  const [value, setValue] = useState(emptyLiveEntryRespondent());
  const props: LiveEntryRespondentProps = {
    value,
    onChange: (next) => {
      setValue(next);
      onChange(next);
    },
    disabled,
    today,
    consentText,
  };
  return <LiveEntryRespondent {...props} />;
}

beforeEach(() => {
  api.send.mockReset();
});

afterEach(() => {
  cleanup();
  expect(api.send).not.toHaveBeenCalled();
});

describe("EBATT-731 Sprint 2 — LiveEntryRespondent", () => {
  it("case 1: every field round-trips into the draft the parent owns", async () => {
    const user = userEvent.setup();
    const changes: LiveEntryRespondentDraft[] = [];
    render(<Harness onChange={(next) => changes.push(next)} />);

    await user.type(screen.getByLabelText("Person"), "Pat Lee");
    await user.type(screen.getByLabelText("Organisation"), "Volt Co");
    await user.type(screen.getByLabelText(/Email \(optional\)/), "Pat.Lee@Example.com");
    await user.selectOptions(screen.getByLabelText("Channel role"), "installer");
    await user.click(screen.getByLabelText("solar hybrid"));
    await user.click(screen.getByLabelText("telecom standby"));
    await user.click(screen.getByLabelText("solar hybrid"));
    await user.type(screen.getByLabelText(/Other sector/), "Marine");
    fireEvent.change(screen.getByLabelText("Date of the interview"), { target: { value: "2026-11-01" } });
    await user.selectOptions(screen.getByLabelText("How it was held"), "video");
    await user.type(screen.getByLabelText(/Who was present/), "Ann{Enter}Bo");
    await user.selectOptions(screen.getByLabelText("How the notice was given"), "read_aloud");
    fireEvent.change(screen.getByLabelText("Date the notice was given"), { target: { value: "2026-11-01" } });
    await user.click(screen.getByRole("checkbox", { name: liveEntryAttestationText() }));

    expect(changes.length).toBeGreaterThan(0);
    expect(changes.at(-1)).toEqual({
      personName: "Pat Lee",
      organisationName: "Volt Co",
      email: "Pat.Lee@Example.com",
      channelRole: "installer",
      sectors: ["telecom_standby"],
      sectorOther: "Marine",
      date: "2026-11-01",
      medium: "video",
      presentNames: "Ann\nBo",
      noticeGivenMethod: "read_aloud",
      noticeGivenDate: "2026-11-01",
      attested: true,
    });
  });

  it("case 1b: the optional email has its 254 cap and says where the copy goes", () => {
    render(<Harness />);
    const email = screen.getByLabelText(/Email \(optional\)/);
    expect(email).toHaveAttribute("maxLength", "254");
    expect(email).toHaveAttribute("inputMode", "email");
    expect(screen.getByText(
      "If you enter an address, we email the respondent a copy of their answers there.",
    )).toBeInTheDocument();
  });

  it("case 2: Choose… maps back to null for the role and the medium", async () => {
    const user = userEvent.setup();
    const changes: LiveEntryRespondentDraft[] = [];
    render(<Harness onChange={(next) => changes.push(next)} />);

    const role = screen.getByLabelText("Channel role");
    await user.selectOptions(role, "installer");
    expect(changes.at(-1)?.channelRole).toBe("installer");
    await user.selectOptions(role, "");
    expect(changes.at(-1)?.channelRole).toBeNull();

    const medium = screen.getByLabelText("How it was held");
    await user.selectOptions(medium, "phone");
    expect(changes.at(-1)?.medium).toBe("phone");
    await user.selectOptions(medium, "");
    expect(changes.at(-1)?.medium).toBeNull();
  });

  it("case 3: seven sector checkboxes, eight role options and five medium options", () => {
    render(<Harness />);

    const group = within(screen.getByRole("group", { name: "Sectors" }));
    expect(group.getAllByRole("checkbox")).toHaveLength(INTERVIEW_SECTORS.length);
    for (const sector of INTERVIEW_SECTORS) {
      expect(screen.getByLabelText(liveEntryVocabLabel(sector))).toHaveAttribute("type", "checkbox");
    }

    const roleOptions = within(screen.getByLabelText("Channel role")).getAllByRole("option");
    expect(roleOptions.map((option) => option.textContent))
      .toEqual(["Choose…", ...INTERVIEW_CHANNEL_ROLES.map(liveEntryVocabLabel)]);
    const mediumOptions = within(screen.getByLabelText("How it was held")).getAllByRole("option");
    expect(mediumOptions.map((option) => option.textContent))
      .toEqual(["Choose…", ...INTERVIEW_CALL_MEDIA.map(liveEntryVocabLabel)]);
  });

  it("case 4: the date input is capped at today and the text inputs at LIVE_ENTRY_TEXT_MAX", () => {
    render(<Harness />);
    expect(screen.getByLabelText("Date of the interview")).toHaveAttribute("max", TODAY);
    expect(screen.getByLabelText("Date the notice was given")).toHaveAttribute("max", TODAY);
    for (const label of ["Person", "Organisation", /Other sector/]) {
      expect(screen.getByLabelText(label))
        .toHaveAttribute("maxLength", String(LIVE_ENTRY_TEXT_MAX));
    }
  });

  it("case 4b: C5 — the notice select offers Read aloud / Emailed beside the attestation", () => {
    render(<Harness />);
    const options = within(screen.getByLabelText("How the notice was given")).getAllByRole("option");
    expect(options.map((option) => option.textContent))
      .toEqual(["Choose…", ...INTERVIEW_NOTICE_GIVEN_METHODS.map(liveEntryVocabLabel)]);
    expect(screen.getByText(liveEntryVocabLabel("read_aloud"))).toBeInTheDocument();
    expect(screen.getByText(liveEntryVocabLabel("emailed"))).toBeInTheDocument();
  });

  it("case 5: A2 — a draft notice renders above the attestation, which names its version", () => {
    render(<Harness consentText={DRAFT_NOTICE} />);
    const notice = liveEntryConsentNoticeText(DRAFT_NOTICE);
    expect(notice).not.toBeNull();
    expect(screen.getByText(notice as string)).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: liveEntryAttestationText() }))
      .not.toBeChecked();
  });

  it("case 6: A2 — an approved notice renders no draft sentence and the attestation names the live variant", () => {
    render(<Harness consentText={APPROVED_NOTICE} />);
    expect(screen.queryByText(/Its wording is a draft/)).toBeNull();
    const name = liveEntryAttestationText();
    expect(name).toContain("consent@2-live");
    expect(name).not.toMatch(/consent@2\./);
    expect(screen.getByRole("checkbox", { name })).toBeInTheDocument();
  });

  it("case 7: a disabled fieldset disables every control", () => {
    const { container } = render(<Harness disabled />);
    const controls = [...container.querySelectorAll("input, select, textarea")];
    expect(controls.length).toBeGreaterThan(0);
    for (const control of controls) expect(control).toBeDisabled();
  });
});
