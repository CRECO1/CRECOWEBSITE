import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { getStripe } from '@/lib/stripe';
import { alertPayment } from '@/lib/payment-alert';
import { replaceFailedPaymentLink } from '@/lib/payment-link-sync';

/**
 * POST /api/stripe/webhook
 *
 * Stripe → CRECO inbound webhook. Verifies the signature, then handles the
 * relevant event types and flips invoices to Paid (or back if a payment
 * fails after the fact).
 *
 * IMPORTANT: this route reads the raw request body to verify the signature.
 * Next.js Route Handlers preserve the raw body when we use req.text(); do
 * NOT call req.json() first or the verification will fail.
 *
 * Auth: by signature only — no bearer header, no user session. Stripe is
 * the only legitimate caller; if the signature check fails, we return 400
 * and the request is rejected before any DB write.
 *
 * RLS bypass: like the reminders cron, the webhook uses
 * SUPABASE_SERVICE_ROLE_KEY (server-only) because it acts as a system
 * process, not an authenticated user.
 *
 * Settlement timing note: for ACH (us_bank_account), `checkout.session.
 * completed` fires when the customer authorizes the debit, NOT when the
 * money settles 3-5 days later. We mark the invoice Paid optimistically
 * on completion. If the ACH later fails, Stripe fires `charge.failed` and
 * we revert. Most ACH transactions succeed, so optimistic UX is the right
 * default for invoicing.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const usd = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function svcSupabase() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Supabase service role not configured');
  }
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: { persistSession: false } },
  );
}

export async function POST(req: NextRequest) {
  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json({ error: 'Stripe is not configured' }, { status: 503 });
  }
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json({ error: 'STRIPE_WEBHOOK_SECRET not configured' }, { status: 503 });
  }

  const signature = req.headers.get('stripe-signature');
  if (!signature) {
    return NextResponse.json({ error: 'Missing stripe-signature header' }, { status: 400 });
  }

  // Raw body — must NOT be parsed by req.json() before signature verification
  const rawBody = await req.text();

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown';
    console.error('Stripe webhook signature verification failed:', msg);
    return NextResponse.json({ error: 'Signature verification failed' }, { status: 400 });
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        await handleCheckoutCompleted(event.data.object as Stripe.Checkout.Session);
        break;
      }
      // The bank transfer settled (a few business days after checkout.session.completed).
      case 'checkout.session.async_payment_succeeded': {
        await handleBankCleared(event.data.object as Stripe.Checkout.Session);
        break;
      }
      // A bank account that never gets verified fails without ever making a charge.
      case 'checkout.session.async_payment_failed': {
        await handleUnchargedFailure(event.data.object as Stripe.Checkout.Session);
        break;
      }
      case 'charge.failed':
      case 'charge.refunded':
      case 'charge.dispute.created': {
        await handleChargeIssue(event.data.object as Stripe.Charge, event.type);
        break;
      }
      // ACH-specific: when the ACH debit completes (3-5 days after
      // checkout.session.completed), Stripe fires `payment_intent.succeeded`
      // again with a different status. We've already marked the invoice
      // Paid on the initial completion event, so this is a no-op. Listed
      // here so the user knows it's expected (and doesn't trigger an
      // "unknown event" warning in logs).
      case 'payment_intent.succeeded': {
        // Only the invoice page's card form. Payment Links are recorded from checkout.session.completed above.
        const pi = event.data.object as Stripe.PaymentIntent;
        if (pi.metadata?.kind === 'card_form') await handleCardPayment(pi);
        break;
      }
      case 'payment_intent.payment_failed':
        break;
      default:
        // Unhandled events are fine — Stripe sends many we don't care about
        break;
    }
    return NextResponse.json({ received: true });
  } catch (err) {
    // 500 prompts Stripe to retry, which is what we want if our DB was
    // temporarily unreachable. The webhook is idempotent by design (we
    // check status before re-applying), so retries are safe.
    console.error('Webhook handler error:', err);
    return NextResponse.json({ error: 'Handler error' }, { status: 500 });
  }
}

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  const invoiceId = session.metadata?.invoice_id;
  if (!invoiceId) {
    console.warn('checkout.session.completed missing metadata.invoice_id', session.id);
    return;
  }

  const supabase = svcSupabase();

  // Idempotency — if already paid, do nothing. Stripe retries failed
  // webhook deliveries up to 3 days, so we may see this event multiple
  // times for the same checkout.
  const { data: invoice } = await supabase
    .from('invoices')
    .select('id, status, workspace_id, invoice_number, client_name')
    .eq('id', invoiceId)
    .single();
  if (!invoice) {
    console.warn('Webhook: invoice not found', invoiceId);
    return;
  }
  if (invoice.status === 'void') { // never record a payment against a voided invoice, but someone has to refund it
    await alertPayment(`Payment on a VOID invoice ${invoice.invoice_number}`, [`${usd((session.amount_total ?? 0) / 100)} was paid on a void invoice. It was not recorded. Check Stripe and refund if needed.`], invoiceId);
    return;
  }

  // Idempotency — Stripe retries the same session for up to 3 days. Each ledger
  // row is tagged with the session id; skip if we've already recorded it.
  const notesStr = `Stripe checkout ${session.id}`;
  const { data: existingPayment } = await supabase
    .from('invoice_payments')
    .select('id')
    .eq('invoice_id', invoiceId)
    .eq('notes', notesStr)
    .maybeSingle();
  if (existingPayment) return;

  // Stripe gives amount_total in cents
  const paidAmount = (session.amount_total ?? 0) / 100;
  if (!(paidAmount > 0)) { console.warn('Webhook: non-positive amount for', invoiceId); return; }

  // Detect payment method — Stripe's session has payment_method_types but
  // not always the chosen method. We resolve via the linked payment_intent
  // when we can; otherwise label as "Stripe" generically.
  let paidMethod = 'Stripe';
  try {
    if (session.payment_intent && typeof session.payment_intent === 'string') {
      const stripe = getStripe();
      if (stripe) {
        const pi = await stripe.paymentIntents.retrieve(session.payment_intent);
        const charges = pi.latest_charge ? [pi.latest_charge] : [];
        const chargeId = typeof charges[0] === 'string' ? charges[0] : charges[0]?.id;
        if (chargeId) {
          const charge = await stripe.charges.retrieve(chargeId);
          const method = charge.payment_method_details?.type;
          if (method === 'us_bank_account') paidMethod = 'Stripe (ACH)';
          else if (method === 'card') paidMethod = 'Stripe (Card)';
          else if (method) paidMethod = `Stripe (${method})`;
        }
      }
    }
  } catch (err) {
    console.warn('Could not resolve payment method, defaulting to "Stripe":', err);
  }

  // Record the payment in the ledger — the recalc trigger derives the invoice's
  // paid_amount / paid_at / paid_method / status (partial vs paid). This keeps
  // Stripe consistent with the manual + Plaid paths and the statements view, and
  // stops a later ledger event from silently reverting the Stripe payment.
  const { error: payErr } = await supabase
    .from('invoice_payments')
    .insert({
      workspace_id: invoice.workspace_id,
      invoice_id: invoiceId,
      amount: paidAmount,
      method: paidMethod,
      paid_at: new Date().toISOString().slice(0, 10),
      notes: notesStr,
      source: 'stripe',
    });
  if (payErr) {
    // 23505 = unique_violation. The SELECT above is a best-effort fast path, but
    // Stripe re-delivers the same event and two concurrent deliveries can both
    // pass that check before either commits (a TOCTOU window widened by the
    // payment-method Stripe API calls). The partial unique index on
    // invoice_payments (invoice_id, notes) WHERE source='stripe' makes the DB
    // the source of truth: a duplicate insert raises 23505, which we treat as an
    // idempotent no-op rather than double-recording the payment (which the
    // recalc trigger would sum into paid_amount = 2×total → false overpayment).
    if ((payErr as { code?: string }).code === '23505') return;
    throw new Error(`invoice_payments insert failed: ${payErr.message}`);
  }
  // A bank payment is only started at this point; the money takes a few business days.
  const clearing = session.payment_status !== 'paid';
  await alertPayment(`${clearing ? 'Bank payment started' : 'Payment received'}: ${usd(paidAmount)} on ${invoice.invoice_number}`, [
    `${invoice.client_name} paid ${usd(paidAmount)} on invoice ${invoice.invoice_number} (${paidMethod}).`,
    ...(clearing ? ['The bank transfer has not cleared yet. It usually takes 3 to 5 business days. You will get another email when it clears, or if it fails.'] : []),
  ], invoiceId);
}

/** A card payment from the invoice page. The ledger gets the invoice money only; the fee is noted, not counted. */
async function handleCardPayment(pi: Stripe.PaymentIntent) {
  const invoiceId = pi.metadata.invoice_id;
  const fee = Number(pi.metadata.card_fee_cents ?? 0);
  const amount = (pi.amount_received - fee) / 100;
  if (!invoiceId || !(amount > 0)) return;
  const supabase = svcSupabase();
  const { data: invoice, error } = await supabase.from('invoices').select('id, status, workspace_id, invoice_number, client_name').eq('id', invoiceId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!invoice) return;
  if (invoice.status === 'void') { await alertPayment(`Payment on a VOID invoice ${invoice.invoice_number}`, [`A card was charged ${usd(pi.amount_received / 100)} on a void invoice. It was not recorded. Refund it in Stripe.`], invoiceId); return; }
  const { error: payErr } = await supabase.from('invoice_payments').insert({
    workspace_id: invoice.workspace_id, invoice_id: invoiceId, amount, method: 'Stripe (Card)', source: 'stripe',
    paid_at: new Date().toISOString().slice(0, 10),
    notes: `Stripe card ${pi.id}${fee ? ` · card fee $${(fee / 100).toFixed(2)} paid on top` : ''}`, // unique per payment: repeats are refused
  });
  if (payErr) {
    if ((payErr as { code?: string }).code === '23505') return; // already recorded and announced
    throw new Error(`invoice_payments insert failed: ${payErr.message}`);
  }
  await alertPayment(`Payment received: ${usd(amount)} on ${invoice.invoice_number}`, [
    `${invoice.client_name} paid ${usd(amount)} on invoice ${invoice.invoice_number} by card.`,
    ...(fee ? [`They also paid the ${usd(fee / 100)} card fee.`] : []),
  ], invoiceId);
}

