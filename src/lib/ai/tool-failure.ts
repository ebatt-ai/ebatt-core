/**
 * EBATT-983 (#2404): what a chat tool may return when its work fails (#1125).
 * A model call's provider text goes to the Worker log with a failure code; the tool
 * result carries eBatt's sentence for that code. A failure in eBatt's own code or data
 * layer, not the provider, gets its own true sentence, so a database error is never
 * described as an AI failure.
 */
import {
  extractionFailureCode,
  failureSentence,
  type ExtractionFailureCode,
} from '@/lib/project-documents/extraction-failure';

/** The two kinds of failure a chat tool's catch can cover. */
export type ToolFailureKind = 'model' | 'data';

/** The code a data-layer failure is logged with; the provider codes come from the map. */
export type DataToolFailureCode = 'data_operation';

/** A model failure's code and the one sentence the tool result may carry. */
export interface ModelToolFailure {
  code: ExtractionFailureCode;
  sentence: string;
}

/** eBatt's sentence for a failure in its own code or data layer, not the provider. */
export const TOOL_DATA_FAILURE_SENTENCE =
  "eBatt could not complete this request because one of its own operations failed. The fault is on eBatt's side, not in your request.";

/** Logs one JSON line for operators; `detail` is the message only, never the error object. */
function logToolFailure(
  tool: string,
  kind: ToolFailureKind,
  code: ExtractionFailureCode | DataToolFailureCode,
  err: unknown,
): void {
  console.error(JSON.stringify({
    event: 'ai_tool_error',
    tool,
    kind,
    code,
    detail: err instanceof Error ? err.message : String(err),
  }));
}

/** A model-call failure: logs the provider code and returns eBatt's sentence for it. */
export function noteModelToolFailure(tool: string, err: unknown): ModelToolFailure {
  const code = extractionFailureCode(err);
  logToolFailure(tool, 'model', code, err);
  return { code, sentence: failureSentence(code) };
}

/** A data-layer failure: logs it and returns the data sentence. */
export function noteDataToolFailure(tool: string, err: unknown): string {
  logToolFailure(tool, 'data', 'data_operation', err);
  return TOOL_DATA_FAILURE_SENTENCE;
}
