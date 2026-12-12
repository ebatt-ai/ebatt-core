'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

const RELOAD_GUARD_KEY = 'ebatt-chunk-reload';
const RELOAD_GUARD_TTL_MS = 5000;

function isChunkLoadError(error: Error): boolean {
  return (
    error.name === 'ChunkLoadError' ||
    error.message?.includes('Loading chunk') ||
    error.message?.includes('Failed to fetch dynamically imported module')
  );
}

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname();
  const isAiChat = pathname === '/ai-assistant';

  useEffect(() => {
    const timer = setTimeout(() => {
      sessionStorage.removeItem(RELOAD_GUARD_KEY);
    }, RELOAD_GUARD_TTL_MS);
    return () => clearTimeout(timer);
  }, []);

  // Auto-reload once for ChunkLoadError (stale deployment cache)
  if (isChunkLoadError(error)) {
    if (typeof window !== 'undefined' && !sessionStorage.getItem(RELOAD_GUARD_KEY)) {
      sessionStorage.setItem(RELOAD_GUARD_KEY, '1');
      window.location.reload();
      return null;
    }
  }

  return (
    <div className="flex items-center justify-center min-h-[60vh] p-4">
      <div className="max-w-md w-full text-center space-y-6">
        <div className="space-y-2">
          <h1 className="text-2xl font-bold text-white">Something went wrong</h1>
          <p className="text-slate-400 text-sm">
            {isChunkLoadError(error)
              ? 'A new version of eBatt.ai is available. Please reload the page.'
              : 'An unexpected error occurred. Please try again.'}
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          <button
            onClick={reset}
            className="px-6 py-2.5 bg-blue-600 hover:bg-blue-500 text-white font-medium rounded-lg transition-colors"
          >
            Try Again
          </button>
          <button
            onClick={() => window.location.reload()}
            className="px-6 py-2.5 bg-slate-700 hover:bg-slate-600 text-white font-medium rounded-lg transition-colors"
          >
            Reload Page
          </button>
          {isAiChat && (
            <button
              onClick={() => { window.location.href = '/ai-assistant?clear=1'; }}
              className="px-6 py-2.5 bg-amber-600 hover:bg-amber-500 text-white font-medium rounded-lg transition-colors"
            >
              Clear Chat
            </button>
          )}
        </div>

        {error.digest && (
          <details className="text-left">
            <summary className="text-slate-500 text-xs cursor-pointer hover:text-slate-400">
              Error details
            </summary>
            <pre className="mt-2 text-xs text-slate-500 bg-slate-900 rounded p-3 overflow-x-auto">
              {error.digest}
            </pre>
          </details>
        )}
      </div>
    </div>
  );
}