/**
 * Revert an invoice from Paid → Sent if Stripe later reports the charge
 * failed, was refunded, or disputed. The admin still sees the original
 * invoice in their list with the proper status; we don't auto-resend the
 * reminders cron, that's their call.
 */
async function handleChargeIssue(charge: Stripe.Charge, eventType: string) {
  // A declined card is shown to the payer on the spot and no money moved: it must not undo earlier payments.
  // Only a bank transfer can fail after we have recorded it.
  if (eventType === 'charge.failed' && charge.payment_method_details?.type !== 'us_bank_account') return;
  // We need the invoice_id from the parent payment intent's metadata
  // (the metadata flows from PaymentLink → Session → PaymentIntent → Charge).
  let invoiceId: string | undefined = charge.metadata?.invoice_id;
  if (!invoiceId && charge.payment_intent && typeof charge.payment_intent === 'string') {
    const stripe = getStripe();
    if (stripe) {
      try {
        const pi = await stripe.paymentIntents.retrieve(charge.payment_intent);
        invoiceId = pi.metadata?.invoice_id;
        // Links made before the id was copied onto the charge still carry it on their checkout session.
        if (!invoiceId) invoiceId = (await stripe.checkout.sessions.list({ payment_intent: charge.payment_intent, limit: 1 })).data[0]?.metadata?.invoice_id;
      } catch (err) {
        console.warn('Could not load PI for charge issue:', err);
      }
    }
  }
  const what = eventType === 'charge.failed' ? 'Bank payment FAILED' : eventType === 'charge.refunded' ? 'Payment refunded' : 'Payment DISPUTED';
  if (!invoiceId) {
    // Nothing ties it to an invoice, so a person must.
    await alertPayment(`${what}: ${usd(charge.amount / 100)}`, [`Stripe charge ${charge.id} could not be matched to an invoice. Check Stripe and update the invoice by hand.`]);
    return;
  }

  const paymentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.id;
  await reverseStripePayment(invoiceId, eventType, `Charge: ${charge.id}`, `${what}: ${usd(charge.amount / 100)}`,
    eventType === 'charge.failed' ? paymentId : null);
}

