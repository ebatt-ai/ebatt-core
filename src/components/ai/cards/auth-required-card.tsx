"use client";

import React from "react";
import Link from "next/link";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { Pill } from "@/components/ui/Pill";
import type { AuthRequiredResult } from "@/lib/ai/tools/auth-required";

/** Neutral screen-reader label when no tool name is known for the sign-in card (#2311). */
export const SIGN_IN_REQUIRED_LABEL = "Sign-in required";

/**
 * Sign-in card for the unauthenticated resume path (EBATT-277 Sprint 2, #241).
 *
 * Rendered when any tool returns the structured `authRequired` signal
 * (Sprint 1, src/lib/ai/tools/auth-required.ts), including the #2300
 * `explainUnavailableTool` stub. This is informational — not an error — so it
 * uses the shell's "warn" status, never "fault". Pure React + next/link
 * (already used in vendor-match-cards), so it is Workers/RSC-safe.
 *
 * `toolLabel` is the screen-reader name of the tool that needed a session,
 * resolved by `getToolCard` (#2311); it is the shell's `sr-only` text only.
 */
export function AuthRequiredCard({
  data,
  toolLabel = SIGN_IN_REQUIRED_LABEL,
}: {
  data: AuthRequiredResult;
  toolLabel?: string;
}): React.ReactElement {
  return (
    <ToolCardShell
      toolName={toolLabel}
      status="warn"
      testIdPrefix="auth-required-card"
    >
      <div className="mb-3 flex items-center gap-2">
        <Pill status="warn" label="SIGN IN" />
        <span className="font-display text-sm text-ink-bright">
          Sign in to continue
        </span>
      </div>
      <p className="text-sm text-ink leading-relaxed">{data.message}</p>
      <div className="mt-3">
        <Link
          href={data.signInUrl}
          className="text-sm text-rim underline underline-offset-2 hover:opacity-80"
        >
          Sign in or create an account
        </Link>
      </div>
    </ToolCardShell>
  );
}
