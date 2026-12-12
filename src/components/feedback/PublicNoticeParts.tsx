"use client";

/**
 * EBATT-969 (F08) COPY §5 pieces extracted from FeedbackPanel (A9): the required publication
 * tick, the disabled hint and the two ref-bearing success sentences. The panel owns the request
 * state and the F01 fallbacks.
 */
import Link from "next/link";

/** A6: absolute on every host, because /features/issues 404s on branded hosts. */
const PUBLIC_LIST_BASE = "https://ebatt.ai/features/issues#";

export function PublicNoticeTick({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}): React.ReactElement {
  return (
    <div className="mb-3 border-t border-slate-800 pt-3">
      <label className="flex items-start gap-2.5 text-sm text-slate-200">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-blue-500"
        />
        <span>
          I understand a summary of this will be shown publicly on ebatt.ai, without my name or email.
        </span>
      </label>
      <p className="mb-0 ml-7 mt-1 text-xs text-slate-400">
        Leave out personal details. For a security fault, write to security@ebatt.ai instead.
      </p>
    </div>
  );
}

export function SubmitHint({
  noticeAccepted,
}: {
  noticeAccepted: boolean;
}): React.ReactElement | null {
  if (noticeAccepted) return null;
  return <p className="mt-1.5 text-center text-xs text-slate-400">Tick the box to send.</p>;
}

export function PublicNoticeSuccess({
  publicRef,
  listed,
}: {
  publicRef: string;
  listed: boolean;
}): React.ReactElement {
  return (
    <>
      <p className="text-lg font-medium text-white">
        {listed
          ? `Thank you. Your reference is ${publicRef}. It is on the public list now, marked 'Not yet reviewed'.`
          : `Thank you. Your reference is ${publicRef}. It is held for a check before it is listed.`}
      </p>
      {listed ? (
        <Link
          href={`${PUBLIC_LIST_BASE}${publicRef}`}
          className="font-semibold text-[color:var(--accent-light)] underline underline-offset-2"
        >
          See it on the list
        </Link>
      ) : null}
    </>
  );
}
