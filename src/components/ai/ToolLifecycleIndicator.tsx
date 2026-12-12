"use client";

/**
 * Tool lifecycle state machine indicator for AI Assistant.
 *
 * States: idle → submitted → thinking → tool-running(name) → streaming → complete
 *
 * EBATT-COSMIC-005 Sprint 1c: cosmic chrome update.
 *   FR-lifecycle-1: container tokens → border-rim-hair bg-bg-near/40 backdrop-blur
 *   FR-lifecycle-2: multi-step pattern for tool-running phase
 *   FR-lifecycle-3: dot tokens → bg-rim / bg-rim/15
 *   NFR-a11y-4:     aria-live="polite" added
 */

import { TOOL_DISPLAY_NAMES } from "./ToolResultCard";

type LifecyclePhase =
  | "idle"
  | "submitted"
  | "streaming"
  | { phase: "tool-running"; toolName: string };

interface ToolLifecycleIndicatorProps {
  phase: LifecyclePhase;
}

function ThinkingIcon(): React.ReactElement {
  return (
    <div className="flex items-center gap-1">
      <span className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-rim" style={{ animationDelay: "0ms" }} />
      <span className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-rim" style={{ animationDelay: "150ms" }} />
      <span className="inline-block h-1.5 w-1.5 animate-bounce rounded-full bg-rim" style={{ animationDelay: "300ms" }} />
    </div>
  );
}

function StreamingIcon(): React.ReactElement {
  return <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-rim" />;
}

export default function ToolLifecycleIndicator({ phase }: ToolLifecycleIndicatorProps): React.ReactElement | null {
  if (phase === "idle") return null;

  // FR-lifecycle-1: cosmic container tokens (color-mix for backdrop opacity)
  const containerStyle = { backgroundColor: "color-mix(in srgb, var(--bg-near) 40%, transparent)" };

  // FR-lifecycle-2: multi-step pattern for tool-running
  if (typeof phase === "object" && phase.phase === "tool-running") {
    const displayName = TOOL_DISPLAY_NAMES[phase.toolName] ?? phase.toolName;
    return (
      <div
        className="mb-4 rounded-lg border border-rim-hair backdrop-blur px-4 py-3 transition-all duration-300 ease-in-out"
        style={containerStyle}
        role="status"
        aria-label={`Running tool: ${displayName}`}
        aria-live="polite"
      >
        {/* Step row: status dot + tool display name + shimmer */}
        <div className="flex items-center gap-3">
          <span
            className="flex-shrink-0 inline-block h-2 w-2 rounded-full"
            style={{ backgroundColor: "color-mix(in srgb, var(--rim) 60%, transparent)" }}
          />
          <span className="text-sm font-medium text-rim">{displayName}</span>
          <div
            className="ml-auto h-1 w-20 overflow-hidden rounded-full"
            style={{ backgroundColor: "color-mix(in srgb, var(--rim) 15%, transparent)" }}
          >
            <div className="h-full w-1/3 animate-shimmer rounded-full bg-rim" />
          </div>
        </div>
      </div>
    );
  }

  // submitted or streaming — single-row indicator
  const isSubmitted = phase === "submitted";
  const label = isSubmitted ? "Thinking" : "Responding";
  const description = isSubmitted ? "Analyzing your request..." : "Generating response...";

  return (
    <div
      className="mb-4 flex items-center gap-3 rounded-lg border border-rim-hair backdrop-blur px-4 py-3 transition-all duration-300 ease-in-out"
      style={containerStyle}
      role="status"
      aria-label={`${label}: ${description}`}
      aria-live="polite"
    >
      <div className="flex-shrink-0">
        {isSubmitted ? <ThinkingIcon /> : <StreamingIcon />}
      </div>
      <div className="flex flex-col">
        <span className="text-sm font-medium text-rim">{label}</span>
      </div>
    </div>
  );
}
