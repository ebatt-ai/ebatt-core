/**
 * Stands in for Resend in the interview-e2e job (EBATT-733, PRD ic-e2e E-3). Binds 127.0.0.1 only,
 * truncates CAPTURE_FILE on start, answers GET /__health with 200, and answers every other request
 * with 200 and a Resend-shaped `{ id }` after appending one CapturedRequest line. It never records
 * the Authorization header. Run: `npx tsx e2e/interviews/support/capture-server.ts`.
 */
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { dirname } from "node:path";
import { CAPTURE_FILE, CAPTURE_HOST, CAPTURE_PORT, type CapturedRequest } from "./capture";

const HTTP_OK = 200;
let received = 0;

function parseBody(raw: string): CapturedRequest["body"] {
  try {
    return JSON.parse(raw) as CapturedRequest["body"];
  } catch (error) {
    console.error(JSON.stringify({ event: "capture_unparsed_body", error: String(error) }));
    return null;
  }
}

function record(request: IncomingMessage, raw: string): void {
  const key = request.headers["idempotency-key"];
  const entry: CapturedRequest = {
    method: request.method ?? "", path: request.url ?? "",
    idempotencyKey: typeof key === "string" ? key : null,
    body: parseBody(raw), receivedAt: new Date().toISOString(),
  };
  appendFileSync(CAPTURE_FILE, `${JSON.stringify(entry)}\n`);
}

function handle(request: IncomingMessage, response: ServerResponse): void {
  if (request.method === "GET" && request.url === "/__health") {
    response.writeHead(HTTP_OK).end("ok");
    return;
  }
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    record(request, Buffer.concat(chunks).toString("utf8"));
    received += 1;
    response.writeHead(HTTP_OK, { "content-type": "application/json" })
      .end(JSON.stringify({ id: `captured-${received}` }));
  });
}

mkdirSync(dirname(CAPTURE_FILE), { recursive: true });
writeFileSync(CAPTURE_FILE, "");
createServer(handle).listen(CAPTURE_PORT, CAPTURE_HOST, () => {
  console.info(JSON.stringify({ event: "capture_listening", host: CAPTURE_HOST, port: CAPTURE_PORT }));
});
