'use client';

import * as React from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { Menu, X, Building2, Phone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Container } from '@/components/ui/Container';
import { PhoneCallText } from '@/components/marketing/PhoneCallText';

const navLinks = [
  { href: '/listings', label: 'Properties' },
  // One door for services: /owner-services is linked from the /services page (and the footer), not a second menu item.
  { href: '/services', label: 'Services' },
  { href: '/property-valuation', label: 'Valuation' },
  { href: '/insights', label: 'Insights' },
  { href: '/about', label: 'About' },
  // Contact Us is a plain nav link like the rest (owner's call — not a button). The /contact page + form existed but nothing
  // linked to it. It replaces the old highlighted Get Started button to keep the header uncrowded; /get-started stays one
  // click away from the home-page hero CTAs and the footer.
  { href: '/contact', label: 'Contact Us' },
];

interface HeaderProps {
  variant?: 'default' | 'minimal' | 'transparent';
  phone?: string;
}

export function Header({ variant = 'default', phone = '(210) 817-3443' }: HeaderProps) {
  const [isMenuOpen, setIsMenuOpen] = React.useState(false);
  const [isScrolled, setIsScrolled] = React.useState(false);
  const [isHidden, setIsHidden] = React.useState(false);
  const pathname = usePathname();
  // On the property grid the nav slides away while scrolling down (more room for the cards)
  // and returns the moment the visitor scrolls back up.
  const autoHide = pathname === '/listings';

  // Mobile menu a11y: while the full-screen overlay is open, lock body scroll
  // (it previously let the page scroll behind it) and close on Escape (there
  // was no keyboard affordance to dismiss it).
  React.useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setIsMenuOpen(false); };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [isMenuOpen]);

  React.useEffect(() => {
    let lastY = window.scrollY;
    const handleScroll = () => {
      const y = window.scrollY;
      setIsScrolled(y > 20);
      if (autoHide) {
        const delta = y - lastY;
        if (y < 120) setIsHidden(false);
        else if (delta > 6) setIsHidden(true);
        else if (delta < -6) setIsHidden(false);
      }
      lastY = y;
    };
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [autoHide]);

  const navHidden = autoHide && isHidden && !isMenuOpen;
  // Lets the page's sticky filter bar slide up into the freed space (see ListingsClient).
  React.useEffect(() => {
    document.documentElement.toggleAttribute('data-nav-hidden', navHidden);
    return () => document.documentElement.removeAttribute('data-nav-hidden');
  }, [navHidden]);

  // Owner Services sits under Services, so that item stays highlighted there.
  const isCurrent = (href: string) => pathname === href || (href === '/services' && pathname === '/owner-services');

  const isTransparent = variant === 'transparent' && !isScrolled;
  const textShadowStyle = isTransparent ? { textShadow: '0 2px 4px rgba(0,0,0,0.5)' } : {};

  return (
    <header
      data-track-section="nav"
      className={cn(
        'fixed left-0 right-0 top-0 z-50 transition-all duration-300',
        navHidden && '-translate-y-full',
        isTransparent
          ? 'bg-gradient-to-b from-black/40 to-transparent'
          : 'bg-white shadow-sm',
        variant === 'minimal' && 'bg-white shadow-sm'
      )}
    >
      <Container>
        <nav className="flex h-20 items-center justify-between">
          {/* Logo — different file per header variant so the colors read
              against the background (transparent black BG over dark hero,
              transparent white BG on solid white headers). No more pill.

              The dark-ground file is creco-logo-mark-dark.png, not
              creco-logo-dark.png: the original is a 4268x3000 canvas whose
              artwork occupies only 2397x912 in the middle, so h-14 on the
              canvas rendered a ~17px mark with an illegible tagline. The
              -mark- file is that artwork cropped to its own edges, which
              brings it to the same visual weight as the light one. */}
          <Link href="/" className="flex items-center" aria-label="CRECO - Commercial Real Estate Company home">
            <Image
              src={isTransparent ? '/images/creco-logo-mark-dark.png' : '/images/creco-logo-light.png'}
              alt="CRECO - Commercial Real Estate Company"
              width={240}
              height={64}
              className="h-14 w-auto object-contain transition-opacity"
              priority
            />
          </Link>

          {/* Desktop Navigation */}
          {/* Desktop nav. Bumped the breakpoint from lg (1024px) to xl
              (1280px) — at 7 items + the highlight CTA + phone + Schedule
              button + logo on the same row, lg was too tight and labels
              like "Free Valuation" and "Owner Services" wrapped to two
              lines. Below xl we surface the hamburger instead.
              whitespace-nowrap on every link is a belt-and-suspenders
              guarantee against text wrapping even at the narrowest xl
              widths. */}
          {variant !== 'minimal' && (
            <div className="hidden items-center gap-5 xl:flex">
              {navLinks.map((link) => (
                'isHighlight' in link && link.isHighlight ? (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={cn(
                      'flex items-center gap-1.5 px-4 py-2 rounded-full text-body-sm font-semibold transition-all whitespace-nowrap',
                      isTransparent
                        ? 'bg-gold text-primary hover:bg-gold-light'
                        : 'bg-gold/10 text-gold-dark hover:bg-gold hover:text-primary',
                      pathname === link.href && 'bg-gold text-primary'
                    )}
                  >
                    <Building2 className="h-4 w-4 shrink-0" />
                    {link.label}
                  </Link>
                ) : (
                  <Link
                    key={link.href}
                    href={link.href}
                    className={cn(
                      'relative text-body-sm font-medium transition-colors whitespace-nowrap',
                      isTransparent
                        ? 'text-white hover:text-gold-light'
                        : 'text-primary hover:text-gold',
                      isCurrent(link.href) && 'text-gold'
                    )}
                    style={textShadowStyle}
                  >
                    {link.label}
                    {isCurrent(link.href) && (
                      <span className="absolute -bottom-1 left-0 h-0.5 w-full bg-gold" />
                    )}
                  </Link>
                )
              ))}
            </div>
          )}

          {/* CTA Buttons */}
          <div className="flex items-center gap-3">
            {/* Phone — single-line display "(210) 817-3443" with the icon
                inline. The old stacked two-line layout looked cluttered next
                to Get Started; flattening reads cleaner and matches the rest
                of the header's horizontal rhythm. whitespace-nowrap keeps the
                number from wrapping at narrow desktop widths. */}
            {/* Phone + Text. Was previously a single tel: link with a
                misleading "Call/Text" label — the label promised SMS but
                tapping only offered Call. Now the label maps to reality:
                the phone-number span is the tel: link, "Text" is a
                separate sms: link right after it. Both fire distinct GA
                events (phone_call / sms_click) with surface='header'
                so we can attribute conversions per channel per surface. */}
            <div
              className="hidden sm:inline-flex"
              style={textShadowStyle}
            >
              <PhoneCallText
                variant="inline"
                tone={isTransparent ? 'dark' : 'light'}
                surface="header"
              />
            </div>

            {/* Below 640px the inline number above is hidden — it does not fit
                beside the logo and the menu button. Most pages still carry the
                MobileStickyCTA, but the pages it deliberately skips (notably
                /get-started, which also runs the minimal header) were left with
                no call affordance above the footer. This icon covers them: one
                tap, 44px target, every page and every width. */}
            <a
              href={`tel:+1${phone.replace(/\D/g, '')}`}
              aria-label={`Call CRECO at ${phone}`}
              className={cn(
                'inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors sm:hidden',
                isTransparent
                  ? 'text-white hover:bg-white/15'
                  : 'bg-gold/10 text-gold-dark hover:bg-gold hover:text-primary'
              )}
            >
              <Phone className="h-5 w-5" />
            </a>

            {/* No highlighted nav button any more: Contact Us is a plain nav link. */}

            {variant !== 'minimal' && (
              <button
                className={cn(
                  // p-2 around a 24px icon is a 40px target; p-2.5 makes it 44.
                  'ml-2 p-2.5 xl:hidden',
                  isTransparent ? 'text-white' : 'text-primary'
                )}
                onClick={() => setIsMenuOpen(!isMenuOpen)}
                aria-label={isMenuOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={isMenuOpen}
                aria-controls="mobile-menu"
              >
                {isMenuOpen ? (
                  <X className="h-6 w-6" />
                ) : (
                  <Menu className="h-6 w-6" />
                )}
              </button>
            )}
          </div>
        </nav>
      </Container>

      {/* Mobile Menu */}
      {isMenuOpen && variant !== 'minimal' && (
        /* Must scroll on its own: body scroll is locked while open, so without this
           the bottom links and Call/Text are unreachable on short screens. */
        <div id="mobile-menu" className="fixed inset-0 top-20 z-40 overflow-y-auto overscroll-contain bg-white pb-[env(safe-area-inset-bottom)] xl:hidden">
          <Container>
            <nav className="flex flex-col py-8">
              {navLinks.filter(link => !('isHighlight' in link && link.isHighlight)).map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  onClick={() => setIsMenuOpen(false)}
                  className={cn(
                    'border-b border-border py-4 text-heading font-medium text-primary transition-colors',
                    'hover:text-gold',
                    isCurrent(link.href) && 'text-gold'
                  )}
                >
                  {link.label}
                </Link>
              ))}
              {/* Team link now anchors directly into /about#team — the
                  team grid was folded into the About page, so a dedicated
                  /team route would just redirect anyway. Skips the
                  redirect hop on mobile. */}
              <Link
                href="/about#team"
                onClick={() => setIsMenuOpen(false)}
                className="border-b border-border py-4 text-heading font-medium text-primary transition-colors hover:text-gold"
              >
                Team
              </Link>

              {/* Action button stack — extra top margin clears the link
                  stack visually, space-y-3 keeps the Call + Text buttons reading
                  as a single group. */}
              <div className="mt-10 space-y-3">
                {/* The gold "Get Started" button was removed from the phone menu (owner's call); Contact Us is in the link list above. */}
                {/* Was one Call button labeled "Call/Text" but only
                    linked to tel:. Split into a real Call + Text pair
                    with distinct GA attribution so tapping "Text"
                    actually opens Messages. */}
                <PhoneCallText variant="stacked" surface="mobile_menu" />
              </div>
            </nav>
          </Container>
        </div>
      )}
    </header>
  );
}
