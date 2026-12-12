"use client";
/**
 * One response's AI transcript (EBATT-732 Sprint 2, SPEC §4.3 and §3 step 8; EBATT-868 Sprint 2).
 *
 * Read-only: every stored interview message is listed by its sequence. The respondent's own words
 * appear only in a blockquote; an interviewer row is scripted text when migration 0113 stored its
 * `kind` and keeps the legacy "model text" label when it did not (A3). Each row prints the stored
 * question and kind (A4: an unknown kind prints the stored value), and the section offers the two
 * transcript downloads, which the server gates to `super_admin` (A1). The console request library is
 * the only interviews module imported here at runtime (a test pins that); the shared control-classes
 * helper supplies the tone classes.
 */
import { toneTextClassName } from "@/components/ui/control-classes";
import { responseTranscriptRequest, type ResponseDetailResult } from "@/lib/interviews/operator-api";
import type { InterviewMessageKind } from "@/lib/interviews/vocab";

/** PROVISIONAL copy (A10). */
const HEADING = "AI conversation";
const EMPTY_TEXT = "No AI conversation for this response.";
const RESPONDENT_LABEL = "Respondent, their own words";
const INTERVIEWER_LABEL = "AI interviewer, model text (not the respondent's words)";
const INTERVIEWER_SCRIPTED_LABEL = "AI interviewer, scripted text (not the respondent's words)";
const DOWNLOADS_ROLE_NOTE = "Downloads need the super_admin role.";
const NO_TEXT = "(no text)";

const KIND_LABELS: Readonly<Record<InterviewMessageKind, string>> = {
  ask: "ask", re_ask: "re-ask", skip_offer: "skip offer", close: "close",
  answer: "answer", refusal: "refusal", not_applicable: "not applicable",
  other: "other", unread: "unread", choice: "button choice",
};

export interface TranscriptViewProps {
  transcript: ResponseDetailResult["transcript"];
}

/** The one tool call the model makes, as `turn.ts` projects it. */
interface RecordAnswerCall {
  toolName: "recordAnswer";
  input: { questionId: string; disposition: string; messageSeqs: number[] };
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** Narrows a stored tool call; a shape this does not recognise renders nothing at all. */
function isRecordAnswerCall(call: unknown): call is RecordAnswerCall {
  if (typeof call !== "object" || call === null || Array.isArray(call)) return false;
  const record = call as Record<string, unknown>;
  if (record.toolName !== "recordAnswer") return false;
  const input = record.input;
  if (typeof input !== "object" || input === null || Array.isArray(input)) return false;
  const fields = input as Record<string, unknown>;
  return isNonEmptyString(fields.questionId)
    && isNonEmptyString(fields.disposition)
    && Array.isArray(fields.messageSeqs)
    && fields.messageSeqs.every((seq) => Number.isInteger(seq));
}

/** "asked to record", never "recorded": whether it was stored is shown under Answers (A5). */
function toolCallText(call: RecordAnswerCall): string {
  const seqs = call.input.messageSeqs.length === 0
    ? ""
    : ` from ${call.input.messageSeqs.map((seq) => `#${seq}`).join(", ")}`;
  return `The model asked to record ${call.input.questionId} (${call.input.disposition})${seqs}.`
    + " Whether it was stored is shown under Answers.";
}

/** null when both stored values are null (a row written before migration 0113). A4: an unknown
 *  stored kind prints the stored value itself, never "undefined". */
function flowText(message: ResponseDetailResult["transcript"][number]): string | null {
  const parts: string[] = [];
  if (message.questionId !== null) parts.push(`question ${message.questionId}`);
  if (message.kind !== null) parts.push(`kind: ${KIND_LABELS[message.kind] ?? message.kind}`);
  return parts.length === 0 ? null : parts.join(" · ");
}

function MessageItem({ message }: { message: ResponseDetailResult["transcript"][number] }): React.ReactElement {
  const isRespondent = message.role === "respondent";
  const interviewerLabel = message.kind === null ? INTERVIEWER_LABEL : INTERVIEWER_SCRIPTED_LABEL;
  const flow = flowText(message);
  const calls = (message.toolCalls ?? []).filter(isRecordAnswerCall);
  return (
    <li className="space-y-1">
      <p className="text-xs font-medium text-ink-2">
        {`#${message.seq} ${isRespondent ? RESPONDENT_LABEL : interviewerLabel}`}
      </p>
      {isRespondent ? (
        <blockquote className="whitespace-pre-wrap rounded-sm border-l border-rim bg-surface p-3">{message.content}</blockquote>
      ) : (
        <p className="whitespace-pre-wrap rounded-sm bg-surface-raised p-3">{message.content === "" ? NO_TEXT : message.content}</p>
      )}
      {flow === null ? null : <p className="text-xs">{flow}</p>}
      {calls.map((call, index) => (
        <p key={index} className="text-xs">{toolCallText(call)}</p>
      ))}
    </li>
  );
}

export default function TranscriptView({ transcript }: TranscriptViewProps): React.ReactElement {
  return (
    <section aria-labelledby="interview-console-transcript" className="space-y-2">
      <h4 id="interview-console-transcript" className="font-semibold">{HEADING}</h4>
      {transcript.length === 0 ? (
        <p className={`text-sm ${toneTextClassName("muted")}`}>{EMPTY_TEXT}</p>
      ) : (
        <>
          <ol className="space-y-2 text-sm">
            {[...transcript].sort((a, b) => a.seq - b.seq).map((message) => (
              <MessageItem key={message.id} message={message} />
            ))}
          </ol>
          <p className="flex gap-3 text-sm">
            <a
              href={responseTranscriptRequest(transcript[0].responseId, "csv").path}
              target="_blank"
              rel="noopener noreferrer"
            >Download transcript: CSV</a>
            <a
              href={responseTranscriptRequest(transcript[0].responseId, "json").path}
              target="_blank"
              rel="noopener noreferrer"
            >Download transcript: JSON</a>
          </p>
          <p className="text-xs">{DOWNLOADS_ROLE_NOTE}</p>
        </>
      )}
    </section>
  );
}
