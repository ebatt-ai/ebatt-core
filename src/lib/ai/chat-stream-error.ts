import { extractionFailureCode, failureSentence } from '@/lib/project-documents/extraction-failure';

/**
 * EBATT-777 (A1): the `onError` for the chat route's UI stream. The provider's text goes to the
 * Worker log with the request id; the client gets eBatt's sentence and that id (#1125).
 * `extractionFailureCode` classifies any AI SDK error by the provider's HTTP status
 * (`statusCode`, or a RetryError's `lastError.statusCode`), read by shape.
 * The raw error is never serialised whole: an `APICallError` carries `requestBodyValues`, the prompt.
 */
export function chatStreamErrorText(requestId: string): (error: unknown) => string {
  return (error: unknown): string => {
    const code = extractionFailureCode(error);
    console.error(JSON.stringify({
      event: 'ai_chat_stream_error',
      requestId,
      code,
      detail: error instanceof Error ? error.message : String(error),
    }));
    return `${failureSentence(code)} Reference: ${requestId}.`;
  };
}
