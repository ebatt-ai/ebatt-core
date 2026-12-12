"use client";

/**
 * EBATT-870 Sprint 5/6 — the buyer's Letter of Intent screen.
 *
 * Amendment 1 is the state machine: a choice change clears the tick, the tick is enabled only when
 * the displayed preview matches the current form, and `authorise()` posts the displayed preview's
 * own hash and choices without fetching a new preview first. A `stale_letter` reply reloads once,
 * clears the tick and never resubmits. `previewOrder` is the document-rank sequence that produced
 * the displayed preview: the route renumbers by position (`1..10`), so the chosen order cannot be
 * read back from `preview.order` and a reorder would otherwise post the identity permutation.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useSaveToProject } from "@/hooks/useSaveToProject";
import { defaultOrder } from "@/lib/quotes/letter-of-intent";
import { LetterOrderList } from "./QuoteAcceptancePanels";
import { postAuthorise, useLetterFiling } from "./letterAuthoriseFiling";

interface OrderEntry {
  rank: number;
  label: string;
}

interface LetterPreview {
  templateVersion: string;
  bodyText: string;
  bodySha256: string;
  letterDate: string;
  endDate: string;
  order: OrderEntry[];
  signatoryName: string;
  signatoryTitle: string;
  signatoryNameDefault: string;
  supplier: { company: string };
  buyer: { company: string; email: string; address: string | null; phone: string | null };
}

interface Props {
  quoteId: string;
  responseId: string | null;
}

interface Form {
  signatoryName: string;
  signatoryTitle: string;
  endDate: string;
  buyerAddress: string;
  buyerPhone: string;
}

const EMPTY_FORM: Form = { signatoryName: "", signatoryTitle: "", endDate: "", buyerAddress: "", buyerPhone: "" };
const STALE_NOTICE = "The letter has changed. Please read it again.";
function vendorSentence(supplier: string, address: string | null, phone: string | null): string {
  const hasAddress = (address ?? "") !== "";
  const hasPhone = (phone ?? "") !== "";
  if (hasAddress && hasPhone) {
    return `After the supplier agrees to clause 7, ${supplier} will receive your name, company, email, address and phone.`;
  }
  if (hasAddress) {
    return `After the supplier agrees to clause 7, ${supplier} will receive your name, company, email and address. It will not receive your phone.`;
  }
  if (hasPhone) {
    return `After the supplier agrees to clause 7, ${supplier} will receive your name, company, email and phone. It will not receive your address.`;
  }
  return `After the supplier agrees to clause 7, ${supplier} will receive your name, company and email. It will not receive your address or phone.`;
}

export default function LetterOfIntentClient({
  quoteId,
  responseId,
}: Props): React.ReactElement {
  const router = useRouter();
  const { save } = useSaveToProject();
  const filing = useLetterFiling(quoteId, save, () =>
    router.push(`/quotes/${encodeURIComponent(quoteId)}`),
  );
  const [preview, setPreview] = useState<LetterPreview | null>(null);
  const [form, setForm] = useState<Form>(EMPTY_FORM);
  const [order, setOrder] = useState<number[]>(defaultOrder);
  const [previewOrder, setPreviewOrder] = useState<number[]>([]);
  const [tick, setTick] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const sequenceRef = useRef(0);
  const initialisedRef = useRef(false);

  const load = useCallback(
    async (nextForm: Form, nextOrder: number[]): Promise<void> => {
      const sequence = ++sequenceRef.current;
      setBusy(true);
      setError(null);
      try {
        const res = await fetch(`/api/v1/quotes/${encodeURIComponent(quoteId)}/letter`, {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            ...(responseId ? { responseId } : {}),
            ...(nextForm.endDate ? { endDate: nextForm.endDate } : {}),
            order: nextOrder,
            ...(nextForm.signatoryName ? { signatoryName: nextForm.signatoryName } : {}),
            ...(nextForm.signatoryTitle ? { signatoryTitle: nextForm.signatoryTitle } : {}),
            ...(nextForm.buyerAddress ? { buyerAddress: nextForm.buyerAddress } : {}),
            ...(nextForm.buyerPhone ? { buyerPhone: nextForm.buyerPhone } : {}),
          }),
        });
        if (sequence !== sequenceRef.current) return;
        const payload = await res.json().catch(() => null);
        if (sequence !== sequenceRef.current) return;
        if (!res.ok || payload?.success !== true) {
          setError(payload?.error?.message ?? `Could not load the letter (${res.status})`);
          return;
        }
        const letter = payload.result.letter as LetterPreview;
        if (!initialisedRef.current) {
          initialisedRef.current = true;
          setForm({
            signatoryName: letter.signatoryName,
            signatoryTitle: letter.signatoryTitle,
            endDate: letter.endDate,
            buyerAddress: letter.buyer.address ?? "",
            buyerPhone: letter.buyer.phone ?? "",
          });
          setOrder(nextOrder);
        }
        setPreviewOrder(nextOrder);
        setPreview(letter);
      } catch {
        if (sequence === sequenceRef.current) setError("Could not load the letter");
      } finally {
        if (sequence === sequenceRef.current) setBusy(false);
      }
    },
    [quoteId, responseId],
  );

  useEffect(() => {
    void load(EMPTY_FORM, defaultOrder());
  }, [load]);

  const matches =
    preview !== null &&
    form.signatoryName.trim() !== "" &&
    form.signatoryTitle.trim() !== "" &&
    preview.endDate === form.endDate &&
    preview.signatoryName === form.signatoryName.trim() &&
    preview.signatoryTitle === form.signatoryTitle.trim() &&
    (preview.buyer.address ?? "") === form.buyerAddress.trim() &&
    (preview.buyer.phone ?? "") === form.buyerPhone.trim() &&
    previewOrder.join(",") === order.join(",");
  const tickEnabled = matches && !busy;
  const canAuthorise = matches && tick && !busy;

  function change(next: Partial<Form>): void {
    setTick(false);
    setNotice(null);
    setError(null);
    const updated = { ...form, ...next };
    setForm(updated);
    void load(updated, order.length > 0 ? order : defaultOrder());
  }

  function move(index: number, delta: number): void {
    const target = index + delta;
    if (target < 0 || target >= order.length) return;
    const next = [...order];
    [next[index], next[target]] = [next[target], next[index]];
    setTick(false);
    setNotice(null);
    setError(null);
    setOrder(next);
    void load(form, next);
  }

  async function authorise(): Promise<void> {
    if (!preview || !canAuthorise) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const { status, payload } = await postAuthorise(quoteId, responseId, preview, previewOrder);
      if (status === 409 && payload?.error?.details?.code === "stale_letter") {
        setTick(false);
        setNotice(STALE_NOTICE);
        await load(form, order);
        return;
      }
      if (status < 200 || status >= 300 || payload?.success !== true) {
        setError(payload?.error?.message ?? `Authorise failed (${status})`);
        return;
      }
      await filing.run(payload.result);
    } catch {
      setError("Authorise failed");
    } finally {
      setBusy(false);
    }
  }

  if (preview === null) {
    return (
      <main>
        <h1>Letter of Intent</h1>
        {busy && <p>Loading the letter…</p>}
        {error !== null && <p data-testid="letter-error">{error}</p>}
      </main>
    );
  }

  return (
    <main>
      <h1>Letter of Intent</h1>

      <label htmlFor="letter-end-date">End date</label>
      <input
        id="letter-end-date"
        type="date"
        value={form.endDate}
        onChange={(event) => change({ endDate: event.target.value })}
      />

      <label htmlFor="letter-signatory-name">Signatory name</label>
      <input
        id="letter-signatory-name"
        type="text"
        value={form.signatoryName}
        onChange={(event) => change({ signatoryName: event.target.value })}
      />

      <label htmlFor="letter-signatory-title">Signatory title</label>
      <input
        id="letter-signatory-title"
        type="text"
        value={form.signatoryTitle}
        onChange={(event) => change({ signatoryTitle: event.target.value })}
      />

      <label htmlFor="letter-buyer-address">Address</label>
      <input
        id="letter-buyer-address"
        type="text"
        value={form.buyerAddress}
        onChange={(event) => change({ buyerAddress: event.target.value })}
      />

      <label htmlFor="letter-buyer-phone">Phone</label>
      <input
        id="letter-buyer-phone"
        type="text"
        value={form.buyerPhone}
        onChange={(event) => change({ buyerPhone: event.target.value })}
      />

      <LetterOrderList entries={preview.order} busy={busy} onMove={move} />

      <pre data-testid="letter-body">{preview.bodyText}</pre>

      <label>
        <input
          type="checkbox"
          checked={tick}
          disabled={!tickEnabled}
          onChange={(event) => {
            setTick(event.target.checked);
            setNotice(null);
          }}
        />
        I confirm I have authority to issue this letter
      </label>

      <button type="button" onClick={() => void authorise()} disabled={!canAuthorise}>
        Authorise letter
      </button>

      {error !== null && <p data-testid="letter-error">{error}</p>}
      {notice !== null && <p data-testid="letter-notice">{notice}</p>}
      {filing.panel}

      <p data-testid="vendor-panel">
        {vendorSentence(preview.supplier.company, preview.buyer.address, preview.buyer.phone)}
      </p>
    </main>
  );
}
