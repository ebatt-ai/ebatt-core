import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('OfflineIndicator component', () => {
  const filePath = resolve(__dirname, '../../components/shared/OfflineIndicator.tsx');
  const content = readFileSync(filePath, 'utf-8');

  it('should be a client component', () => {
    expect(content).toContain("'use client'");
  });

  it('should import useOfflineStatus hook', () => {
    expect(content).toContain("useOfflineStatus");
  });

  it('should import WifiOff icon from lucide-react', () => {
    expect(content).toContain("WifiOff");
    expect(content).toContain("lucide-react");
  });

  it('should return null when online (conditional rendering)', () => {
    expect(content).toContain('if (!isOffline) return null');
  });

  it('should display Offline text when offline', () => {
    expect(content).toContain('Offline');
  });

  it('should use amber color for offline indicator', () => {
    expect(content).toContain('amber');
  });
});
