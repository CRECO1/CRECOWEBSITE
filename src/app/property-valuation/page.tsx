import type { Metadata } from 'next';
import { DEFAULT_OG_IMAGE } from '@/lib/og';
import Link from 'next/link';
import { ArrowRight, Phone, ShieldCheck, TrendingUp, Calculator, Building2 } from 'lucide-react';
import { Header, Footer } from '@/components/layout';
import { Container } from '@/components/ui/Container';
import { CapRateTable } from '@/components/marketing/CapRateTable';
import { ValueEstimator } from '@/components/marketing/ValueEstimator';
import { PropertyValuationForm } from '@/components/forms/PropertyValuationForm';
import { BrokerTrustLine } from '@/components/marketing/BrokerCard';
import { PRIMARY_BROKER } from '@/lib/broker';
import { PhoneCallText } from '@/components/marketing/PhoneCallText';
import { TrustStrip } from '@/components/marketing/TrustStrip';
import { Testimonials } from '@/components/marketing/Testimonials';
import { jsonLd } from '@/lib/jsonLd';

import { JsonLd } from '@/components/seo/JsonLd';
import { breadcrumbList } from '@/lib/schema';
export const metadata: Metadata = {
  title: 'Commercial Property Valuation in Texas | Free Report | CRECO',
  description:
    "What's your commercial property worth? Get a free commercial real estate valuation report: a cap-rate-based value range prepared by CRECO's broker for San Antonio & the Texas Hill Country.",
  keywords: [
    'commercial property valuation texas',
    'what is my commercial property worth',
    'commercial real estate appraisal texas',
    'cap rate calculator texas',
    'texas commercial property value',
    'free commercial property valuation',
    'industrial property value texas',
    'retail property value texas',
    'office building value texas',
    'creco valuation',
  ],
  alternates: { canonical: 'https://www.crecotx.com/property-valuation' },
  openGraph: {
    images: [DEFAULT_OG_IMAGE],
    title: 'Commercial Property Valuation in Texas | Free Report | CRECO',
    description:
      'Request a cap-rate-based valuation for your Texas commercial property — industrial, retail, office, flex.',
    url: 'https://www.crecotx.com/property-valuation',
    type: 'website',
  },
};

const HOW_IT_WORKS = [
  {
    icon: Calculator,
    title: 'Tell us where to send it',
    body: "Your name, email and the property address — that's all we need. Type, size and use are optional, and if it's leased you can add the annual rent for an instant range.",
  },
  {
    icon: TrendingUp,
    title: 'See where you stand',
    body: "Leased properties get a preliminary cap-rate range. Owner-occupied, vacant and land get the value drivers for their market.",
  },
  {
    icon: Building2,
    title: 'Zack reviews it personally',
    body: "Zachary A. Stovall, CRECO's broker/owner, prepares your Broker Opinion of Value from actual comparable sales. We confirm scope and timing with you first.",
  },
];

const TRUST = [
  'Texas-licensed broker since day one — TREC #9014367',
  "Founder operates from his own commercial center at 8000 Fair Oaks Pkwy",
  'Cap rates pulled from active 2026 Texas market activity, not stale data',
  'Your inputs stay confidential — never shared, never sold',
];

