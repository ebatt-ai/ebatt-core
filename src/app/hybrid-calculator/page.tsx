import type { Metadata } from 'next';
import HybridCalculatorClient from './HybridCalculatorClient';
import { readUiFlag } from '@/lib/flags/ui-flag';
import { brandPageMetadata, getRequestTenantBrand } from '@/lib/tenant/brand';
import { pageMetadata } from '@/lib/seo/metadata';
import JsonLd from '@/components/seo/JsonLd';
import {
  breadcrumbJsonLd,
  organizationJsonLd,
  softwareApplicationJsonLd,
  structuredDataGraph,
  websiteJsonLd,
} from '@/lib/seo/schema';

export const dynamic = 'force-dynamic';

const PAGE_DESCRIPTION =
  'Simulate hybrid power systems with solar PV, battery storage, and diesel generators. Multi-step wizard for CENTAUR energy modeling.';

const PAGE_METADATA: Metadata = {
  title: 'Hybrid Energy Calculator | eBatt.ai',
  description: PAGE_DESCRIPTION,
};

// BS_S2 (EBATT-895): "<short title> | <site name>" on a site with brandedHome; unchanged elsewhere.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getRequestTenantBrand();
  const page = { ...PAGE_METADATA, ...(await pageMetadata({ path: '/hybrid-calculator' })) };
  return brandPageMetadata(page, brand, 'Hybrid Energy Calculator');
}

const JSON_LD = structuredDataGraph([
  organizationJsonLd(),
  websiteJsonLd(),
  breadcrumbJsonLd([
    { name: 'Home', path: '/' },
    { name: 'Tools', path: '/tools' },
    { name: 'Hybrid Energy Calculator', path: '/hybrid-calculator' },
  ]),
  softwareApplicationJsonLd({
    path: '/hybrid-calculator',
    name: 'Hybrid Energy Calculator',
    description: PAGE_DESCRIPTION,
  }),
]);

export default async function HybridCalculatorPage(): Promise<React.ReactElement> {
  const ui = await readUiFlag();
  return (
    <>
      <JsonLd data={JSON_LD} />
      <HybridCalculatorClient ui={ui} />
    </>
  );
}
