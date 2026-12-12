"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useId,
  useRef,
  type ReactNode,
  type KeyboardEvent,
} from "react";

interface TabsContextValue {
  value: string;
  onChange: (next: string) => void;
  groupId: string;
  panelMode: boolean;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext(): TabsContextValue {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error("<Tab> must be used inside <Tabs>");
  return ctx;
}

export interface TabsProps {
  value: string;
  onChange: (next: string) => void;
  children: ReactNode;
  "aria-label"?: string;
  panelMode?: boolean;
  className?: string;
}

export interface TabProps {
  id: string;
  testId?: string;
  children: ReactNode;
  disabled?: boolean;
}

/** The provider every tab, tablist and panel reads its selection and id prefix from. */
export function TabsProvider({
  value,
  onChange,
  panelMode = false,
  children,
}: Omit<TabsProps, "className" | "aria-label">) {
  const groupId = useId();
  return (
    <TabsContext.Provider value={{ value, onChange, groupId, panelMode }}>
      {children}
    </TabsContext.Provider>
  );
}

export interface TabListProps {
  children: ReactNode;
  "aria-label"?: string;
  className?: string;
}

/**
 * The WAI-ARIA tablist: roving selection with ArrowLeft/ArrowRight (wrapping) and Home/End, which
 * also move focus. Disabled tabs are skipped.
 */
export function TabList({ children, "aria-label": ariaLabel, className }: TabListProps) {
  const { value, onChange } = useTabsContext();
  const containerRef = useRef<HTMLDivElement>(null);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
      if (!keys.includes(event.key)) return;

      const tabs = Array.from(
        containerRef.current?.querySelectorAll<HTMLButtonElement>(
          '[role="tab"]:not([disabled])',
        ) ?? [],
      );
      if (tabs.length === 0) return;

      const activeIndex = tabs.findIndex(
        (tab) => tab.getAttribute("data-tab-id") === value,
      );
      const nextIndex =
        event.key === "Home"
          ? 0
          : event.key === "End"
            ? tabs.length - 1
            : (activeIndex + (event.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
      const nextTab = tabs[nextIndex];
      if (!nextTab) return;
      event.preventDefault();
      nextTab.focus();
      const tabId = nextTab.getAttribute("data-tab-id");
      if (tabId) onChange(tabId);
    },
    [onChange, value],
  );

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={["flex gap-0 border-b border-rim-hair", className].filter(Boolean).join(" ")}
    >
      {children}
    </div>
  );
}

/** Backward-compatible wrapper: the shipped provider → tablist → tabs tree. */
export function Tabs({
  value,
  onChange,
  children,
  "aria-label": ariaLabel,
  panelMode,
  className,
}: TabsProps) {
  return (
    <TabsProvider value={value} onChange={onChange} panelMode={panelMode}>
      <TabList aria-label={ariaLabel} className={className}>
        {children}
      </TabList>
    </TabsProvider>
  );
}

export function Tab({ id, testId, children, disabled = false }: TabProps) {
  const { value, onChange, groupId, panelMode } = useTabsContext();
  const isActive = value === id;

  return (
    <button
      type="button"
      role="tab"
      id={`${groupId}-tab-${id}`}
      aria-controls={panelMode ? `${groupId}-panel-${id}` : undefined}
      data-testid={testId}
      data-tab-id={id}
      aria-pressed={isActive}
      aria-selected={isActive}
      tabIndex={isActive && !disabled ? 0 : -1}
      disabled={disabled}
      onClick={() => !disabled && onChange(id)}
      className={[
        "ui-button shrink-0 whitespace-nowrap min-h-[44px] px-4 py-2 text-sm font-medium border-b-2 transition-colors",
        isActive
          ? "border-rim text-rim"
          : "border-transparent text-ink-2 hover:text-ink",
        disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {children}
    </button>
  );
}

export interface TabPanelProps {
  id: string;
  children: ReactNode;
  className?: string;
}

/**
 * A panel an active tab controls. Inactive panels stay mounted and carry the `hidden` attribute,
 * so their component state (a typed draft, a dirty form) survives a tab switch. No display utility
 * may be added on this element: it would outrank the `hidden` attribute's UA rule.
 */
export function TabPanel({ id, children, className }: TabPanelProps) {
  const { value, groupId } = useTabsContext();
  return (
    <div
      role="tabpanel"
      id={`${groupId}-panel-${id}`}
      aria-labelledby={`${groupId}-tab-${id}`}
      hidden={value !== id}
      className={className}
    >
      {children}
    </div>
  );
}
