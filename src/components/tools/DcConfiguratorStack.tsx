"use client";
/**
 * DcConfiguratorStack — the single-scroll DC configurator form shared by the
 * standalone DC System Configurator page and the IEEE 485 Add Charger drawer.
 * Every input — the load table AND the environment form (nominal voltage
 * included) — is visible in one scroll with no section navigation; the
 * stepper rail this replaced hid the environment step behind a pre-checked
 * rail item (2026-08-14 flatten).
 *
 * Byte-pinned strings (e2e coupling — e2e/fixtures/dcsc-gate-state.ts):
 * "Get recommendations" / "Getting recommendations…" (U+2026 ellipsis).
 * The three-way disabled gate below is the disjunction that fixture classifies.
 */
import React from "react";
import { Button } from "@/components/ui/Button";
import { DcLoadProfileTable } from "@/components/tools/DcLoadProfileTable";
import { DcEnvironmentForm } from "@/components/tools/DcEnvironmentForm";
import type { DcConfiguratorState } from "@/hooks/useDcConfiguratorState";

export interface DcConfiguratorStackProps {
  /** Full useDcConfiguratorState return — the stack is a pure pass-through. */
  state: DcConfiguratorState;
  /** Add Charger drawer only: inline sign-in hint under the button. The
   *  standalone page renders its right-panel CTA link instead — two different
   *  affordances for the same auth gate, both pre-existing. */
  showSignInHint?: boolean;
  /** Rendered inside the button block, after the recommend-error line
   *  (the standalone page's request-quotes guard message slots in here). */
  children?: React.ReactNode;
}

export function DcConfiguratorStack({
  state: s,
  showSignInHint = false,
  children,
}: DcConfiguratorStackProps): React.JSX.Element {
  const recommendDisabled =
    !s.validation.valid ||
    s.auth !== "authenticated" ||
    s.recommendStatus === "loading";

  return (
    <div className="space-y-4">
      <DcLoadProfileTable
        rows={s.form.loads}
        onChange={s.setLoads}
        onMarkContinuous={s.markContinuous}
        onAddRow={s.addLoadRow}
        onRemoveRow={s.removeLoadRow}
        loadErrors={s.validation.loadErrors}
      />
      {s.validation.formError !== null && (
        <p className="text-sm text-fault">{s.validation.formError}</p>
      )}

      <DcEnvironmentForm
        state={s.form}
        onChange={s.patchForm}
        envErrors={s.validation.envErrors}
      />

      <div className="space-y-2">
        <Button
          variant="primary"
          disabled={recommendDisabled}
          onClick={() => {
            void s.runRecommend();
          }}
        >
          {s.recommendStatus === "loading"
            ? "Getting recommendations…"
            : "Get recommendations"}
        </Button>
        {showSignInHint && s.auth === "unauthenticated" && (
          <p className="text-xs text-ink-3">
            Sign in to run the sizing recommendation.
          </p>
        )}
        {s.recommendStatus === "error" && (
          <p className="text-sm text-fault">
            {s.errorMessage ?? "Recommendation failed"}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
