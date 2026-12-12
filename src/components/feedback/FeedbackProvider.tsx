"use client";

/**
 * React Context for feedback panel open/close state.
 * Placed in root layout to allow any component to trigger the panel.
 */
import { createContext, useContext, useState, useCallback } from "react";
import type { FeedbackType } from "@/lib/feedback/schemas";

interface FeedbackContextValue {
  isOpen: boolean;
  defaultType: FeedbackType;
  defaultTitle: string;
  open: (type?: FeedbackType, title?: string) => void;
  close: () => void;
}

const FeedbackContext = createContext<FeedbackContextValue>({
  isOpen: false,
  defaultType: "bug",
  defaultTitle: "",
  open: () => {},
  close: () => {},
});

export function useFeedback(): FeedbackContextValue {
  return useContext(FeedbackContext);
}

export function FeedbackProvider({ children }: { children: React.ReactNode }): React.ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  const [defaultType, setDefaultType] = useState<FeedbackType>("bug");
  const [defaultTitle, setDefaultTitle] = useState("");

  const open = useCallback((type?: FeedbackType, title?: string) => {
    if (type) setDefaultType(type);
    setDefaultTitle(title ?? "");
    setIsOpen(true);
  }, []);

  const close = useCallback(() => {
    setIsOpen(false);
  }, []);

  return (
    <FeedbackContext.Provider value={{ isOpen, defaultType, defaultTitle, open, close }}>
      {children}
    </FeedbackContext.Provider>
  );
}
