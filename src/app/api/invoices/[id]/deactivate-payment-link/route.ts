import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';
import { deactivateInvoicePaymentLinks, isStripeConfigured } from '@/lib/stripe';

/**
 * POST /api/invoices/[id]/deactivate-payment-link
 *
 * Turns off the invoice's Stripe Payment Link(s) and clears the stored address. Safe to repeat, and safe on an
 * invoice that never had a link. Called when an invoice is paid in full, voided or moved to trash.
 *
 * If Stripe cannot be reached or refuses, the address stays on the invoice and this answers 502: the link may
 * still take money, so the person has to be told.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;

  // Admin-only: match the sibling invoice routes. requireAdmin() returns a
  // session-scoped, RLS-honoring client plus the admin_users allowlist check.
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  const { supabase } = auth;

  const { data: invoice, error } = await supabase
    .from('invoices')
    .select('stripe_payment_link_url')
    .eq('id', id)
    .single();
  if (error || !invoice) {
    return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  }

  const url: string | null = invoice.stripe_payment_link_url;
  let turnedOff = 0;
  try {
    if (url || isStripeConfigured()) turnedOff = await deactivateInvoicePaymentLinks(id, url);
  } catch (err) {
    console.error('Stripe payment link deactivation failed:', err);
    return NextResponse.json({ error: 'Could not turn off the payment link' }, { status: 502 });
  }

  if (url) {
    const { error: clearErr } = await supabase.from('invoices').update({ stripe_payment_link_url: null }).eq('id', id);
    if (clearErr) console.error('Payment link is off but its address was not cleared:', clearErr.message);
  }

  return NextResponse.json({ ok: true, turnedOff });
}