/** The bank transfer cleared: note it on the invoice once and tell the team. The invoice was already counted paid when it started. */
async function handleBankCleared(session: Stripe.Checkout.Session) {
  const invoiceId = session.metadata?.invoice_id;
  if (!invoiceId) return;
  const supabase = svcSupabase();
  const { data: invoice, error } = await supabase
    .from('invoices')
    .select('id, invoice_number, client_name, internal_notes')
    .eq('id', invoiceId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!invoice) return;
  // Stripe can deliver the same event more than once (and it can be resent by hand): one note, one email.
  const marker = `Bank transfer cleared (Stripe checkout ${session.id})`;
  if (invoice.internal_notes?.includes(marker)) return;
  const note = `[${new Date().toISOString().slice(0, 10)}] ${marker}.`;
  const { error: upErr } = await supabase
    .from('invoices')
    .update({ internal_notes: invoice.internal_notes ? `${invoice.internal_notes}\n${note}` : note })
    .eq('id', invoiceId);
  if (upErr) throw new Error(`invoice note failed: ${upErr.message}`);
  const amount = usd((session.amount_total ?? 0) / 100);
  await alertPayment(`Bank payment cleared: ${amount} on ${invoice.invoice_number}`, [
    `The bank transfer from ${invoice.client_name} for ${amount} on invoice ${invoice.invoice_number} has cleared. The money is in your Stripe balance.`,
  ], invoiceId);
}

