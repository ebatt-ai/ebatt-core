"use client";

/**
 * Animated streaming status indicator for the AI Assistant.
 * Shows contextual feedback during tool execution and text streaming
 * to eliminate the "frozen" perception during tool call pauses.
 */

interface StreamingIndicatorProps {
  status: string | null;
  isToolActive: boolean;
}

export default function StreamingIndicator({ status, isToolActive }: StreamingIndicatorProps): React.ReactElement | null {
  if (!status) return null;

  return (
    <div className="mb-4 flex items-center gap-3 rounded-lg border border-cyan-500/20 bg-cyan-500/5 px-4 py-3">
      {/* Animated indicator */}
      <div className="relative flex-shrink-0">
        {isToolActive ? (
          // Tool execution: gear-like spinning animation
          <div className="flex items-center justify-center">
            <svg
              className="h-5 w-5 animate-spin text-cyan-400"
              xmlns="http://www.w3.org/2000/svg"
              fill="none"
              viewBox="0 0 24 24"
            >
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
          </div>
        ) : (
          // Text streaming: pulsing dot
          <span className="inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-cyan-400" />
        )}
      </div>

      {/* Status text */}
      <span className="text-sm font-medium text-cyan-300">{status}</span>

      {/* Progress bar animation for tool calls */}
      {isToolActive && (
        <div className="ml-auto h-1 w-24 overflow-hidden rounded-full bg-cyan-900/50">
          <div className="h-full w-1/3 animate-[shimmer_1.5s_ease-in-out_infinite] rounded-full bg-cyan-400/60" />
        </div>
      )}
    </div>
  );
}