// Answer-first, Texas-specific FAQ — the substantive, indexable content that
// helps this page (28% of the site's search impressions but stuck on page 3)
// rank for valuation queries, and gives AI answer engines clean pairs to cite.
const FAQS: { q: string; a: string }[] = [
  {
    q: 'How is commercial property valued?',
    a: "Most income-producing commercial real estate is valued with the income approach: divide the property's annual net operating income (NOI) by a market capitalization (“cap”) rate. If a building nets $200,000 a year and comparable properties trade at an 8% cap rate, its indicated value is $200,000 ÷ 0.08 = $2.5 million. Owner-user and special-use properties lean more on the sales-comparison or cost approaches, but for leased retail, industrial, office, and flex, the income approach drives the number.",
  },
  {
    q: 'What is a cap rate, and how does it affect value?',
    a: "A capitalization rate is the ratio of a property's annual net operating income to its price — effectively the unleveraged yield a buyer accepts. Lower cap rates mean higher prices (buyers pay more per dollar of income for lower-risk assets); higher cap rates mean lower prices. Cap rates move with interest rates, tenant credit, lease term, location, and condition, which is why the same NOI can support very different values.",
  },
  {
    q: 'What cap rates is Texas commercial real estate trading at in 2026?',
    a: "These are CRECO estimates, not figures from a third-party data service. As a rough 2026 guide for stabilized Texas assets we work with: industrial and multi-tenant retail generally around 6.5–8.5%, single-tenant net-lease depending heavily on tenant credit and remaining term, and Class B office wider at roughly 8–10.5%. Value-add, distressed, or special-use properties trade outside these bands. The tool applies these ranges by property type and submarket tier — the right cap rate for your specific asset still depends on lease structure and condition.",
  },
  {
    q: 'How accurate is an online valuation range versus a broker appraisal?',
    a: "An online range is a directional starting point — it tells you whether your asset is roughly where you think it is. It can't see your actual lease terms, tenant credit, deferred maintenance, recent comparable sales, or current buyer demand, all of which routinely move the number 10–20% either way. A full broker valuation or formal appraisal accounts for those. Use the range to ground the conversation, not to set a list price.",
  },
  {
    q: 'What information do I need to value my commercial property?',
    a: "At minimum, the property type and submarket. For an income-based estimate, your annual net operating income (NOI) gives the tightest result; if you don't have NOI handy, gross income — or square footage plus approximate rent per SF — works too. The more accurate your income figure, the tighter the range.",
  },
  {
    q: 'Does property type change how value is calculated?',
    a: "The income approach applies across industrial, retail, office, flex, and mixed-use, but each type carries different market cap rates and value drivers. Industrial value hinges on clear height, dock access, and location on distribution corridors; retail on tenant mix, co-tenancy, and traffic; office on class, submarket, and lease term. The tool applies the appropriate cap-rate band for the type you select.",
  },
  {
    q: 'How does location affect commercial property value in Texas?',
    a: "Submarket is one of the biggest value levers. The same building supports a different price in a primary submarket (strong demand, lower cap rates) than in a secondary or tertiary one. Texas metros each have their own dynamics — Class A office in Stone Oak or the Domain prices very differently from Class B space downtown. The tool asks for a submarket tier so the estimate reflects that.",
  },
  {
    q: 'How do I value commercial land?',
    a: "Land has no income to capitalize, so it is valued by the sales-comparison approach: recent sales of similar parcels, adjusted for size, zoning and entitlements, utilities, frontage and access, and how close the growth path is. Price per acre or per square foot of comparable sales is the usual yardstick. A cap rate does not apply, which is why the calculator above covers income-producing property only.",
  },
  {
    q: 'Can I look up the value of a commercial property by address?',
    a: "County appraisal districts publish an assessed value by address, but it is a tax figure, not a market price, and it often differs from what a buyer would pay. A market value comes from comparable sales and, for leased property, the income it produces. Send us the address and we will prepare a broker opinion of value from comps.",
  },
  {
    q: 'How is price per square foot used to value commercial real estate?',
    a: "Price per square foot is a quick cross-check, not a method on its own. Compare it with recent sales of similar buildings in the same submarket. It misses lease terms, tenant credit and condition, so two buildings at the same price per foot can have very different values. The income approach is the primary method for leased property, and price per square foot confirms it.",
  },
  {
    q: 'What happens after I submit my property?',
    a: "Tell us about the property and where to send it. Zachary A. Stovall, CRECO's broker/owner, reviews it and follows up personally about a Broker Opinion of Value built from comparable sales (and, if you want, a walkthrough). Timing and any fee depend on the information we need to build it out.",
  },
];