async function handleUnchargedFailure(session: Stripe.Checkout.Session) {
  const stripe = getStripe();
  const invoiceId = session.metadata?.invoice_id;
  const paymentId = typeof session.payment_intent === 'string' ? session.payment_intent : null;
  if (!stripe || !invoiceId || !paymentId) return;
  // With a charge, charge.failed deals with it.
  if ((await stripe.paymentIntents.retrieve(paymentId)).latest_charge) return;
  await reverseStripePayment(invoiceId, 'checkout.session.async_payment_failed', `Payment: ${paymentId}`,
    `Bank payment FAILED: ${usd((session.amount_total ?? 0) / 100)}`, paymentId);
}

/** Take the Stripe payment back off the invoice, tell the team and, for a failure, make a link they can retry with. */
async function reverseStripePayment(invoiceId: string, eventType: string, reference: string, subject: string, failedPaymentId: string | null) {
  // Read existing notes before reverting so we can append a status note
  // (rather than clobber prior admin context).
  const supabase = svcSupabase();

  // Remove this invoice's Stripe payment(s) from the ledger; the recalc trigger
  // re-derives status (→ sent, or 'partial'/'paid' if a non-Stripe payment
  // remains). We deliberately don't touch the invoice columns directly — the
  // ledger is the source of truth.
  const { error: delErr } = await supabase
    .from('invoice_payments')
    .delete()
    .eq('invoice_id', invoiceId)
    .eq('source', 'stripe');
  if (delErr) throw new Error(`invoice_payments revert failed: ${delErr.message}`);

  // Append an audit note without clobbering prior admin context.
  const { data: row } = await supabase
    .from('invoices')
    .select('internal_notes')
    .eq('id', invoiceId)
    .single();
  const note = `[${new Date().toISOString().slice(0, 10)}] Stripe reported ${eventType} — Stripe payment reversed in the ledger. ${reference}.`;
  const internal_notes = row?.internal_notes ? `${row.internal_notes}\n${note}` : note;
  await supabase
    .from('invoices')
    .update({ internal_notes })
    .eq('id', invoiceId);
  // The link they used takes one payment only. A failure here must not make Stripe resend the event.
  const linkLines: string[] = [];
  if (failedPaymentId) {
    try {
      if (await replaceFailedPaymentLink(supabase, invoiceId, failedPaymentId)) {
        linkLines.push('The invoice has a new payment link so they can try again. "Pay online" in the email they already have will not work, so resend the invoice.');
      }
    } catch (err) {
      console.error('[stripe webhook] new payment link failed:', err);
      linkLines.push('A new payment link could NOT be made, and the one they used takes no second payment. Create one from the invoice.');
    }
  }
  await alertPayment(subject, ['The Stripe payment was removed from the invoice in your billing records. Check the invoice and Stripe.', ...linkLines, reference], invoiceId);
}
