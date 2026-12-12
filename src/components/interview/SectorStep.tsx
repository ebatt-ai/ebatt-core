"use client";

/**
 * EBATT-716 Sprint 4 (SPEC §3 step 4, §5 S4 cases 5-9; A4, A7, A9): the sector step an invited
 * respondent fills before the single `POST /me` that starts the interview. The submit control
 * always reads A7's "Agree and start the interview": it never says "started", because nothing is
 * stored until the call returns 201.
 *
 * No reload prop and no hook call (A4): `useInterview.start` reloads `GET /me` after a 201 and
 * after each refusal, and the client keys this step on the accepted notice version, so a
 * `consent_text_changed` reload returns to the notice. A refusal is shown as the server's own
 * sentence (the server's text, never invented). Types are whole-statement `import type` (A3).
 */
import { useState } from "react";
import { buttonClassName, choiceClassName, choiceControlClassName, fieldClassName } from "@/components/ui/control-classes";
import type { InterviewSector } from "@/lib/interviews/vocab";
import type { StartCall, StartInput } from "@/lib/interviews/interview-api";
import { ALERT_CLASS, CARD_CLASS, CHOICE_ROW_CLASS } from "./card-class";

/** Owner decision S-5: the respondent-facing name of every sector. Pinned by tests.
 *  Exported for NeedsSurveyFields (EBATT-723 Sprint 5, SPEC §4.9). */
export const SECTOR_LABELS: Readonly<Record<InterviewSector, string>> = {
  telecom_standby: "Telecom standby",
  utility_substation: "Utility and substation",
  data_centre_ups: "Data centre and UPS",
  industrial_mining: "Industrial and mining",
  solar_hybrid: "Solar and hybrid",
  off_grid_rural: "Off-grid and rural",
  grid_scale_storage: "Grid-scale storage",
};
/** A7, exact string: the control that sends `POST /me`. PROVISIONAL. */
const START_LABEL = "Agree and start the interview";

export interface SectorStepProps {
  options: readonly InterviewSector[];
  picked: readonly InterviewSector[];
  other: string | null;
  consent: Pick<StartInput, "consentTextVersion" | "modes">;
  onStart: (input: StartInput) => Promise<StartCall>;
  onBack: () => void;
}

/** One checkbox per offered sector; the label wraps its input, so `getByLabelText` finds it. */
function SectorChoices(props: {
  options: readonly InterviewSector[];
  selected: ReadonlySet<InterviewSector>;
  onToggle: (sector: InterviewSector) => void;
}): React.ReactElement[] {
  return props.options.map((sector) => (
    <label key={sector} className={`${choiceClassName()} ${CHOICE_ROW_CLASS}`}>
      <input type="checkbox" className={choiceControlClassName()} checked={props.selected.has(sector)}
        onChange={() => props.onToggle(sector)} />
      <span className="text-ink">{SECTOR_LABELS[sector]}</span>
    </label>
  ));
}

/** Back, the one write, and the server's refusal sentence when it fails. */
function StepActions(props: {
  blocked: boolean;
  pending: boolean;
  failure: string | null;
  onSubmit: () => void;
  onBack: () => void;
}): React.ReactElement {
  return (
    <>
      <div className="mt-6 flex flex-wrap gap-3">
        <button type="button" className={buttonClassName({ variant: "secondary" })}
          disabled={props.pending} onClick={props.onBack}>
          Back
        </button>
        <button type="button" className={buttonClassName({ variant: "primary" })}
          disabled={props.blocked || props.pending} onClick={props.onSubmit}>{START_LABEL}</button>
      </div>
      {props.failure !== null && <p role="alert" className={ALERT_CLASS}>{props.failure}</p>}
    </>
  );
}

export default function SectorStep(props: SectorStepProps): React.ReactElement {
  const [selected, setSelected] = useState<ReadonlySet<InterviewSector>>(() => new Set(props.picked));
  const [other, setOther] = useState<string>(props.other ?? "");
  const [pending, setPending] = useState<boolean>(false);
  const [failure, setFailure] = useState<string | null>(null);
  const blocked = selected.size === 0 && other.trim() === "";

  const toggle = (sector: InterviewSector): void => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(sector)) next.delete(sector); else next.add(sector);
      return next;
    });
  };

  const submit = async (): Promise<void> => {
    setPending(true);
    setFailure(null);
    const call = await props.onStart({
      consentTextVersion: props.consent.consentTextVersion,
      modes: [...props.consent.modes],
      sectors: props.options.filter((sector) => selected.has(sector)),
      sectorOther: other,
    });
    if (!call.ok) setFailure(call.message);
    setPending(false);
  };

  return (
    <main className="container mx-auto max-w-2xl px-4 py-12">
      <div className={CARD_CLASS}>
        <h1 className="text-2xl text-ink-bright">Which sectors does your firm serve?</h1>
        <p className="mt-2 text-ink">Choose all that apply. If your firm serves another sector, describe it under Other.</p>
        <SectorChoices options={props.options} selected={selected} onToggle={toggle} />
        <label htmlFor="sector-other" className="mt-6 block text-ink">Other</label>
        <input id="sector-other" type="text" className={`${fieldClassName()} mt-2 text-base`}
          value={other} onChange={(event) => setOther(event.target.value)} />
        <StepActions blocked={blocked} pending={pending} failure={failure}
          onSubmit={() => void submit()} onBack={props.onBack} />
      </div>
    </main>
  );
}
