import { Resend } from 'resend';
import { getFromEmail } from './invoice-send';

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

/**
 * Emails the team about money on an invoice. Never throws: the payment is already recorded, and a failed email must not
 * make Stripe resend the event.
 */
export async function alertPayment(subject: string, lines: string[], invoiceId?: string): Promise<void> {
  try {
    if (!process.env.RESEND_API_KEY) { console.error('[payment alert] RESEND_API_KEY not set:', subject); return; }
    const to = (process.env.PAYMENT_ALERT_EMAIL || process.env.LEAD_NOTIFICATION_EMAIL || 'info@crecotx.com').split(',').map(s => s.trim()).filter(Boolean);
    const link = invoiceId ? `<p><a href="https://www.crecotx.com/billing/invoices/${encodeURIComponent(invoiceId)}">Open the invoice</a></p>` : '';
    const { error } = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: getFromEmail(), to, subject, html: lines.map(l => `<p>${esc(l)}</p>`).join('') + link,
    });
    if (error) console.error('[payment alert] not sent:', error.message);
  } catch (e) { console.error('[payment alert] not sent:', e); }
}
