"use client";
import { useEffect, useRef, useState } from "react";

export interface ThreadFoundAtMountInput {
  projectId: string | null;
  isLoading: boolean;
  thread: unknown | null;
}

/**
 * EBATT-957 (#3191): true only when the fetch that ran when this project's chat opened
 * found a thread. A thread created later in the same session is not a resumed conversation.
 * `null` means the first fetch has not settled yet.
 */
export function useThreadFoundAtMount({ projectId, isLoading, thread }: ThreadFoundAtMountInput): boolean | null {
  const [foundAtMount, setFoundAtMount] = useState<boolean | null>(null);
  const sawFetchRef = useRef(false);
  const projectRef = useRef<string | null>(projectId);

  useEffect(() => {
    if (projectRef.current === projectId) return;
    projectRef.current = projectId;
    sawFetchRef.current = false;
    setFoundAtMount(null);
  }, [projectId]);

  useEffect(() => {
    if (foundAtMount !== null) return;
    if (isLoading) { sawFetchRef.current = true; return; }
    if (!sawFetchRef.current) return; // the first fetch has not started yet
    setFoundAtMount(thread != null);
  }, [isLoading, thread, foundAtMount]);

  return foundAtMount;
}
