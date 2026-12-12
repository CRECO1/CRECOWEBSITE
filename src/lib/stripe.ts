/**
 * Server-side Stripe helpers — Payment Link creation + webhook utilities.
 *
 * Only initializes the Stripe client when STRIPE_SECRET_KEY is set. Routes
 * that use this lib must handle the "not configured" case gracefully:
 *   - /api/invoices/[id]/payment-link returns 503 if no key
 *   - /api/invoices/[id]/send skips link generation if no key
 *   - /api/stripe/webhook returns 503 if no key
 *
 * Why server-only: the secret key can charge cards, issue refunds, and
 * read all payment data. It must NEVER reach the browser. This file
 * imports `stripe`, which has a `'server-only'` guard via its export
 * shape; if a client component accidentally imports it, the Next.js
 * compiler will surface the issue.
 */

import Stripe from 'stripe';
import { balanceDue, type Invoice } from './invoices';

/** Lazy-construct the client. Returns null if the key isn't configured. */
let _client: Stripe | null | undefined;
export function getStripe(): Stripe | null {
  if (_client !== undefined) return _client;
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    _client = null;
    return null;
  }
  _client = new Stripe(key, {
    // Pin to a stable API version. Bump when you want new Stripe features;
    // pinning ensures our types + webhook payloads don't shift under us.
    apiVersion: '2026-04-22.dahlia',
    typescript: true,
    appInfo: { name: 'CRECO Website', version: '1.0.0' },
  });
  return _client;
}

export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

/**
 * Create a Stripe Payment Link for an invoice. The customer pays by
 * ACH Direct Debit (us_bank_account). Metadata.invoice_id is set so the
 * webhook can resolve the Stripe checkout event back to our invoice row.
 *
 * Idempotent at the caller layer — if the invoice already has a
 * stripe_payment_link_url set, callers should skip this and reuse it.
 */
export async function createInvoicePaymentLink(invoice: Invoice, extraMetadata: Record<string, string> = {}): Promise<{
  id: string;
  url: string;
}> {
  const stripe = getStripe();
  if (!stripe) throw new Error('Stripe is not configured (set STRIPE_SECRET_KEY)');

  // Stripe wants amounts in cents — convert from numeric(12,2)
  // What is still owed, not the invoice total: part payments and credits come off.
  const amountCents = Math.round(balanceDue(invoice) * 100);
  if (amountCents <= 0) {
    throw new Error('Nothing is owed on this invoice, so there is no payment link to make');
  }

  const productName = invoice.invoice_number
    ? `Invoice ${invoice.invoice_number}`
    : 'CRECO Invoice';
  const productDescription = invoice.property_reference
    ? `Property: ${invoice.property_reference}`
    : (invoice.notes ? invoice.notes.slice(0, 200) : undefined);

  const paymentLink = await stripe.paymentLinks.create({
    line_items: [
      {
        price_data: {
          currency: 'usd',
          product_data: productDescription
            ? { name: productName, description: productDescription }
            : { name: productName },
          unit_amount: amountCents,
        },
        quantity: 1,
      },
    ],
    // 'us_bank_account' enables ACH Direct Debit (requires the merchant to
    // have ACH activated in their Stripe Dashboard — which the user does).
    // Stripe handles Plaid + microdeposit verification on the hosted page.
    // Links never take cards (CRECO would absorb the fee). With the card fee on, cards pay on the invoice page.
    payment_method_types: ['us_bank_account'],
    // Metadata flows: Payment Link → Checkout Session, so the webhook sees
    // invoice_id when checkout.session.completed fires.
    metadata: {
      invoice_id: invoice.id,
      invoice_number: invoice.invoice_number,
      client_email: invoice.client_email,
      ...extraMetadata,
    },
    after_completion: {
      type: 'hosted_confirmation',
      hosted_confirmation: {
        custom_message: `Thanks for paying ${invoice.invoice_number}. We'll send a receipt to ${invoice.client_email}.`,
      },
    },
    // Copied onto the charge too, so a failed bank transfer or refund can be matched to its invoice.
    payment_intent_data: { metadata: { invoice_id: invoice.id, invoice_number: invoice.invoice_number } },
    // Restrict to one payment per link — invoices shouldn't be paid twice.
    restrictions: { completed_sessions: { limit: 1 } },
  });

  return { id: paymentLink.id, url: paymentLink.url };
}

