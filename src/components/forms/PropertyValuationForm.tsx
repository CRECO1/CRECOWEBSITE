'use client';

/**
 * Property valuation form for /property-valuation — ONE screen, contact first.
 *
 *   - Name + email + the property address are the only required fields. Phone is optional.
 *   - Everything about the property (type, size, location, how it's used, rent) is optional and sits
 *     BELOW the contact fields; none of it is a step before the submit. Nothing is pre-selected, so a
 *     visitor who skips the extras doesn't send answers they never gave.
 *   - Submitting creates the lead (/api/leads, source='valuation-request': speed-to-lead task, alerts,
 *     confirmation). The payoff screen shows an instant range only when the visitor chose to give
 *     property type + annual rent, plus the promise of a same-day Broker Opinion of Value from Zack.
 *
 * History: the original asked for NOI / gross income / SF + rent first (78 visitors → 0 left contact
 * info). v2 made it two steps (property, then contact). Oct 2026: collapsed to one screen so no
 * question stands between a prospect and the submit.
 */

import { useState, useEffect } from 'react';
import { VALUATION_DISCLAIMER } from '@/lib/valuation-copy';
import { ArrowRight, CheckCircle, Loader2, TrendingUp } from 'lucide-react';
import { getRecaptchaToken } from './Recaptcha';
import { Honeypot } from './Honeypot';
import {
  CAP_RATE_BANDS, valueProperty,
  type PropertyType, type SubmarketTier, type ValuationResult,
} from '@/lib/valuation';
import { trackEvent } from '@/lib/analytics';

const PROPERTY_TYPES: { value: PropertyType; label: string }[] = [
  { value: 'retail',      label: 'Retail' },
  { value: 'industrial',  label: 'Industrial / Warehouse' },
  { value: 'office',      label: 'Office' },
  { value: 'flex',        label: 'Flex' },
  { value: 'mixed-use',   label: 'Mixed-Use' },
  { value: 'multifamily', label: 'Multifamily' },
  { value: 'land',        label: 'Land' },
];

/** Plain-language locations, mapped onto the valuation tiers. */
const LOCATIONS: { value: string; label: string; tier: SubmarketTier }[] = [
  { value: 'sa-inside',  label: 'San Antonio — inside Loop 1604', tier: 'secondary' },
  { value: 'sa-outside', label: 'San Antonio area — outside 1604', tier: 'secondary' },
  { value: 'hill',       label: 'Hill Country — Boerne, Fair Oaks Ranch, Bulverde, Comfort…', tier: 'tertiary' },
  { value: 'tx-metro',   label: 'Austin, Dallas–Fort Worth or Houston', tier: 'secondary' },
  { value: 'tx-other',   label: 'Elsewhere in Texas', tier: 'tertiary' },
];

const USAGE = [
  { value: 'leased', label: 'Leased to tenants' },
  { value: 'owner',  label: 'I occupy it' },
  { value: 'vacant', label: 'Vacant' },
  { value: 'land',   label: 'Land' },
] as const;
type Usage = typeof USAGE[number]['value'];

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const input = 'w-full rounded-lg border border-border bg-white px-3 py-2.5 text-body-sm text-primary focus:outline-none focus:border-gold-dark focus:ring-2 focus:ring-gold/30';
const labelCls = 'mb-1.5 block text-caption uppercase tracking-widest text-foreground-muted';

