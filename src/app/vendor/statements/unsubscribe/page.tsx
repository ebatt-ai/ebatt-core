/**
 * /vendor/statements/unsubscribe — EBATT-885 Sprint 1.
 *
 * Public, session-less page behind the unsubscribe link in the monthly statement notice.
 * It never reads or writes the database and is not gated by either statements switch: the
 * link in an already-sent email must keep working. A GET only renders; the form posts to
 * the route, which is what records the opt-out.
 */
import type { Metadata } from "next";
import { isNoticeId } from "@/lib/statements/optouts";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Stop monthly statement emails — eBatt.ai",
  robots: { index: false, follow: false },
};

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const HEADING = "Stop monthly statement emails";
const CONFIRM =
  "eBatt will stop sending the monthly statement email to this address's vendor account. Your statement stays available when you sign in.";
const BUTTON = "Stop the emails";
const DONE = "The monthly statement emails have been stopped.";
const INVALID =
  "This link is not valid. Write to contact@ebatt.ai and we will stop the emails for you.";

type State = "confirm" | "done" | "invalid";

export default async function VendorStatementUnsubscribePage({
  searchParams,
}: Props): Promise<React.ReactElement> {
  const sp = await searchParams;
  const noticeId = typeof sp.n === "string" && isNoticeId(sp.n) ? sp.n : null;
  const state: State =
    sp.done === "1" ? "done" : sp.invalid === "1" ? "invalid" : noticeId ? "confirm" : "invalid";

  return (
    <main>
      <h1>{HEADING}</h1>
      {state === "confirm" && noticeId && (
        <>
          <p>{CONFIRM}</p>
          <form method="post" action="/api/v1/vendor/statements/unsubscribe">
            <input type="hidden" name="n" value={noticeId} />
            <button type="submit">{BUTTON}</button>
          </form>
        </>
      )}
      {state === "done" && <p>{DONE}</p>}
      {state === "invalid" && <p>{INVALID}</p>}
    </main>
  );
}
