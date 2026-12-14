"use client";

import dynamic from "next/dynamic";
import React, { useState, type ComponentType } from "react";

function PanelErrorView({ label, onRetry }: { label: string; onRetry: () => void }): React.ReactElement {
  return (
    <div
      role="alert"
      data-testid="studio-lazy-error"
      className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300"
    >
      <p>The {label} did not load.</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 rounded bg-red-600 px-2 py-1 text-xs font-medium text-white hover:bg-red-500"
      >
        Retry
      </button>
    </div>
  );
}

// next/dynamic's pages-router fallback receives the rejected import here; the App
// Router path throws to PanelErrorBoundary instead. Both render the same UI.
function PanelLoading({ label, error, retry }: { label: string; error?: unknown; retry?: () => void }): React.ReactElement {
  if (error) return <PanelErrorView label={label} onRetry={() => retry?.()} />;
  return (
    <p role="status" aria-live="polite" data-testid="studio-lazy-loading" className="text-xs text-slate-400">
      Loading {label}…
    </p>
  );
}

class PanelErrorBoundary extends React.Component<
  { label: string; onRetry: () => void; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error): void {
    console.error(JSON.stringify({ event: "studio_lazy_panel_failed", panel: this.props.label, error: error.message }));
  }

  render(): React.ReactNode {
    return this.state.failed
      ? <PanelErrorView label={this.props.label} onRetry={this.props.onRetry} />
      : this.props.children;
  }
}

/**
 * Returns a client-only component with the loaded module's props. The dynamic
 * component is built once per panel, so a panel that has loaded opens again
 * without a loading line. React keeps a rejected import for good, so Retry
 * builds a new one.
 */
export function createLazyPanel<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
  label: string,
): ComponentType<P> {
  const build = (): ComponentType<P> =>
    dynamic<P>(loader, {
      ssr: false,
      loading: (loadingProps) => (
        <PanelLoading label={label} error={loadingProps.error} retry={loadingProps.retry} />
      ),
    });
  let current = build();

  function LazyPanel(props: P): React.ReactElement {
    const [panel, setPanel] = useState(() => ({ attempt: 0, Component: current }));
    const retry = (): void => {
      current = build();
      setPanel({ attempt: panel.attempt + 1, Component: current });
    };
    const { attempt, Component } = panel;
    return (
      <PanelErrorBoundary key={attempt} label={label} onRetry={retry}>
        <Component {...props} />
      </PanelErrorBoundary>
    );
  }
  LazyPanel.displayName = `LazyPanel(${label})`;
  return LazyPanel;
}
