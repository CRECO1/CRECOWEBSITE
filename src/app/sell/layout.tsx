import type { Metadata } from 'next';
import { DEFAULT_OG_IMAGE } from '@/lib/og';

/**
 * The /sell page is a client component and can't export metadata itself, and it
 * had no sibling layout — so it inherited the generic homepage <title>. That's
 * why it ranked ~page 6 for seller intent despite ~280 monthly impressions.
 * This gives it a title + description actually targeting "sell commercial
 * property in Texas" / disposition.
 */
export const metadata: Metadata = {
  title: 'Sell Commercial Property in San Antonio & Texas | CRECO',
  description:
    'Sell your commercial property in San Antonio or the Hill Country. Broker opinion of value, targeted marketing and negotiation. Call (210) 817-3443.',
  keywords: [
    'sell commercial property texas',
    'sell my commercial building texas',
    'commercial real estate disposition texas',
    'list commercial property for sale',
    'texas commercial real estate broker sell',
    'sell industrial property texas',
    'sell retail property texas',
    'sell office building texas',
    '1031 exchange texas commercial',
    'commercial property seller representation',
  ],
  alternates: { canonical: 'https://www.crecotx.com/sell' },
  openGraph: {
    images: [DEFAULT_OG_IMAGE],
    title: 'Sell Commercial Property in San Antonio & Texas | CRECO',
    description:
      'Full-service disposition brokerage for Texas commercial real estate — broker valuation, targeted marketing, negotiation, and 1031 support. Retail, industrial, office, and investment assets statewide.',
    url: 'https://www.crecotx.com/sell',
    type: 'website',
  },
};

export default function SellLayout({ children }: { children: React.ReactNode }) {
  return children;
}
