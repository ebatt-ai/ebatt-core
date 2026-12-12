import { existsSync, readFileSync } from "node:fs";

export const CAPTURE_HOST = "127.0.0.1";
export const CAPTURE_PORT = 4010;
/** The value the job writes to .dev.vars as RESEND_API_BASE. */
export const CAPTURE_URL = `http://${CAPTURE_HOST}:${CAPTURE_PORT}`;
/** One JSON object per line; e2e-results/ is gitignored (.gitignore:85). */
export const CAPTURE_FILE = "e2e-results/interview-capture/requests.jsonl";

/** The Resend request body sendResendEmail sends (src/lib/comms/resend.ts:37-43). */
export interface CapturedEmailBody {
  from: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
}

/** One request as the capture server recorded it. The Authorization header is never recorded. */
export interface CapturedRequest {
  method: string;
  path: string;
  idempotencyKey: string | null;
  body: CapturedEmailBody | null;
  receivedAt: string;
}

/** Every request recorded so far, in arrival order; [] when the file does not exist yet. */
export function readCaptured(): CapturedRequest[] {
  if (!existsSync(CAPTURE_FILE)) return [];
  return readFileSync(CAPTURE_FILE, "utf8").split("\n").filter((line) => line !== "")
    .map((line) => JSON.parse(line) as CapturedRequest);
}

/** The current record count: pass it to capturedTo to see only what arrives after this point. */
export function captureMark(): number {
  return readCaptured().length;
}

/** Requests whose body `to` is, or contains, `address`, recorded at index `fromIndex` or later. */
export function capturedTo(address: string, fromIndex = 0): CapturedRequest[] {
  return readCaptured().slice(fromIndex).filter((request) => {
    const to = request.body?.to;
    return Array.isArray(to) ? to.includes(address) : to === address;
  });
}
