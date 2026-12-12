"use client";
/**
 * The live-entry form's "Who was interviewed" fieldset (EBATT-731 Sprint 2, spec §4.3, amendments
 * A2, A3, A5). Controlled and stateless: the parent (LiveEntryForm, Sprint 5) owns the draft, and
 * this component sends nothing. The attestation names the consent notice version (A2) and, while
 * that notice is not approved, the draft-notice sentence sits above it. A vocabulary value is shown
 * with underscores replaced by spaces; no label map is invented. All copy is PROVISIONAL (A13).
 */
import {
  LIVE_ENTRY_PRESENT_MAX,
  LIVE_ENTRY_TEXT_MAX,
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
  type InterviewCallMedium,
  type InterviewChannelRole,
  type InterviewNoticeGivenMethod,
  type InterviewSector,
} from "@/lib/interviews/vocab";
import {
  choiceClassName,
  choiceControlClassName,
  fieldClassName,
  toneTextClassName,
} from "@/components/ui/control-classes";

export interface LiveEntryRespondentProps {
  value: LiveEntryRespondentDraft;
  onChange: (next: LiveEntryRespondentDraft) => void;
  disabled: boolean;
  /** A5: the operator's local date (liveEntryLocalDate); the date input's max. */
  today: string;
  /** A2: the active consent notice from the cohort's gate view. */
  consentText: GateViewConsentText;
}

/** Replace one field of the draft. */
type SetField = <K extends keyof LiveEntryRespondentDraft>(key: K, next: LiveEntryRespondentDraft[K]) => void;

interface FieldsProps {
  value: LiveEntryRespondentDraft;
  set: SetField;
}

/** Person, organisation and channel role. */
function WhoFields({ value, set }: FieldsProps): React.ReactElement {
  return (
    <>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Person{" "}
        <input
          className={fieldClassName()}
          value={value.personName}
          maxLength={LIVE_ENTRY_TEXT_MAX}
          onChange={(event) => set("personName", event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Organisation{" "}
        <input
          className={fieldClassName()}
          value={value.organisationName}
          maxLength={LIVE_ENTRY_TEXT_MAX}
          onChange={(event) => set("organisationName", event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Email (optional){" "}
        <input
          type="text"
          inputMode="email"
          className={fieldClassName()}
          value={value.email}
          maxLength={254}
          onChange={(event) => set("email", event.target.value)}
        />
        <span className="text-xs text-ink-2">
          If you enter an address, we email the respondent a copy of their answers there.
        </span>
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Channel role{" "}
        <select
          className={fieldClassName()}
          value={value.channelRole ?? ""}
          onChange={(event) => set("channelRole", chosen<InterviewChannelRole>(event.target.value))}
        >
          <option value="">Choose…</option>
          {INTERVIEW_CHANNEL_ROLES.map((role) => (
            <option key={role} value={role}>{liveEntryVocabLabel(role)}</option>
          ))}
        </select>
      </label>
    </>
  );
}

/** One checkbox per sector, plus the optional other-sector text (A5: either satisfies the rule). */
function SectorFields({ value, set }: FieldsProps): React.ReactElement {
  function toggleSector(sector: InterviewSector, on: boolean): void {
    set("sectors", on ? [...value.sectors, sector] : value.sectors.filter((item) => item !== sector));
  }

  return (
    <fieldset className="text-sm">
      <legend>Sectors</legend>
      {INTERVIEW_SECTORS.map((sector) => (
        <label key={sector} className={choiceClassName()}>
          <input
            type="checkbox"
            className={choiceControlClassName()}
            checked={value.sectors.includes(sector)}
            onChange={(event) => toggleSector(sector, event.target.checked)}
          />
          {" "}{liveEntryVocabLabel(sector)}
        </label>
      ))}
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Other sector (optional){" "}
        <input
          className={fieldClassName()}
          value={value.sectorOther}
          maxLength={LIVE_ENTRY_TEXT_MAX}
          onChange={(event) => set("sectorOther", event.target.value)}
        />
      </label>
    </fieldset>
  );
}

/** "Choose…" (the empty value) is null: not chosen yet. */
function chosen<T extends string>(raw: string): T | null {
  return raw === "" ? null : (raw as T);
}

/** Date, medium and who was present. */
function HowFields({ value, set, today }: FieldsProps & { today: string }): React.ReactElement {
  return (
    <>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Date of the interview{" "}
        <input
          type="date"
          className={fieldClassName()}
          value={value.date}
          max={today}
          onChange={(event) => set("date", event.target.value)}
        />
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        How it was held{" "}
        <select
          className={fieldClassName()}
          value={value.medium ?? ""}
          onChange={(event) => set("medium", chosen<InterviewCallMedium>(event.target.value))}
        >
          <option value="">Choose…</option>
          {INTERVIEW_CALL_MEDIA.map((medium) => (
            <option key={medium} value={medium}>{liveEntryVocabLabel(medium)}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Who was present (one name per line, at most {LIVE_ENTRY_PRESENT_MAX}){" "}
        <textarea
          className={fieldClassName()}
          value={value.presentNames}
          rows={3}
          onChange={(event) => set("presentNames", event.target.value)}
        />
      </label>
    </>
  );
}

/** C5: how and when the live consent notice was given, above the attestation. */
function NoticeFields({ value, set, today }: FieldsProps & { today: string }): React.ReactElement {
  return (
    <fieldset className="text-sm">
      <legend>Consent notice</legend>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        How the notice was given{" "}
        <select
          className={fieldClassName()}
          value={value.noticeGivenMethod ?? ""}
          onChange={(event) => set("noticeGivenMethod", chosen<InterviewNoticeGivenMethod>(event.target.value))}
        >
          <option value="">Choose…</option>
          {INTERVIEW_NOTICE_GIVEN_METHODS.map((method) => (
            <option key={method} value={method}>{liveEntryVocabLabel(method)}</option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-sm text-ink-2">
        Date the notice was given{" "}
        <input
          type="date"
          className={fieldClassName()}
          value={value.noticeGivenDate}
          max={today}
          onChange={(event) => set("noticeGivenDate", event.target.value)}
        />
      </label>
    </fieldset>
  );
}

export default function LiveEntryRespondent({
  value,
  onChange,
  disabled,
  today,
  consentText,
}: LiveEntryRespondentProps): React.ReactElement {
  const notice = liveEntryConsentNoticeText(consentText);
  const set: SetField = (key, next) => onChange({ ...value, [key]: next });

  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="font-semibold">Who was interviewed</legend>
      <WhoFields value={value} set={set} />
      <SectorFields value={value} set={set} />
      <HowFields value={value} set={set} today={today} />
      <NoticeFields value={value} set={set} today={today} />
      {notice === null ? null : <p className={`text-sm ${toneTextClassName("warn")}`}>{notice}</p>}
      <label className={choiceClassName()}>
        <input
          type="checkbox"
          className={choiceControlClassName()}
          checked={value.attested}
          onChange={(event) => set("attested", event.target.checked)}
        />
        {" "}{liveEntryAttestationText()}
      </label>
    </fieldset>
  );
}