export default function PropertyValuationPage() {
  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    '@id': 'https://www.crecotx.com/property-valuation#faq',
    mainEntity: FAQS.map(f => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: { '@type': 'Answer', text: f.a },
    })),
  };
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(faqSchema) }} />
      <JsonLd data={breadcrumbList([{ name: 'Property Valuation', path: '/property-valuation' }])} />
      <Header />
      <main className="min-h-screen pt-20">
        {/* Hero */}
        <section className="bg-primary py-10 sm:py-12 text-white relative overflow-hidden">
          <div className="absolute inset-0 opacity-15"
            style={{ backgroundImage: "url('/images/sa-hero.jpg')", backgroundSize: 'cover', backgroundPosition: 'center' }} aria-hidden="true" />
          <Container className="relative z-10">
            <div className="max-w-3xl">
              <p className="overline mb-3 text-gold">Property Valuation</p>
              <h1 className="font-heading text-display-md sm:text-display-lg font-bold mb-4 sm:mb-5 leading-tight">
                What's your Texas commercial property worth?
              </h1>
              <p className="text-body-lg text-white/70 leading-relaxed mb-4 max-w-2xl">
                Leave your name, email and the property address and get a Broker Opinion of Value — real comparable sales, not a tax-roll guess.
              </p>
              <p className="mt-5 text-body text-white/80">
                Prefer to talk?{' '}
                <a href="sms:+12108173443" className="font-semibold text-gold underline-offset-4 hover:underline">Text</a>
                {' '}or{' '}
                <a href="tel:+12108173443" className="font-semibold text-gold underline-offset-4 hover:underline">call (210) 817-3443</a>
              </p>
            </div>
          </Container>
        </section>

        {/* Form + sidebar */}
        <section className="section-luxury !pt-6 sm:!pt-16 bg-background-cream">
          <Container>
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-10">
              <div className="lg:col-span-2">
                <div id="valuation-form" className="rounded-2xl bg-white shadow-card p-5 sm:p-10 scroll-mt-28">
                  <p className="overline mb-3">Your property</p>
                  <h2 className="font-heading text-heading-xl font-bold text-primary mb-2">Tell us about it.</h2>
                  <p className="text-body text-foreground-muted mb-5">
                    No financials needed. Two quick steps, then Zack takes it from there.
                  </p>
                  {/* Explicitly Zack: he prepares the BOV and valuation leads route to him. */}
                  <BrokerTrustLine broker={PRIMARY_BROKER} className="mb-8" />
                  <PropertyValuationForm />
                </div>
              </div>

              <aside className="space-y-6">
                <div className="rounded-2xl bg-primary text-white p-7">
                  <ShieldCheck className="h-8 w-8 text-gold mb-4" />
                  <h3 className="font-heading text-heading-sm font-bold mb-3">Why trust this number?</h3>
                  <ul className="space-y-2.5 text-body-sm text-white/80">
                    {TRUST.map(t => (
                      <li key={t} className="flex items-start gap-2.5">
                        <span className="mt-1.5 h-1.5 w-1.5 rounded-full bg-gold shrink-0" />
                        <span>{t}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-2xl bg-white border border-border p-7">
                  <Phone className="h-7 w-7 text-gold mb-3" />
                  <h3 className="font-heading text-heading-sm font-bold text-primary mb-2">Rather just talk?</h3>
                  <p className="text-body-sm text-foreground-muted leading-relaxed mb-3">
                    Skip the form and walk through your property with our team on the phone. We'll tell you a range in 15 minutes.
                  </p>
                  <PhoneCallText variant="inline" tone="light" surface="valuation-sidebar" />
                </div>
              </aside>
            </div>
          </Container>
        </section>

        {/* Proof signals — below the form so the form is the first thing
            an owner reaches (the valuation funnel lost most visitors before
            they touched it). */}
        <TrustStrip />

        {/* How it works */}
        <section className="section-luxury bg-white">
          <Container>
            <div className="max-w-3xl mx-auto text-center mb-12">
              <p className="overline mb-3">How it works</p>
              <h2 className="font-heading text-display-sm font-bold text-primary">A real number, not a tax-roll guess.</h2>
              <p className="mt-3 text-body text-foreground-muted">
                We don't pretend to give you a final appraisal — that takes a full broker walkthrough. But the preliminary range is calibrated against actual Texas market activity and tells you whether your asset is roughly where you think it is.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
              {HOW_IT_WORKS.map(({ icon: Icon, title, body }) => (
                <div key={title} className="rounded-xl border border-border bg-white p-7">
                  <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-lg bg-gold/10 text-gold">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="font-heading text-heading-sm font-bold text-primary mb-2">{title}</h3>
                  <p className="text-body-sm text-foreground-muted leading-relaxed">{body}</p>
                </div>
              ))}
            </div>
          </Container>
        </section>

        {/* FAQ — answer-first content mirroring the FAQPage schema (indexable +
            AI-citable), targeting commercial-property-valuation search intent. */}
        <ValueEstimator />

        <CapRateTable />

        <section className="section-luxury bg-background-cream" id="faq" aria-labelledby="val-faq-heading">
          <Container>
            <div className="max-w-3xl mx-auto">
              <p className="overline mb-3">FAQ</p>
              <h2 id="val-faq-heading" className="font-heading text-display-sm font-bold text-primary mb-8">
                Commercial property valuation in Texas — common questions
              </h2>
              <dl className="space-y-8">
                {FAQS.map((f, i) => (
                  <div key={i}>
                    <dt className="font-heading text-heading-sm font-bold text-primary mb-2">{f.q}</dt>
                    <dd className="text-body text-foreground leading-relaxed">{f.a}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </Container>
        </section>

        {/* Real client testimonials right before the final ask — the strongest
            social proof lands closest to the conversion point. Renders nothing
            if there are no featured testimonials. */}
        <Testimonials
          eyebrow="Client Stories"
          heading="Owners who trusted our read on value"
          bg="bg-white"
        />

        {/* Final CTA */}
        <section className="bg-primary py-16 text-white">
          <Container>
            <div className="max-w-2xl mx-auto text-center">
              <p className="overline mb-3 text-gold">Already thinking about selling?</p>
              <h2 className="font-heading text-display-sm sm:text-display-md font-bold mb-4">
                Get a full broker valuation — no obligation.
              </h2>
              <p className="text-body-lg text-white/70 leading-relaxed mb-8">
                The preliminary number is a starting point. A full broker valuation includes a property walkthrough, comp analysis, lease review, condition adjustments, and market-timing recommendations.
              </p>
              <div className="flex flex-wrap justify-center gap-4">
                <Link
                  href="/sell"
                  className="inline-flex items-center gap-2 rounded-lg bg-gold px-7 py-3.5 text-body-sm font-semibold text-primary hover:bg-gold-light"
                >
                  Request full broker valuation
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/owner-services"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/30 px-7 py-3.5 text-body-sm font-semibold text-white hover:bg-white/10"
                >
                  Owner services
                </Link>
              </div>
            </div>
          </Container>
        </section>
      </main>
      <Footer />
    </>
  );
}
