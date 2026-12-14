"use client";

/**
 * SignupGateModal — EBATT-216 Sprint 5, migrated to <Modal> primitive (EBATT-COSMIC-005 Sprint 3f).
 *
 * Overlay modal shown when an anonymous visitor attempts a session-gated
 * action (e.g. save a deliverable to the project doc-register). The modal
 * is stateless: the parent is responsible for calling `setDraft(messages)`
 * from `useChatDraft` BEFORE opening the modal. The modal only renders the
 * signup/login CTAs and a close handler.
 *
 * ESC, outside-click, focus-trap, scroll-lock, and the × button are all
 * delegated to the <Modal> primitive from EBATT-COSMIC-001.
 */
import Link from "next/link";
import { Modal } from "@/components/ui/Modal";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  /** Path the signup/login flow should return to. Defaults to /ai-assistant. */
  returnPath?: string;
}

export default function SignupGateModal({
  isOpen,
  onClose,
  returnPath = "/ai-assistant",
}: Props) {
  const ret = encodeURIComponent(returnPath);

  return (
    <Modal open={isOpen} onClose={onClose} title="Sign up to save your work">
      <p className="mb-5 text-sm text-[--ink-2]">
        Create a free account to keep your AI conversation and save deliverables to a project.
        Your draft stays in this browser tab. After you confirm your email, open the Assistant in this tab to carry on.
      </p>

      <div className="flex flex-col gap-2 sm:flex-row">
        <Link
          href={`/auth/signup?returnTo=${ret}`}
          className="flex-1 inline-flex items-center justify-center rounded-sm font-sans transition-colors min-h-[44px] px-4 py-2 text-base focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 cursor-pointer bg-rim text-ink-bright hover:bg-rim-deep focus-visible:bg-rim-deep"
        >
          Create free account
        </Link>
        <Link
          href={`/auth/login?returnTo=${ret}`}
          className="flex-1 inline-flex items-center justify-center rounded-sm font-sans transition-colors min-h-[44px] px-4 py-2 text-base focus-visible:ring-2 focus-visible:ring-rim focus-visible:ring-offset-2 cursor-pointer bg-transparent text-ink hover:bg-surface focus-visible:bg-surface"
        >
          Log in
        </Link>
      </div>
    </Modal>
  );
}
