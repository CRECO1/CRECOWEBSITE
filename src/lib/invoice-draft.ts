import { supabase } from './supabase';

/**
 * Taking the payments off an invoice leaves it 'sent'. One that was never emailed goes back to draft, so that
 * reminders can't go out for an invoice the customer has not had.
 */
export async function backToDraftIfNeverSent(invoiceId: string): Promise<void> {
  await supabase.from('invoices').update({ status: 'draft' }).eq('id', invoiceId).eq('status', 'sent').is('sent_at', null);
}
