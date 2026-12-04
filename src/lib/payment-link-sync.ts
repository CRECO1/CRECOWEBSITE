/**
 * Server side: keep an invoice's Stripe Payment Link in step with what is still owed. A link's amount can't be
 * changed, so a wrong one is turned off and, if it was the invoice's link, replaced.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { balanceDue, type Invoice } from './invoices';
import { createInvoicePaymentLink, deactivateInvoicePaymentLinks, findStaleInvoiceLinks, isStripeConfigured, listInvoicePaymentLinks, retirePaymentLinks } from './stripe';

export type LinkSync = 'none' | 'unchanged' | 'replaced' | 'turned_off';

/**
 * Call after anything that changes the balance. Safe to repeat. Throws if the link could not be brought in line.
 * `sent` says whether the customer has already had an email carrying the earlier link.
 */
export async function syncInvoicePaymentLink(db: SupabaseClient, invoiceId: string): Promise<{ result: LinkSync; sent: boolean }> {
  const { data: invoice, error } = await db.from('invoices').select('*').eq('id', invoiceId).single();
  if (error || !invoice) throw new Error(error?.message ?? 'Invoice not found');
  const stored: string | null = invoice.stripe_payment_link_url;
  const sent = Boolean(invoice.sent_at);
  if (!isStripeConfigured()) {
    if (stored) throw new Error('Stripe is not configured');
    return { result: 'none', sent };
  }
  const setUrl = async (url: string | null) => {
    const { error: e } = await db.from('invoices').update({ stripe_payment_link_url: url }).eq('id', invoiceId);
    if (e) throw new Error(`Could not save the payment link: ${e.message}`);
  };

  const dueCents = Math.round(balanceDue(invoice as Invoice) * 100);
  // Stripe takes nothing under 50 cents.
  if (invoice.status === 'paid' || invoice.status === 'void' || invoice.deleted_at || dueCents < 50) {
    const turnedOff = await deactivateInvoicePaymentLinks(invoiceId, stored);
    if (stored) await setUrl(null);
    return { result: turnedOff || stored ? 'turned_off' : 'none', sent };
  }

  const stale = await findStaleInvoiceLinks(invoiceId, dueCents);
  if (!stale.length) return { result: stored ? 'unchanged' : 'none', sent };
  // Off first: if making the new one fails, no link is better than a wrong one.
  await retirePaymentLinks(stale.map(l => l.id));
  if (!stale.some(l => l.url === stored)) return { result: 'turned_off', sent }; // a spare, or one no longer stored

  try {
    const { url } = await createInvoicePaymentLink(invoice as Invoice);
    await setUrl(url);
  } catch (err) {
    await setUrl(null);
    throw err;
  }
  return { result: 'replaced', sent };
}

/**
 * After a bank payment fails. The link it used accepts one payment only, so make a fresh one for what is owed and
 * turn off the invoice's other links. Repeating it for the same payment does nothing. Returns false when no link
 * was needed.
 */
export async function replaceFailedPaymentLink(db: SupabaseClient, invoiceId: string, failedPaymentId: string): Promise<boolean> {
  const { data: invoice, error } = await db.from('invoices').select('*').eq('id', invoiceId).single();
  if (error || !invoice) throw new Error(error?.message ?? 'Invoice not found');
  if (invoice.status === 'paid' || invoice.status === 'void' || invoice.deleted_at || Math.round(balanceDue(invoice as Invoice) * 100) < 50) return false;
  const old = await listInvoicePaymentLinks(invoiceId);
  if (old.some(l => l.metadata.replaces_payment === failedPaymentId)) return false;

  const setUrl = async (url: string | null) => {
    const { error: e } = await db.from('invoices').update({ stripe_payment_link_url: url }).eq('id', invoiceId);
    if (e) throw new Error(`Could not save the payment link: ${e.message}`);
  };
  let url: string;
  try {
    ({ url } = await createInvoicePaymentLink(invoice as Invoice, { replaces_payment: failedPaymentId }));
  } catch (err) {
    await setUrl(null); // the used link is no good to anyone; clearing it brings back the "Generate" button
    throw err;
  }
  await setUrl(url);
  // The used link cannot take money again, so a refusal here does not undo the new one.
  await retirePaymentLinks(old.map(l => l.id), 'The last bank payment on this invoice did not go through. To try again, use "View invoice online" in your invoice email, or call (210) 817-3443.')
    .catch(err => console.warn('Could not turn off the used payment link:', err));
  return true;
}
