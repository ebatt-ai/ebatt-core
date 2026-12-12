'use client';

import { useState, useEffect, useSyncExternalStore } from 'react';

function subscribe(callback: () => void): () => void {
  window.addEventListener('online', callback);
  window.addEventListener('offline', callback);
  return () => {
    window.removeEventListener('online', callback);
    window.removeEventListener('offline', callback);
  };
}

function getSnapshot(): boolean {
  return navigator.onLine;
}

function getServerSnapshot(): boolean {
  return true; // Assume online during SSR
}

/**
 * React hook that tracks online/offline status.
 * Returns { isOffline, lastOnline }.
 */
export function useOfflineStatus(): { isOffline: boolean; lastOnline: Date | null } {
  const isOnline = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const [lastOnline, setLastOnline] = useState<Date | null>(null);

  useEffect(() => {
    if (isOnline) {
      setLastOnline(new Date());
    }
  }, [isOnline]);

  return { isOffline: !isOnline, lastOnline };
}
