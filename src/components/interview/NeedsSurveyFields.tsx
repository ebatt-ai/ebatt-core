"use client";

/**
 * EBATT-723 Sprint 5 (SPEC §4.9; A7, A10 item 2): the registration survey's five controlled
 * fields. Question text and choices arrive from the GET view (no bank or server module). The one
 * runtime import is the sibling `SectorStep` for the owner S-5 sector names; every
 * `src/lib/interviews/` module below is a whole-statement `import type` (A7: a runtime read of
 * `needs-survey-bodies` would put zod in the client bundle).
 * UI only: the draft and the submit state machine belong to the card (S6), so every control reports
 * the next draft through `onChange`. Labels are SPEC §4.9's PROVISIONAL copy; no question id, set
 * version or raw vocabulary value reaches the visible text (A7).
 */
import type { ChangeEvent, ReactElement } from "react";
import type { NeedsSurveyDraft } from "@/lib/interviews/needs-survey-api";
import type {
  NeedsSurveyQuestionView,
  NeedsSurveyRoleChoice,
} from "@/lib/interviews/needs-survey-bodies";
import type { InterviewSector } from "@/lib/interviews/vocab";
import { choiceClassName, choiceControlClassName, fieldClassName } from "@/components/ui/control-classes";
import { SECTOR_LABELS } from "./SectorStep";

/**
 * SPEC §4.9, mirroring `NEEDS_SURVEY_TEXT_MAX_CHARS` / `NEEDS_SURVEY_OTHER_MAX_CHARS` in
 * `needs-survey-bodies.ts`, which a component may not import at runtime (A7: zod would enter the
 * client bundle); the fields test pins both, so they cannot drift. 44 px / 16 px classes are the
 * tree's idiom (`SectorStep.tsx:31-34`).
 */
const TEXT_MAX_CHARS = 2_000;
const OTHER_MAX_CHARS = 200;
/**
 * EBATT-832: the kit's field classes plus an explicit `text-base` (fieldClassName sets
 * no font size); the `interview-surface` layer on the card root sets 1rem as well.
 */
const FIELD_CLASS = `${fieldClassName()} text-base`;
/** The role question, the sector question and the three text questions of NS@1. */
const ROLE_ID = "NS.01";
const SECTORS_ID = "NS.02";
const TEXT_IDS = ["NS.03", "NS.04", "NS.05"] as const;
type TextId = (typeof TEXT_IDS)[number];
/** PROVISIONAL (SPEC §4.9, A10 item 2). Pinned by the fields test. */
const ROLE_LABELS: Readonly<Record<NeedsSurveyRoleChoice, string>> = {
  oem_publisher: "OEM / Brand Publisher",
  distributor: "Distributor",
  integrator: "DC System Integrator",
  installer: "Solar / Hybrid Designer-Installer",
  bess_oem: "BESS OEM",
  specifier: "Specifier / Consulting Engineer",
  buyer: "Buyer organisation",
  other: "Something else",
};

export interface NeedsSurveyFieldsProps {
  questions: readonly NeedsSurveyQuestionView[];
  choices: { roles: readonly NeedsSurveyRoleChoice[]; sectors: readonly InterviewSector[] };
  draft: NeedsSurveyDraft;
  onChange: (draft: NeedsSurveyDraft) => void;
}

/** The field id for a text question: NS.03 → `ns-03`, the same shape the other fields use. */
function fieldId(id: TextId): string {
  return `ns-${id.slice(3)}`;
}

function findQuestion(
  questions: readonly NeedsSurveyQuestionView[],
  id: string,
): NeedsSurveyQuestionView | null {
  return questions.find((question) => question.id === id) ?? null;
}

/** NS.01: the seven roles or "Something else", which reveals its own text field. */
function RoleField(props: {
  question: NeedsSurveyQuestionView;
  roles: readonly NeedsSurveyRoleChoice[];
  role: NeedsSurveyRoleChoice | null;
  roleOther: string;
  onRole: (event: ChangeEvent<HTMLSelectElement>) => void;
  onRoleOther: (event: ChangeEvent<HTMLInputElement>) => void;
}): ReactElement {
  return (
    <>
      <label htmlFor="ns-01">{props.question.text}</label>
      <select id="ns-01" className={FIELD_CLASS} value={props.role ?? ""} onChange={props.onRole}>
        <option value="">Choose one</option>
        {props.roles.map((role) => (
          <option key={role} value={role}>{ROLE_LABELS[role]}</option>
        ))}
      </select>
      {props.role === "other" && (
        <>
          <label htmlFor="ns-01-other">Something else</label>
          <input id="ns-01-other" type="text" className={FIELD_CLASS} maxLength={OTHER_MAX_CHARS}
            value={props.roleOther} onChange={props.onRoleOther} />
        </>
      )}
    </>
  );
}

