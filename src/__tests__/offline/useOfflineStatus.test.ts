// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { useOfflineStatus } from '@/hooks/useOfflineStatus';

/** Shadow jsdom's Navigator.prototype.onLine accessor (which is hard-wired to
 *  `true`) with an own property on the instance, and return a restorer.
 *  REQUIRED: dispatching an 'offline' event alone does NOT change
 *  navigator.onLine under jsdom, so a dispatch-only test would assert nothing.
 *  useSyncExternalStore re-reads getSnapshot() on notification, so the value
 *  must already have moved by the time the event fires. */
function stubOnLine(value: boolean): () => void {
  const original = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');
  Object.defineProperty(window.navigator, 'onLine', {
    configurable: true,
    get: () => value,
  });
  return () => {
    if (original) Object.defineProperty(window.navigator, 'onLine', original);
    else delete (window.navigator as unknown as Record<string, unknown>).onLine;
  };
}

describe('useOfflineStatus hook', () => {
  const filePath = resolve(__dirname, '../../hooks/useOfflineStatus.ts');
  const content = readFileSync(filePath, 'utf-8');

  it('should be a client component', () => {
    expect(content).toContain("'use client'");
  });

  it('should export useOfflineStatus function', async () => {
    const mod = await import('@/hooks/useOfflineStatus');
    expect(typeof mod.useOfflineStatus).toBe('function');
  });

  it('should use useSyncExternalStore for reactive online/offline tracking', () => {
    expect(content).toContain('useSyncExternalStore');
  });

  it('should listen to online and offline window events', () => {
    expect(content).toContain("addEventListener('online'");
    expect(content).toContain("addEventListener('offline'");
  });

  it('should clean up event listeners on unsubscribe', () => {
    expect(content).toContain("removeEventListener('online'");
    expect(content).toContain("removeEventListener('offline'");
  });

  it('should use navigator.onLine as the snapshot', () => {
    expect(content).toContain('navigator.onLine');
  });

  it('should return true for server snapshot (SSR assumes online)', () => {
    expect(content).toContain('getServerSnapshot');
  });

  it('should return isOffline and lastOnline from the hook', () => {
    expect(content).toContain('isOffline');
    expect(content).toContain('lastOnline');
  });

  it('should track lastOnline as a Date when going online', () => {
    expect(content).toContain('new Date()');
    expect(content).toContain('setLastOnline');
  });

  it('reports isOffline=false while navigator.onLine is true', () => {
    const restore = stubOnLine(true);
    try {
      const { result } = renderHook(() => useOfflineStatus());
      expect(result.current.isOffline).toBe(false);
    } finally {
      restore();
    }
  });

  it('flips isOffline to true when navigator goes offline and the offline event fires', () => {
    // Fails if the hook stops reading navigator.onLine (stays false), AND fails
    // if it stops subscribing to the 'offline' window event (never re-reads).
    const restoreOnline = stubOnLine(true);
    const { result } = renderHook(() => useOfflineStatus());
    expect(result.current.isOffline).toBe(false);
    restoreOnline();

    const restoreOffline = stubOnLine(false);
    try {
      act(() => {
        window.dispatchEvent(new Event('offline'));
      });
      expect(result.current.isOffline).toBe(true);
    } finally {
      restoreOffline();
    }
  });
});
