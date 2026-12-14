import type { Metadata } from 'next';
import OfflineFallback from '@/components/offline/OfflineFallback';
import { pageMetadata } from '@/lib/seo/metadata';

export const dynamic = 'force-dynamic';

export async function generateMetadata(): Promise<Metadata> {
  return { ...(await pageMetadata({ index: false })), title: 'Offline — eBatt.ai' };
}

export default function OfflinePage() {
  return <OfflineFallback />;
}
