/**
 * Shared property listing card. Used on:
 *  - Homepage featured listings
 *  - /listings index
 *  - /listings/[slug] "more available properties" cross-sell
 *  - /submarkets/[slug] available properties
 *  - PropertyLandingPage (Texas keyword landing pages)
 *
 * Standardizing the card here means visual updates only happen in one place.
 */

import Link from 'next/link';
import Image from 'next/image';
import { Building2, MapPin } from 'lucide-react';
import { callForPriceText, sizeSummary,
  formatPrice, formatSqft, formatLeaseRate, transactionLabel, propertyTypeLabel,
} from '@/lib/utils';

interface PropertyCardProps {
  listing: any;
  /**
   * If true, the property type badge appears as a second pill alongside the
   * transaction type. Useful on listings/landing pages where context matters.
   * Default false (just transaction type) for cleaner cards on home/sub.
   */
  showPropertyTypeBadge?: boolean;
  /** Below sm, lay the card out as a row (photo left, facts right) so a list of them stays short. */
  compactOnPhone?: boolean;
}

export function PropertyCard({ listing, showPropertyTypeBadge = false, compactOnPhone = false }: PropertyCardProps) {
  const compact = (classes: string) => (compactOnPhone ? classes : '');
  const priceDisplay = listing.transaction_type === 'sale' && listing.sale_price
    ? formatPrice(listing.sale_price)
    : listing.lease_rate
      ? formatLeaseRate(listing.lease_rate, listing.lease_rate_basis)
      : callForPriceText(listing.transaction_type);

  const heroImage = Array.isArray(listing.images) && listing.images[0] ? listing.images[0] : null;

  return (
    <Link href={`/listings/${listing.slug}`} className={`card-luxury group block h-full ${compact('max-sm:flex')}`}>
      <div className={`image-luxury aspect-property bg-background-warm relative ${compact('max-sm:aspect-auto max-sm:min-h-32 max-sm:w-32 max-sm:shrink-0')}`}>
        {heroImage ? (
          <Image
            src={heroImage}
            alt={`${listing.title} – ${propertyTypeLabel(listing.property_type)} in ${listing.city ?? 'Texas'}, TX`}
            fill
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
            className="object-cover transition-transform duration-500 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full items-center justify-center text-foreground-subtle">
            <Building2 className="h-12 w-12" />
          </div>
        )}

        {/* Badges */}
        <div className={`absolute top-3 left-3 flex flex-col gap-2 ${compact('max-sm:left-1.5 max-sm:top-1.5 max-sm:items-start max-sm:gap-1 max-sm:[&>span]:rounded-md max-sm:[&>span]:px-1.5 max-sm:[&>span]:py-0.5 max-sm:[&>span]:text-[0.625rem] max-sm:[&>span]:leading-tight')}`}>
          {listing.status && listing.status !== 'active' && (
            <span className={`rounded-full px-3 py-1 text-caption font-semibold uppercase text-white ${
              listing.status === 'leased' ? 'bg-slate-700'
              : listing.status === 'sold' ? 'bg-red-800'
              : listing.status === 'pending' ? 'bg-orange-500'
              : 'bg-primary'
            }`}>
              {listing.status === 'leased' ? 'Leased'
                : listing.status === 'sold' ? 'Sold'
                : listing.status === 'pending' ? 'Pending'
                : listing.status}
            </span>
          )}
          {listing.transaction_type && (
            <span className="rounded-full bg-gold px-3 py-1 text-caption font-semibold text-primary uppercase">
              {transactionLabel(listing.transaction_type)}
            </span>
          )}
          {showPropertyTypeBadge && listing.property_type && (
            <span className={`rounded-full bg-white/95 px-3 py-1 text-caption font-semibold text-primary ${compact('max-sm:hidden')}`}>
              {propertyTypeLabel(listing.property_type)}
            </span>
          )}
        </div>
      </div>

      <div className={`p-6 ${compact('max-sm:min-w-0 max-sm:flex-1 max-sm:p-3')}`}>
        <p className={`mb-1 text-caption uppercase tracking-wider text-foreground-muted ${compact('max-sm:truncate')}`}>
          <MapPin className="mr-1 inline h-3 w-3" />
          {listing.city ?? 'San Antonio'}, TX
          {listing.submarket ? ` · ${listing.submarket}` : ''}
        </p>
        <h3 className={`mb-2 font-heading text-heading-sm font-semibold text-primary group-hover:text-gold transition-colors line-clamp-1 ${compact('max-sm:mb-1 max-sm:line-clamp-2 max-sm:text-base max-sm:leading-snug')}`}>
          {listing.title}
        </h3>
        {listing.headline && (
          <p className={`mb-3 text-body-sm text-foreground-muted line-clamp-2 ${compact('max-sm:hidden')}`}>{listing.headline}</p>
        )}
        <p className={`mb-3 price-tag text-xl ${compact('max-sm:mb-1 max-sm:text-lg')}`}>{priceDisplay}</p>
        <div className={`flex items-center gap-3 text-caption text-foreground-muted border-t border-border pt-3 ${compact('max-sm:flex-wrap max-sm:gap-x-2 max-sm:gap-y-0 max-sm:border-0 max-sm:pt-0 max-sm:[&>span:nth-child(n+4)]:hidden max-sm:[&>span[aria-hidden]]:hidden')}`}>
          <span>{propertyTypeLabel(listing.property_type)}</span>
          {sizeSummary(listing) && (
            <>
              <span aria-hidden="true">·</span>
              <span>{sizeSummary(listing)}</span>
            </>
          )}
          {listing.zoning && (
            <>
              <span aria-hidden="true">·</span>
              <span>Zoning {listing.zoning}</span>
            </>
          )}
        </div>
      </div>
    </Link>
  );
}
