import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('OfflineFallback component', () => {
  const filePath = resolve(__dirname, '../../components/offline/OfflineFallback.tsx');
  const content = readFileSync(filePath, 'utf-8');

  it('should be a client component', () => {
    expect(content).toContain("'use client'");
  });

  it('should import useOfflineStatus hook', () => {
    expect(content).toContain("useOfflineStatus");
  });

  it('should display offline message', () => {
    expect(content).toContain("You");
    expect(content).toContain("offline");
  });

  it('should have a Try Again button that reloads the page', () => {
    expect(content).toContain('window.location.reload()');
    expect(content).toContain('Try Again');
  });

  it('should have a Go Home link', () => {
    expect(content).toContain('Go Home');
    expect(content).toContain('href="/"');
  });

  it('should show connection restored message when back online', () => {
    expect(content).toContain('Connection restored');
    expect(content).toContain('!isOffline');
  });

  it('should show last online timestamp', () => {
    expect(content).toContain('lastOnline');
    expect(content).toContain('toLocaleTimeString');
  });
});

describe('Offline page (server wrapper)', () => {
  const pagePath = resolve(__dirname, '../../app/offline/page.tsx');
  const pageContent = readFileSync(pagePath, 'utf-8');

  it('should export force-dynamic', () => {
    expect(pageContent).toContain("dynamic = 'force-dynamic'");
  });

  it('should import OfflineFallback component', () => {
    expect(pageContent).toContain('OfflineFallback');
  });

  it('should set page title', () => {
    expect(pageContent).toContain('Offline');
  });
});
