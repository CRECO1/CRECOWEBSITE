import Link from 'next/link';
import { ArrowRight, Building2, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * The home page's three doors: rent, buy, own. Used in the hero and the closing band so they can't drift apart.
 * Owners have three different needs, so that door opens its choices in place (<details>, no script needed).
 */
const OWNER_CHOICES = [
  { href: '/sell', label: 'Sell it', id: 'sell' },
  { href: '/landlord-representation', label: 'Lease it out', id: 'lease' },
  { href: '/property-valuation', label: 'Find out its value', id: 'value' },
];

export function HomeDoors({ placement, className }: { placement: 'hero' | 'closing'; className?: string }) {
  const door = cn(
    'flex h-16 w-full items-center justify-center gap-2 rounded-lg px-4 text-body-lg font-semibold transition-colors',
    placement === 'hero' ? 'bg-gold text-primary hover:bg-gold-light' : 'bg-primary text-white shadow-lg hover:bg-primary/90',
  );
  return (
    <div className={cn('mx-auto grid w-full max-w-3xl grid-cols-1 items-start gap-3 sm:grid-cols-3 sm:gap-4', className)}>
      <Link href="/listings?txn=lease" data-track-id={`${placement}_need_space`} className={door}>
        Find space <ArrowRight className="h-5 w-5 shrink-0" />
      </Link>
      <Link href="/listings?txn=sale" data-track-id={`${placement}_buy`} className={door}>
        Buy property <ArrowRight className="h-5 w-5 shrink-0" />
      </Link>
      <details className="group">
        <summary data-track-id={`${placement}_own_property`} className={cn(door, 'cursor-pointer list-none [&::-webkit-details-marker]:hidden')}>
          <Building2 className="h-5 w-5 shrink-0" />I own property
          <ChevronDown className="h-5 w-5 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <ul className="mt-2 overflow-hidden rounded-lg bg-white text-left shadow-lg">
          {OWNER_CHOICES.map(o => (
            <li key={o.href} className="border-b border-border last:border-0">
              <Link href={o.href} data-track-id={`${placement}_owner_${o.id}`} className="flex min-h-12 items-center justify-between px-4 text-body-sm font-semibold text-primary hover:bg-gold/10">
                {o.label} <ArrowRight className="h-4 w-4 text-gold-dark" />
              </Link>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
