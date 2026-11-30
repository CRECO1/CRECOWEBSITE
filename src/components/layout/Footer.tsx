'use client';

import Link from 'next/link';
import Image from 'next/image';
import { Mail, MapPin, Facebook, Instagram } from 'lucide-react';
import { Container } from '@/components/ui/Container';
import { NewsletterSignup } from '@/components/forms/NewsletterSignup';
import { BRAND_LEGAL_NAME, BRAND_NAME, BRAND_TREC_LICENSE, CANONICAL_DESCRIPTION } from '@/lib/brand';
import { googleMapsUrl } from '@/lib/utils';
import { trackEvent } from '@/lib/analytics';
import { PhoneCallText } from '@/components/marketing/PhoneCallText';

const footerLinks = {
  properties: [
    // Point the three property types that have dedicated, SSR'd, FAQ-schema'd
    // keyword landing pages at those pages (stronger crawl target) instead of
    // the client-rendered /listings?type=X filter view. Flex + land have no
    // landing page yet, so they keep the filtered index.
    { href: '/texas-office-space-for-lease', label: 'Office Space' },
    { href: '/texas-industrial-property-for-lease', label: 'Warehouse / Industrial' },
    { href: '/listings?type=flex', label: 'Flex Space' },
    { href: '/texas-retail-space-for-lease', label: 'Retail Space' },
    { href: '/listings?type=land', label: 'Land' },
    { href: '/property-alerts', label: 'Property Alerts' },
    { href: '/compare', label: 'Compare Listings' },
  ],
  services: [
    { href: '/services/tenant-representation', label: 'Tenant Representation' },
    { href: '/landlord-representation', label: 'Landlord & Owner Representation' },
    { href: '/owner-services', label: 'Owner Services' },
    { href: '/seller-investor-representation', label: 'Sellers & Investors' },
    { href: '/services/leasing-sales', label: 'Leasing & Sales' },
    { href: '/services/investment-advisory', label: 'Investment Advisory' },
    { href: '/services/property-management', label: 'Property Management' },
    { href: '/services/development', label: 'Property Development' },
    { href: '/property-valuation', label: "What's My Property Worth?" },
    { href: '/guides', label: 'Free Guides' },
    { href: '/market-brief', label: 'Market Brief' },
    { href: '/insights', label: 'Insights' },
    { href: '/careers', label: 'Careers' },
  ],
};

// NAP is pinned in code (not read from the site_settings CMS row) so the
// footer on every page matches the schema.org entity and llms.txt exactly.
const CONTACT = {
  phone: '(210) 817-3443',
  email: 'info@crecotx.com',
  // Canonical CRECO office. Multi-line so Footer renders street + city/state on
  // separate lines via the addressLines split.
  address: '8000 Fair Oaks Pkwy, Suite 100\nFair Oaks Ranch, TX 78015',
};

