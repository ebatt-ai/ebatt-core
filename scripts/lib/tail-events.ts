/**
 * Parser for `wrangler tail --format json` output (EBATT-949 leg B).
 *
 * Wrangler does NOT write one JSON event per line. `jsonPrintLogs` calls
 * `logger.json`, which is `console.log(JSON.stringify(data, null, 4))`
 * (node_modules/wrangler/wrangler-dist/cli.js:70946-70947, :304189-304191 in
 * wrangler 4.159.0). Each tail event is therefore a pretty-printed object that
 * spans many lines, and consecutive events are concatenated on stdout with no
 * separator beyond a newline.
 *
 * `parseTailEvents` scans the raw stream by brace depth outside of JSON strings,
 * so both the compact (`{"logs":…}` on one line) and indented forms parse, and
 * concatenated objects with no separator parse too. For each event it returns
 * the strings in `logs[].message[]` — the envelope escapes the message quotes,
 * so a raw-text search for a JSON log line cannot match and the messages must be
 * read out structurally.
 */

/** JSON values concatenated in `raw`, in order. Malformed spans are skipped. */
function* jsonValues(raw: string): Generator<unknown> {
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < raw.length; index += 1) {
    const char = raw[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (start < 0) {
      // Skip anything before the first container (e.g. wrangler's stderr text).
      if (char === "{" || char === "[") {
        start = index;
        depth = 1;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === "{" || char === "[") {
      depth += 1;
      continue;
    }
    if (char === "}" || char === "]") {
      if (depth === 0) continue;
      depth -= 1;
      if (depth === 0) {
        const chunk = raw.slice(start, index + 1);
        start = -1;
        try {
          yield JSON.parse(chunk) as unknown;
        } catch {
          // A span that is not valid JSON (e.g. an unspecified stderr line with
          // braces) is skipped, not fatal.
        }
      }
    }
  }
}

/** The `logs[].message[]` strings of one parsed tail event, or `[]`. */
function tailMessages(event: unknown): string[] {
  if (event === null || typeof event !== "object") return [];
  const logs = (event as { logs?: unknown }).logs;
  if (!Array.isArray(logs)) return [];
  const messages: string[] = [];
  for (const entry of logs) {
    if (entry === null || typeof entry !== "object") continue;
    const message = (entry as { message?: unknown }).message;
    if (!Array.isArray(message)) continue;
    for (const part of message) {
      if (typeof part === "string") messages.push(part);
    }
  }
  return messages;
}

/** Each tail event's `logs[].message[]` strings, for compact or pretty-printed input. */
export function parseTailEvents(raw: string): string[][] {
  const events: string[][] = [];
  for (const event of jsonValues(raw)) {
    const messages = tailMessages(event);
    if (messages.length > 0) events.push(messages);
  }
  return events;
}