/** NS.02: one checkbox per offered sector (the `SectorStep` label-wraps-input shape), plus Other. */
function SectorField(props: {
  question: NeedsSurveyQuestionView;
  sectors: readonly InterviewSector[];
  picked: readonly InterviewSector[];
  sectorOther: string;
  onToggle: (sector: InterviewSector) => void;
  onSectorOther: (event: ChangeEvent<HTMLInputElement>) => void;
}): ReactElement {
  return (
    <fieldset>
      <legend>{props.question.text}</legend>
      {props.sectors.map((sector) => (
        <label key={sector} className={choiceClassName()}>
          <input type="checkbox" className={choiceControlClassName()} checked={props.picked.includes(sector)}
            onChange={() => props.onToggle(sector)} />
          {SECTOR_LABELS[sector]}
        </label>
      ))}
      <label htmlFor="ns-02-other">Other</label>
      <input id="ns-02-other" type="text" className={FIELD_CLASS} maxLength={OTHER_MAX_CHARS}
        value={props.sectorOther} onChange={props.onSectorOther} />
    </fieldset>
  );
}

/** NS.03 to NS.05: one labelled textarea each, stored as typed (trimming is the schema's job). */
function TextField(props: {
  id: TextId;
  question: NeedsSurveyQuestionView;
  value: string;
  onChange: (event: ChangeEvent<HTMLTextAreaElement>) => void;
}): ReactElement {
  const id = fieldId(props.id);
  return (
    <>
      <label htmlFor={id}>{props.question.text}</label>
      <textarea id={id} className={FIELD_CLASS} maxLength={TEXT_MAX_CHARS}
        value={props.value} onChange={props.onChange} />
    </>
  );
}

export default function NeedsSurveyFields(props: NeedsSurveyFieldsProps): ReactElement {
  const roleQuestion = findQuestion(props.questions, ROLE_ID);
  const sectorsQuestion = findQuestion(props.questions, SECTORS_ID);

  const changeRole = (event: ChangeEvent<HTMLSelectElement>): void => {
    const role = event.target.value === "" ? null : (event.target.value as NeedsSurveyRoleChoice);
    // A hidden "other" must not travel: needsSurveySubmitBody sends any non-blank roleOther with the
    // role, so leaving "Something else" clears it (plan §53 item 3).
    props.onChange({
      ...props.draft,
      role,
      roleOther: role === "other" ? props.draft.roleOther : "",
    });
  };

  const toggleSector = (sector: InterviewSector): void => {
    // Picks are rebuilt in offer order, the `SectorStep.tsx:102` idiom, so the body is stable
    // whatever the click sequence was.
    const picked = props.draft.sectors.includes(sector)
      ? props.draft.sectors.filter((current) => current !== sector)
      : props.choices.sectors.filter(
          (current) => current === sector || props.draft.sectors.includes(current),
        );
    props.onChange({ ...props.draft, sectors: picked });
  };

  const changeText = (id: TextId, event: ChangeEvent<HTMLTextAreaElement>): void => {
    props.onChange({
      ...props.draft,
      texts: { ...props.draft.texts, [id]: event.target.value },
    });
  };

  return (
    <div className="space-y-6">
      {roleQuestion !== null && (
        <RoleField question={roleQuestion} roles={props.choices.roles} role={props.draft.role}
          roleOther={props.draft.roleOther} onRole={changeRole}
          onRoleOther={(event) => props.onChange({ ...props.draft, roleOther: event.target.value })} />
      )}
      {sectorsQuestion !== null && (
        <SectorField question={sectorsQuestion} sectors={props.choices.sectors}
          picked={props.draft.sectors} sectorOther={props.draft.sectorOther}
          onToggle={toggleSector}
          onSectorOther={(event) => props.onChange({ ...props.draft, sectorOther: event.target.value })} />
      )}
      {TEXT_IDS.map((id) => {
        const question = findQuestion(props.questions, id);
        if (question === null) return null;
        return (
          <TextField key={id} id={id} question={question} value={props.draft.texts[id]}
            onChange={(event) => changeText(id, event)} />
        );
      })}
    </div>
  );
}
