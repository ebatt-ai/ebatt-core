'use client';

import Link from 'next/link';
import { WifiOff } from 'lucide-react';
import { useOfflineStatus } from '@/hooks/useOfflineStatus';

export default function OfflineFallback() {
  const { isOffline, lastOnline } = useOfflineStatus();

  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] px-4 text-center">
      <div className="w-16 h-16 rounded-full bg-amber-500/20 flex items-center justify-center mb-6">
        <WifiOff size={32} className="text-amber-400" />
      </div>

      <h1 className="text-2xl font-bold text-white mb-3">
        You&apos;re offline
      </h1>

      <p className="text-slate-400 max-w-md mb-6">
        This page isn&apos;t available offline. Check your internet connection and try again.
      </p>

      {lastOnline && (
        <p className="text-slate-500 text-sm mb-6">
          Last online: {lastOnline.toLocaleTimeString()}
        </p>
      )}

      <div className="flex gap-3">
        <button
          onClick={() => window.location.reload()}
          className="btn-primary"
        >
          Try Again
        </button>
        <Link href="/" className="px-4 py-2 rounded-lg border border-slate-600 text-slate-300 hover:bg-slate-800 transition-colors">
          Go Home
        </Link>
      </div>

      {!isOffline && (
        <p className="text-emerald-400 text-sm mt-4">
          Connection restored — you can navigate normally.
        </p>
      )}
    </div>
  );
}
