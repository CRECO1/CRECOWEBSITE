import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { verifyInvoiceView } from '@/lib/invoice-view-token';
import { getStripe } from '@/lib/stripe';
import { cardFeeCents, cardFeeOn } from '@/lib/card-fee';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/**
 * Card payment from the public invoice page. Without `agreed` it only quotes; with it, it charges, and only if the total
 * is still the one the payer saw. The balance and the card type come from our database and Stripe, never the browser.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const claim = verifyInvoiceView((await params).token);
  const stripe = getStripe();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!claim || !stripe || !url || !key || !cardFeeOn()) return fail('Card payment is not available.', 404);

  const body = (await req.json().catch(() => null)) as { paymentMethodId?: string; agreed?: number } | null;
  const pm = body?.paymentMethodId ?? '';
  if (!/^pm_[A-Za-z0-9]+$/.test(pm)) return fail('Please check the card details.');

  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data: inv } = await db.from('invoices')
    .select('id, invoice_number, status, total, paid_amount, credited_amount')
    .eq('id', claim.inv).is('deleted_at', null).maybeSingle();
  if (!inv || ['draft', 'void', 'paid'].includes(inv.status)) return fail('This invoice is not open for payment.');
  const due = Math.round((Number(inv.total) - Number(inv.paid_amount ?? 0) - Number(inv.credited_amount ?? 0)) * 100);
  if (!(due >= 50)) return fail('There is nothing to pay on this invoice.');

  try {
    const { card } = await stripe.paymentMethods.retrieve(pm);
    if (!card) return fail('We could not read that card.');
    const fee = cardFeeCents(due, card.funding);
    const total = due + fee;
    if (body?.agreed === undefined) return NextResponse.json({ due, fee, total, last4: card.last4, credit: card.funding === 'credit' });
    if (body.agreed !== total) return fail('The amount changed. Please start again.');

    const intent = await stripe.paymentIntents.create({
      amount: total, currency: 'usd', payment_method: pm, payment_method_types: ['card'], confirm: true, use_stripe_sdk: true,
      description: `CRECO invoice ${inv.invoice_number}`, receipt_email: claim.email,
      metadata: { kind: 'card_form', invoice_id: inv.id, invoice_number: inv.invoice_number, card_fee_cents: String(fee) },
    }, { idempotencyKey: `inv-${inv.id}-${pm}` });
    if (intent.status === 'succeeded' || intent.status === 'processing') return NextResponse.json({ done: true });
    if (intent.status === 'requires_action') return NextResponse.json({ action: intent.client_secret });
    return fail('The card was not accepted. Please try another way to pay.');
  } catch (err) {
    console.error('[invoice card payment]', err);
    return fail((err as { type?: string }).type === 'StripeCardError' ? (err as Error).message : 'The payment did not go through. Please try again.', 502);
  }
}
