import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { resolve } from 'path';

describe('ServiceWorkerRegistration component', () => {
  const filePath = resolve(__dirname, '../../components/shared/ServiceWorkerRegistration.tsx');
  const content = readFileSync(filePath, 'utf-8');

  it('should be a client component', () => {
    expect(content).toContain("'use client'");
  });

  it('should check for serviceWorker support before registering', () => {
    expect(content).toContain("'serviceWorker' in navigator");
  });

  it('should register /sw.js', () => {
    expect(content).toContain("register('/sw.js')");
  });

  it('should handle registration errors', () => {
    expect(content).toContain('.catch');
  });

  it('should return null (no visible UI)', () => {
    expect(content).toContain('return null');
  });

  it('should use useEffect for registration', () => {
    expect(content).toContain('useEffect');
  });
});

describe('layout.tsx integration', () => {
  const layoutPath = resolve(__dirname, '../../app/layout.tsx');
  const layoutContent = readFileSync(layoutPath, 'utf-8');

  it('should import ServiceWorkerRegistration', () => {
    expect(layoutContent).toContain('ServiceWorkerRegistration');
  });

  it('should render ServiceWorkerRegistration in the body', () => {
    expect(layoutContent).toContain('<ServiceWorkerRegistration />');
  });
});