export function Footer() {
  const contact = CONTACT;
  const currentYear = new Date().getFullYear();

  const addressLines = contact.address.split('\n');

  return (
    <footer data-track-section="footer" className="bg-primary text-white">
      <div className="py-10 md:py-20">
        <Container>
          <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:gap-12 lg:grid-cols-4">
            {/* Brand Column */}
            <div className="col-span-2 md:col-span-1">
              <Link href="/" className="inline-block mb-6" aria-label="CRECO home">
                <Image
                  src="/images/creco-logo.jpg"
                  alt="CRECO - Commercial Real Estate Company"
                  width={200}
                  height={60}
                  className="h-14 w-auto object-contain bg-white rounded-md p-1"
                />
              </Link>
              <p className="text-white/70 text-body-sm leading-relaxed mb-6 max-w-xs">
                {CANONICAL_DESCRIPTION}
              </p>
              <div className="flex gap-4">
                <a href="https://facebook.com/crecotx" target="_blank" rel="noopener noreferrer" aria-label="Facebook"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20 text-white/60 transition-colors hover:border-gold hover:text-gold md:h-10 md:w-10">
                  <Facebook className="h-4 w-4" />
                </a>
                <a href="https://instagram.com/crecotx" target="_blank" rel="noopener noreferrer" aria-label="Instagram"
                  className="flex h-11 w-11 items-center justify-center rounded-full border border-white/20 text-white/60 transition-colors hover:border-gold hover:text-gold md:h-10 md:w-10">
                  <Instagram className="h-4 w-4" />
                </a>
                {/* No LinkedIn company link: linkedin.com/company/crecotx is a 404 and no
                    real CRECO company page has been confirmed. Add it back once one exists. */}
              </div>

              {/* Newsletter signup — extra top margin so the social icons +
                  this block don't visually crash into each other in the brand
                  column. Heading uses the same uppercase-widest treatment as
                  the other column titles for consistent rhythm. */}
              <div className="mt-10">
                <h3 className="mb-3 text-body-sm font-semibold uppercase tracking-widest text-gold">CRECO Insights</h3>
                <NewsletterSignup />
              </div>
            </div>

      {/* prefetch={false} on the link columns below.
          Next prefetches every <Link> that scrolls into view, and this footer
          is on every page: landing anywhere pulled ~49 route payloads, about
          620 KB, before the visitor clicked anything. A footer is a directory,
          not a prediction of where someone is going — these fetch on click
          instead. The nav and in-page CTAs keep prefetching, because those
          genuinely are the likely next step. */}
            {/* Mobile tap targets: every footer link below is at least 44px
                tall on a phone (WCAG 2.5.8 / the iOS + Android guideline) via
                min-h + flex centring, which is exact regardless of font size.
                Each one resets at md:, so the desktop footer is unchanged. */}
            {/* Properties Links */}
            <div>
              <h3 className="mb-5 text-body-sm font-semibold uppercase tracking-widest text-gold">Properties</h3>
              <ul className="space-y-0 md:space-y-3">
                {footerLinks.properties.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} prefetch={false} className="flex min-h-[44px] items-center text-body-sm text-white/60 transition-colors hover:text-gold md:inline md:min-h-0">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {/* Services Links */}
            <div>
              <h3 className="mb-5 text-body-sm font-semibold uppercase tracking-widest text-gold">Services</h3>
              <ul className="space-y-0 md:space-y-3">
                {footerLinks.services.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} prefetch={false} className="flex min-h-[44px] items-center text-body-sm text-white/60 transition-colors hover:text-gold md:inline md:min-h-0">
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            {/* Contact Info */}
            <div className="col-span-2 md:col-span-1">
              <h3 className="mb-5 text-body-sm font-semibold uppercase tracking-widest text-gold">Get in Touch</h3>
              <ul className="space-y-1 md:space-y-4">
                <li>
                  {/* Call + Text — visible SMS affordance next to the
                      number. Both actions fire distinct GA events with
                      surface='footer'. Previously tel: only. Phone icon
                      is inside PhoneCallText so we don't duplicate it
                      at the li level. */}
                  <PhoneCallText
                    variant="inline"
                    tone="dark"
                    surface="footer"
                  />
                </li>
                <li>
                  {/* mailto_click event — was the only major outbound
                      conversion not tracked yet (phone_call + form
                      submits already are). With this in place we can
                      now answer "what do visitors do after they read
                      the page?" with phone, email, or form-submit. */}
                  <a
                    href={`mailto:${contact.email}`}
                    data-no-auto-track
                    onClick={() => trackEvent('mailto_click', { surface: 'footer' })}
                    className="flex min-h-[44px] items-start gap-3 py-2.5 text-body-sm text-white/60 transition-colors hover:text-gold md:min-h-0 md:py-0"
                  >
                    <Mail className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
                    {contact.email}
                  </a>
                </li>
                <li>
                  {/* The contact page + form existed but nothing linked to it. */}
                  <Link
                    href="/contact"
                    prefetch={false}
                    className="flex min-h-[44px] items-center gap-2 py-2.5 text-body-sm font-semibold text-gold transition-colors hover:text-gold-light md:min-h-0 md:py-0"
                  >
                    Contact us — send a message →
                  </Link>
                </li>
                <li>
                  <a
                    href={googleMapsUrl(contact.address)}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open ${contact.address} in Google Maps`}
                    className="flex min-h-[44px] items-start gap-3 py-2.5 text-body-sm text-white/60 transition-colors hover:text-gold md:min-h-0 md:py-0"
                  >
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gold" />
                    <span>
                      {addressLines.map((line, i) => (
                        <span key={i}>{line}{i < addressLines.length - 1 && <br />}</span>
                      ))}
                    </span>
                  </a>
                </li>
              </ul>
              <div className="mt-6 flex flex-col gap-3">
                <Link href="/get-started"
                  className="inline-flex items-center gap-2 rounded-lg border border-gold/50 px-5 py-2.5 text-body-sm font-semibold text-gold transition-all hover:bg-gold hover:text-primary">
                  Get Started
                </Link>
                <a href="https://www.fairoaksrealtygroup.com/crm/commercial"
                  target="_blank" rel="noopener noreferrer"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/20 px-5 py-2.5 text-body-sm font-semibold text-white/70 transition-all hover:border-white/40 hover:text-white">
                  Agent Login
                </a>
              </div>
            </div>
          </div>
        </Container>
      </div>

      {/* Markets band — now also carries the sister-site line at the bottom
          so the previously-separate band collapses into the same surface.
          One visual block instead of two stacked nearly-identical ones. */}
      <div className="border-t border-white/10 py-7 bg-primary/80">
        <Container>
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
            <p className="text-caption uppercase tracking-widest text-gold text-center md:text-left">San Antonio &amp; Hill Country Markets</p>
            <Link href="/markets" prefetch={false} className="inline-flex min-h-[44px] items-center text-caption text-gold/80 hover:text-gold font-semibold md:min-h-0">
              See all submarkets →
            </Link>
          </div>
          <div className="flex flex-wrap justify-center md:justify-start gap-x-5 gap-y-0 md:gap-y-2">
            {[
              { href: '/fair-oaks-ranch-commercial-real-estate', label: 'Fair Oaks Ranch' },
              { href: '/boerne-commercial-real-estate', label: 'Boerne' },
              { href: '/san-antonio-commercial-real-estate', label: 'San Antonio' },
              { href: '/submarkets', label: 'SA Submarkets' },
              { href: '/markets/stone-oak', label: 'Stone Oak' },
              { href: '/markets/northwest-san-antonio', label: 'Northwest San Antonio' },
              { href: '/markets/new-braunfels', label: 'New Braunfels' },
              { href: '/markets/bulverde-spring-branch', label: 'Bulverde & Spring Branch' },
              { href: '/8000-fair-oaks-pkwy', label: '8000 Fair Oaks Pkwy', highlight: true },
            ].map(m => (
              <Link
                key={m.href}
                href={m.href}
                prefetch={false}
                className={`inline-flex min-h-[44px] items-center text-body-sm transition-colors md:min-h-0 ${
                  m.highlight ? 'text-gold font-semibold hover:text-gold-light' : 'text-white/60 hover:text-gold'
                }`}
              >
                {m.label}
              </Link>
            ))}
          </div>

          {/* Sister site — small inline note at the foot of the Markets band
              instead of its own full-width band. Less visual weight, stays
              discoverable. */}
          <div className="mt-5 pt-4 border-t border-white/5 flex flex-wrap items-center justify-center md:justify-start gap-x-2 gap-y-1 text-center md:text-left">
            <span className="text-caption text-white/70">Looking for residential?</span>
            <a
              href="https://www.fairoaksrealtygroup.com"
              target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center text-caption font-semibold text-gold/90 transition-colors hover:text-gold-light md:min-h-0">
              Visit Fair Oaks Realty Group →
            </a>
          </div>
        </Container>
      </div>

      {/* Bottom bar — single combined strip carrying legal + disclosures +
          copyright. The previous design split these across three near-
          identical bands; this collapses them into one quieter footer
          strip with a clear two-column treatment on desktop. */}
      <div className="border-t border-white/10 py-5 bg-primary">
        <Container>
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            {/* Copyright + license */}
            <p className="text-caption text-white/70 text-center md:text-left">
              © {currentYear} {BRAND_NAME} · d/b/a of {BRAND_LEGAL_NAME}, a Licensed Texas Real Estate Brokerage · TREC #{BRAND_TREC_LICENSE}
            </p>
            {/* Disclosure + policy links */}
            <div className="flex flex-wrap items-center justify-center md:justify-end gap-x-4 gap-y-0 md:gap-y-1">
              <a
                href="/legal/IABS-CRECO.pdf"
                target="_blank" rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center text-caption text-white/50 transition-colors hover:text-gold md:min-h-0"
              >
                Brokerage Services Notice
              </a>
              <a
                href="https://www.trec.texas.gov/sites/default/files/pdf-forms/CN%201-5_0.pdf"
                target="_blank" rel="noopener noreferrer"
                className="inline-flex min-h-[44px] items-center text-caption text-white/50 transition-colors hover:text-gold md:min-h-0"
              >
                Consumer Protection
              </a>
              <Link href="/privacy" prefetch={false} className="inline-flex min-h-[44px] items-center text-caption text-white/50 transition-colors hover:text-gold md:min-h-0">
                Privacy
              </Link>
              <Link href="/terms" prefetch={false} className="inline-flex min-h-[44px] items-center text-caption text-white/50 transition-colors hover:text-gold md:min-h-0">
                Terms
              </Link>
              {/* Credit link to the studio that built the site (same owner); a real local backlink for High Ground. */}
              <a
                href="https://highgroundautomation.com/?utm_source=crecotx&utm_medium=referral&utm_campaign=footer-credit"
                className="inline-flex min-h-[44px] items-center text-caption text-white/50 transition-colors hover:text-gold md:min-h-0"
              >
                Built by High Ground Automation
              </a>
            </div>
          </div>
        </Container>
      </div>
    </footer>
  );
}
