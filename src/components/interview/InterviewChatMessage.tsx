"use client";
/**
 * One turn of the respondent's chat (EBATT-732 Sprint 2, SPEC §4.3 and decision D-1).
 *
 * The respondent's words are plain text under the "You" label. The interviewer's text goes through
 * the shared streaming renderer, the one assistant component the respondent bundle takes; a test
 * pins that it is the only such import, and D-1 exempts that renderer's own import-free text
 * buffer from the respondent walk. The turn type comes from the client-safe chat request library.
 */
import StreamingTextRenderer from "@/components/ai/StreamingTextRenderer";
import type { InterviewChatTurn } from "@/lib/interviews/interview-chat-request";
import { MUTED_CLASS } from "./card-class";

export interface InterviewChatMessageProps {
  turn: InterviewChatTurn;
}

/** The finished interviewer text: whitespace preserved, no markdown. */
function renderFinal(text: string): React.ReactNode {
  return <p className="whitespace-pre-wrap text-ink">{text}</p>;
}

export default function InterviewChatMessage(props: InterviewChatMessageProps): React.ReactElement | null {
  const { turn } = props;
  if (turn.role === "respondent") {
    return (
      <div className="space-y-1 rounded-sm bg-surface p-3">
        <p className={`text-xs font-medium ${MUTED_CLASS}`}>You</p>
        <p className="whitespace-pre-wrap text-ink">{turn.text}</p>
      </div>
    );
  }
  if (!turn.streaming && turn.text === "") return null;
  return (
    <div className="space-y-1 rounded-sm bg-surface p-3">
      <p className={`text-xs font-medium ${MUTED_CLASS}`}>AI interviewer</p>
      <StreamingTextRenderer text={turn.text} isStreaming={turn.streaming} renderFinal={renderFinal} />
    </div>
  );
}
