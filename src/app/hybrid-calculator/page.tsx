import type { Metadata } from 'next';
import HybridCalculatorClient from './HybridCalculatorClient';
import { readUiFlag } from '@/lib/flags/ui-flag';
import { brandPageMetadata, getRequestTenantBrand } from '@/lib/tenant/brand';

export const dynamic = 'force-dynamic';

const PAGE_METADATA: Metadata = {
  title: 'Hybrid Energy Calculator | eBatt.ai',
  description:
    'Simulate hybrid power systems with solar PV, battery storage, and diesel generators. Multi-step wizard for CENTAUR energy modeling.',
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  return brandPageMetadata(PAGE_METADATA, await getRequestTenantBrand(), 'Hybrid Energy Calculator');
}

export default async function HybridCalculatorPage(): Promise<React.ReactElement> {
  const ui = await readUiFlag();
  return <HybridCalculatorClient ui={ui} />;
}
