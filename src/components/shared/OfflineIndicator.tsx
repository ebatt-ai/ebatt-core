'use client';

import { useOfflineStatus } from '@/hooks/useOfflineStatus';
import { WifiOff } from 'lucide-react';

export default function OfflineIndicator() {
  const { isOffline } = useOfflineStatus();

  if (!isOffline) return null;

  return (
    <div className="flex items-center gap-1.5 px-2 py-1 rounded-md bg-amber-500/20 text-amber-300 text-sm">
      <WifiOff size={14} />
      <span>Offline</span>
    </div>
  );
}