export function PropertyValuationForm() {
  const [done, setDone] = useState(false);

  // The person (required: name + email)
  const [leadName, setLeadName] = useState('');
  const [leadEmail, setLeadEmail] = useState('');
  const [leadPhone, setLeadPhone] = useState('');

  // The property (required: address only)
  const [address, setAddress] = useState('');
  // /property-valuation?address=… (from a /listings search that found nothing) pre-fills the
  // address. Read after mount so the page itself stays static.
  useEffect(() => {
    const a = new URLSearchParams(window.location.search).get('address');
    if (a) setAddress(a.slice(0, 200));
  }, []);

  // Optional extras — empty until the visitor picks something.
  const [propertyType, setPropertyType] = useState<PropertyType | ''>('');
  const [location, setLocation] = useState('');
  const [totalSf, setTotalSf] = useState('');
  const [usage, setUsage] = useState<Usage | ''>('');
  const [annualRent, setAnnualRent] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [leadError, setLeadError] = useState<string | null>(null);
  const [result, setResult] = useState<ValuationResult | null>(null);

  const locationInfo = LOCATIONS.find(l => l.value === location);
  const tier: SubmarketTier = locationInfo?.tier ?? 'secondary';
  const typeLabel = PROPERTY_TYPES.find(p => p.value === propertyType)?.label ?? '';
  const usageLabel = USAGE.find(u => u.value === usage)?.label ?? '';

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setLeadError(null);
    setSubmitting(true);
    try {
      // The instant range, only when the visitor volunteered leased + rent + a property type.
      const gross = usage === 'leased' && annualRent && propertyType ? Number(annualRent) : undefined;
      const r = gross && propertyType ? valueProperty({ propertyType, submarketTier: tier, grossIncome: gross }) : null;

      const fd = new FormData(e.currentTarget);
      const honeypot = (fd.get('website') as string) ?? '';
      const formRenderedAt = Number(fd.get('form_rendered_at')) || undefined;
      const recaptchaToken = await getRecaptchaToken('property_valuation');

      const summary = [
        `Address: ${address.trim()}`,
        typeLabel ? `Property type: ${typeLabel}` : null,
        locationInfo ? `Location: ${locationInfo.label}` : null,
        usageLabel ? `How it's used: ${usageLabel}` : null,
        totalSf ? `Size: ${Number(totalSf).toLocaleString()} SF` : null,
        gross ? `Annual rent collected: ${currency.format(gross)}` : null,
        r ? `\nInstant range shown: ${currency.format(r.low)} – ${currency.format(r.high)} (midpoint ${currency.format(r.midpoint)})` : null,
        r ? `Cap rate range: ${(r.capRateRange.low * 100).toFixed(2)}% – ${(r.capRateRange.high * 100).toFixed(2)}%` : null,
      ].filter(Boolean).join('\n');

      const { leadPayloadFields, identifyLead } = await import('@/lib/analytics');
      identifyLead(leadEmail, leadName.trim() || null, 'valuation-request');
      const res = await fetch('/api/leads', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: leadName.trim(),
          email: leadEmail,
          phone: leadPhone,
          message: summary,
          property_interest: address.trim(),
          source: 'valuation-request',
          recaptchaToken,
          website: honeypot,
          form_rendered_at: formRenderedAt,
          ...leadPayloadFields(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Could not submit request');
      }
      setResult(r);
      if (r) {
        trackEvent('valuation_calculated', {
          property_type: propertyType || 'unspecified', submarket_tier: tier,
          midpoint_bucket: r.midpoint >= 10_000_000 ? '10M+' : r.midpoint >= 5_000_000 ? '5M-10M' : r.midpoint >= 2_000_000 ? '2M-5M' : r.midpoint >= 1_000_000 ? '1M-2M' : r.midpoint >= 500_000 ? '500K-1M' : 'under-500K',
        });
      }
      trackEvent('valuation_lead_submitted', { property_type: propertyType || 'unspecified', location: location || 'unspecified', usage: usage || 'unspecified', has_phone: Boolean(leadPhone.trim()), got_range: Boolean(r) });
      setDone(true);
    } catch (err) {
      setLeadError((err as Error).message);
      trackEvent('valuation_lead_failed', { reason: (err as Error).message?.slice(0, 80) });
    } finally {
      setSubmitting(false);
    }
  }

  const band = propertyType ? CAP_RATE_BANDS[propertyType] : null;

  if (done) {
    return (
      <div className="space-y-5" data-lead-form="valuation" data-surface="property-valuation">

          <div className="rounded-lg border border-green-200 bg-green-50 p-5">
            <div className="flex items-start gap-3">
              <CheckCircle className="mt-0.5 h-6 w-6 shrink-0 text-green-700" />
              <div>
                <p className="font-heading text-heading-sm font-bold text-green-900">Zack has your request.</p>
                <p className="mt-1 text-body-sm text-green-800">
                  He&apos;ll prepare your Broker Opinion of Value for {address.trim()} and reach out {leadPhone.trim() ? 'by phone' : 'by email'} — usually the same business day. A confirmation is on its way to your inbox.
                </p>
              </div>
            </div>
          </div>

          {result ? (
            <div className="form-success-box space-y-4 bg-gradient-to-br from-gold/5 to-transparent">
              <div className="flex items-center gap-2"><TrendingUp className="h-5 w-5 text-gold" /><p className="overline text-gold">Your instant preliminary range</p></div>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div><p className="text-caption uppercase tracking-widest text-foreground-muted">Low</p><p className="mt-1 font-heading text-heading-md font-bold text-primary sm:text-display-sm">{currency.format(result.low)}</p></div>
                <div className="border-x border-gold/20"><p className="text-caption uppercase tracking-widest text-gold-dark">Midpoint</p><p className="mt-1 font-heading text-heading-md font-bold text-gold-dark sm:text-display-sm">{currency.format(result.midpoint)}</p></div>
                <div><p className="text-caption uppercase tracking-widest text-foreground-muted">High</p><p className="mt-1 font-heading text-heading-md font-bold text-primary sm:text-display-sm">{currency.format(result.high)}</p></div>
              </div>
              <p className="text-caption italic text-foreground-muted">{result.methodology}</p>
              <p className="text-caption text-foreground-muted">⚠️ {VALUATION_DISCLAIMER} Zack&apos;s Broker Opinion of Value replaces this with real comps.</p>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-white p-5 text-body-sm text-foreground-muted">
              <p className="font-semibold text-primary">
                {typeLabel ? `What drives value for ${typeLabel.toLowerCase()} ${usage === 'land' ? '' : 'property '}in this market` : 'What drives value in this market'}
              </p>
              <p className="mt-2">
                {usage === 'leased' && band
                  ? `Leased ${typeLabel.toLowerCase()} typically trades on its income at roughly ${(band.low * 100).toFixed(1)}–${(band.high * 100).toFixed(1)}% cap rates, adjusted for tenant credit and lease term.`
                  : usage === 'land' || propertyType === 'land'
                    ? 'Land trades on recent comparable sales — frontage, utilities, zoning and access drive the number.'
                    : usage === 'owner' || usage === 'vacant'
                      ? 'Owner-occupied and vacant buildings trade on comparable sales and what the space would lease for — Zack prices both.'
                      : 'Income properties trade on their rents and cap rates; owner-occupied, vacant and land trade on comparable sales. Zack prices all of them.'}
              </p>
            </div>
          )}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-5" data-lead-form="valuation" data-surface="property-valuation">
      <Honeypot />

      <div>
        <h3 className="font-heading text-heading-sm font-bold text-primary">Where should Zack send your valuation?</h3>
        <p className="mt-1 text-body-sm text-foreground-muted">
          Zachary A. Stovall, CRECO&apos;s broker/owner, prepares a Broker Opinion of Value from real comparable sales — usually the same business day. Free, no obligation.
        </p>
      </div>

      <label className="block">
        <span className={labelCls}>Your name *</span>
        <input type="text" name="name" required autoComplete="name" value={leadName} onChange={e => setLeadName(e.target.value)} className={input} />
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={labelCls}>Email *</span>
          <input type="email" name="email" required autoComplete="email" inputMode="email" value={leadEmail} onChange={e => setLeadEmail(e.target.value)} className={input} />
        </label>
        <label className="block">
          <span className={labelCls}>Phone (optional)</span>
          <input type="tel" name="phone" autoComplete="tel" inputMode="tel" value={leadPhone} onChange={e => setLeadPhone(e.target.value)} className={input} />
        </label>
      </div>
      <label className="block">
        <span className={labelCls}>Property address *</span>
        <input type="text" name="address" required value={address} onChange={e => setAddress(e.target.value)} autoComplete="street-address" placeholder="123 Main St, Boerne" className={input} />
      </label>

      <fieldset className="space-y-4 rounded-lg border border-border p-4">
        <legend className="px-2 text-caption font-semibold uppercase tracking-widest text-foreground-muted">Optional — helps Zack price it faster</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className={labelCls}>Property type</span>
            <select value={propertyType} onChange={e => setPropertyType(e.target.value as PropertyType | '')} className={input}>
              <option value="">Not sure / skip</option>
              {PROPERTY_TYPES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <label className="block">
            <span className={labelCls}>Size (SF)</span>
            <input type="number" inputMode="numeric" min="0" value={totalSf} onChange={e => setTotalSf(e.target.value)} placeholder="e.g. 8,000" className={input} />
          </label>
        </div>
        <label className="block">
          <span className={labelCls}>Location</span>
          <select value={location} onChange={e => setLocation(e.target.value)} className={input}>
            <option value="">Skip</option>
            {LOCATIONS.map(l => <option key={l.value} value={l.value}>{l.label}</option>)}
          </select>
        </label>
        <div>
          <span className={labelCls}>How is it used?</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="How is the property used">
            {USAGE.map(u => (
              <button key={u.value} type="button" role="radio" aria-checked={usage === u.value} onClick={() => setUsage(usage === u.value ? '' : u.value)}
                className={`min-h-[44px] rounded-lg border-2 px-3 py-2 text-body-sm font-semibold transition-colors ${usage === u.value ? 'border-gold bg-gold/5 text-primary' : 'border-border bg-white text-primary hover:border-gold/50'}`}>
                {u.label}
              </button>
            ))}
          </div>
        </div>
        {usage === 'leased' && (
          <label className="block">
            <span className={labelCls}>Annual rent you collect — with a property type, gets you an instant range</span>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted">$</span>
              <input type="number" inputMode="numeric" min="0" value={annualRent} onChange={e => setAnnualRent(e.target.value)} placeholder="e.g. 180,000" className={`${input} pl-7`} />
            </div>
          </label>
        )}
      </fieldset>

      {leadError && <p role="alert" className="text-body-sm text-destructive">{leadError}</p>}
      <button type="submit" disabled={submitting} className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-gold px-6 py-3.5 text-body font-bold text-primary shadow-sm hover:bg-gold-light disabled:opacity-60">
        {submitting ? <><Loader2 className="h-4 w-4 animate-spin" /> Sending…</> : <>Get my property value <ArrowRight className="h-4 w-4" /></>}
      </button>
      <p className="text-center text-caption text-foreground-muted">Private · never shared or sold</p>
    </form>
  );
}
