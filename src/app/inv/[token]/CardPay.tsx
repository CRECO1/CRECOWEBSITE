'use client';

import { useEffect, useRef, useState } from 'react';

type Card = { mount: (el: HTMLElement) => void; destroy: () => void };
type Stripe = {
  elements: () => { create: (type: 'card') => Card };
  createPaymentMethod: (p: { type: 'card'; card: Card }) => Promise<{ paymentMethod?: { id: string }; error?: { message?: string } }>;
  handleNextAction: (p: { clientSecret: string }) => Promise<{ error?: { message?: string } }>;
};
type Quote = { pm: string; due: number; fee: number; total: number; last4: string; credit: boolean };
declare global { interface Window { Stripe?: (key: string) => Stripe } }

const loadStripe = () => new Promise<void>((ok, bad) => {
  if (window.Stripe) return ok();
  const s = document.createElement('script');
  s.src = 'https://js.stripe.com/v3/';
  s.onload = () => ok(); s.onerror = () => { s.remove(); bad(new Error('load')); };
  document.head.appendChild(s);
});
const usd = (cents: number) => (cents / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
const btn: React.CSSProperties = { padding: '12px 22px', borderRadius: 8, fontWeight: 700, fontSize: 15, border: '1px solid #1A1A1A', background: '#1A1A1A', color: '#C9A962', cursor: 'pointer', marginRight: 10 };

/** Two steps: enter the card, see the exact total, then confirm. */
export default function CardPay({ token, publicKey }: { token: string; publicKey: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const stripe = useRef<Stripe | null>(null);
  const card = useRef<Card | null>(null);

  useEffect(() => {
    if (!open) return;
    let gone = false;
    loadStripe().then(() => {
      if (gone || !box.current || !window.Stripe) return;
      stripe.current = window.Stripe(publicKey);
      card.current = stripe.current.elements().create('card');
      card.current.mount(box.current);
    }).catch(() => setErr('The card form could not load. Please pay by bank or check, or try again.'));
    return () => { gone = true; card.current?.destroy(); card.current = null; };
  }, [open, publicKey]);

  const post = async (payload: object) => (await fetch(`/api/inv/${token}/card`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })).json();
  const run = async (f: () => Promise<void>) => {
    setBusy(true); setErr('');
    try { await f(); } catch { setErr('Something went wrong. Please check with us before paying again.'); }
    setBusy(false);
  };
  const review = () => run(async () => {
    if (!stripe.current || !card.current) return;
    const { paymentMethod, error } = await stripe.current.createPaymentMethod({ type: 'card', card: card.current });
    if (!paymentMethod) return setErr(error?.message ?? 'Please check the card details.');
    const q = await post({ paymentMethodId: paymentMethod.id });
    if (q.error) return setErr(q.error);
    setQuote({ pm: paymentMethod.id, ...q });
  });
  const pay = () => run(async () => {
    if (!quote) return;
    const r = await post({ paymentMethodId: quote.pm, agreed: quote.total });
    if (r.action) {
      const a = await stripe.current!.handleNextAction({ clientSecret: r.action });
      if (a.error) { setQuote(null); return setErr(a.error.message ?? 'Your bank did not approve the payment.'); }
    } else if (!r.done) { setQuote(null); return setErr(r.error ?? 'Something went wrong.'); }
    setDone(true);
  });

  if (done) return <p role="status" style={{ fontWeight: 700, color: '#2e7d32' }}>Thank you! Your payment was sent. It can take a minute to show as paid.</p>;
  if (!open) return <button type="button" style={{ ...btn, background: '#fff', color: '#1A1A1A', marginBottom: 10 }} onClick={() => setOpen(true)}>Pay by card</button>;
  return (
    <div style={{ border: '1px solid #E8E5E0', borderRadius: 8, padding: 14, margin: '4px 0 12px' }}>
      <div style={{ display: quote ? 'none' : 'block', border: '1px solid #ccc', borderRadius: 6, padding: 12 }}><div ref={box} /></div>
      {quote && (
        <table style={{ width: '100%', fontSize: 14 }}><tbody>
          <tr><td>Invoice balance</td><td style={{ textAlign: 'right' }}>{usd(quote.due)}</td></tr>
          <tr><td>{quote.credit ? 'Credit card processing fee' : 'Card fee (not a credit card)'}</td><td style={{ textAlign: 'right' }}>{usd(quote.fee)}</td></tr>
          <tr><td style={{ fontWeight: 700 }}>Total on card ending {quote.last4}</td><td style={{ textAlign: 'right', fontWeight: 700 }}>{usd(quote.total)}</td></tr>
        </tbody></table>
      )}
      <div style={{ marginTop: 12 }}>
        <button type="button" disabled={busy} style={btn} onClick={quote ? pay : review}>{busy ? 'One moment…' : quote ? `Pay ${usd(quote.total)}` : 'Review total'}</button>
        <button type="button" disabled={busy} style={{ background: 'none', border: 0, color: '#9A7B2F', cursor: 'pointer' }} onClick={() => { setErr(''); if (quote) setQuote(null); else setOpen(false); }}>{quote ? 'Use another card' : 'Cancel'}</button>
      </div>
      {err && <p role="alert" style={{ color: '#b00020', fontSize: 13, marginBottom: 0 }}>{err}</p>}
    </div>
  );
}
