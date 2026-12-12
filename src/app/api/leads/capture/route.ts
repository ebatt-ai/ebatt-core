import { NextRequest, NextResponse } from "next/server";
import { LeadCaptureSchema } from "@/lib/lead-pipeline/schemas";
import { captureLeadAsync } from "@/lib/lead-pipeline/capture";

const CACHE_HEADERS = { "Cache-Control": "no-store" } as const;

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON payload" },
      { status: 400, headers: CACHE_HEADERS },
    );
  }

  const parsed = LeadCaptureSchema.safeParse(body);
  if (!parsed.success) {
    const messages = parsed.error.issues.map((i) => i.message);
    return NextResponse.json(
      { success: false, error: messages.join(", ") },
      { status: 400, headers: CACHE_HEADERS },
    );
  }

  // EBATT-BUGFIX-240: this route serves LeadCaptureForm, whose checkbox is consent to receive
  // the requested report only. Never a marketing opt-in, whatever `consent` the body carries.
  const result = await captureLeadAsync(parsed.data, { reportOnly: true });

  // Booleans only (#1388): integration error text stays server-side
  // (capture.ts logs ERPNext/Listmonk failures without the message, EBATT-591).
  return NextResponse.json(
    {
      success: true,
      message: "Your report is ready for download",
      pipeline: {
        erpnext: { success: result.erpnext.success },
        listmonk: { success: result.listmonk.success },
        webhook: { success: result.webhook.success },
      },
    },
    { headers: CACHE_HEADERS },
  );
}

export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    { error: "Method not allowed" },
    { status: 405, headers: CACHE_HEADERS },
  );
}