/**
 * Turn off every live Payment Link for an invoice, and report how many there were.
 *
 * Stripe takes only the plink_ id, which is not part of the buy.stripe.com address we store, so the live links are
 * listed and matched on metadata.invoice_id (set on every link we create, including a spare no longer stored on the
 * invoice). A link made by hand has no invoice_id and is matched on its address. Another invoice's link is never
 * touched.
 *
 * Throws if Stripe refuses, so the caller can say so instead of hiding a link that still takes money.
 */
export async function deactivateInvoicePaymentLinks(invoiceId: string, storedUrl: string | null): Promise<number> {
  const stripe = getStripe();
  if (!stripe) throw new Error('Stripe is not configured (set STRIPE_SECRET_KEY)');
  const ids: string[] = [];
  for await (const link of stripe.paymentLinks.list({ active: true, limit: 100 })) {
    const owner = link.metadata?.invoice_id;
    if (owner ? owner === invoiceId : link.url === storedUrl) ids.push(link.id);
  }
  // Try them all before reporting a failure.
  const results = await Promise.allSettled(ids.map(id => stripe.paymentLinks.update(id, { active: false })));
  for (const r of results) if (r.status === 'rejected') throw r.reason;
  return ids.length;
}

/** The invoice's live links that ask for something other than what is owed. Only links we made carry its id. */
export async function findStaleInvoiceLinks(invoiceId: string, dueCents: number): Promise<{ id: string; url: string }[]> {
  const stripe = getStripe();
  if (!stripe) throw new Error('Stripe is not configured (set STRIPE_SECRET_KEY)');
  const stale: { id: string; url: string }[] = [];
  for await (const link of stripe.paymentLinks.list({ active: true, limit: 100 })) {
    if (link.metadata?.invoice_id !== invoiceId) continue;
    const items = await stripe.paymentLinks.listLineItems(link.id, { limit: 100 });
    if (items.data.reduce((sum, i) => sum + i.amount_total, 0) !== dueCents) stale.push({ id: link.id, url: link.url });
  }
  return stale;
}

const AMOUNT_CHANGED = 'The amount on this invoice has changed. Use "View invoice online" in your invoice email for the current payment link, or call (210) 817-3443.';

/** The invoice's live links that we made (they carry its id). */
export async function listInvoicePaymentLinks(invoiceId: string): Promise<{ id: string; url: string; metadata: Record<string, string> }[]> {
  const stripe = getStripe();
  if (!stripe) throw new Error('Stripe is not configured (set STRIPE_SECRET_KEY)');
  const links: { id: string; url: string; metadata: Record<string, string> }[] = [];
  for await (const link of stripe.paymentLinks.list({ active: true, limit: 100 })) {
    if (link.metadata?.invoice_id === invoiceId) links.push({ id: link.id, url: link.url, metadata: link.metadata });
  }
  return links;
}

/** Turn off replaced links, telling anyone who clicks an old one where to go. Throws if any refuses. */
export async function retirePaymentLinks(ids: string[], message: string = AMOUNT_CHANGED): Promise<void> {
  const stripe = getStripe();
  if (!stripe) throw new Error('Stripe is not configured (set STRIPE_SECRET_KEY)');
  const results = await Promise.allSettled(ids.map(id => stripe.paymentLinks.update(id, {
    active: false,
    inactive_message: message,
  })));
  for (const r of results) if (r.status === 'rejected') throw r.reason;
}
