export const dynamic = 'force-dynamic';

import OfflineFallback from '@/components/offline/OfflineFallback';

export const metadata = {
  title: 'Offline — eBatt.ai',
};

export default function OfflinePage() {
  return <OfflineFallback />;
}
