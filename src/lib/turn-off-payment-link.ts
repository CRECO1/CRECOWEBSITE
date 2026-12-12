/**
 * Browser side: turn off an invoice's payment link(s). A failure is shown in a dialog, because the page reloads
 * right after (which would wipe an inline message) and the link can still take money.
 */
export async function turnOffPaymentLink(invoiceId: string, invoiceNumber: string): Promise<void> {
  const ok = await fetch(`/api/invoices/${invoiceId}/deactivate-payment-link`, { method: 'POST' })
    .then(r => r.ok, () => false);
  if (!ok) window.alert(`The payment link for ${invoiceNumber} could not be turned off. It can still take money: turn it off in Stripe.`);
}

/** Browser side: after the balance changes, match the payment link to it and say so if the person must act. */
export async function syncPaymentLink(invoiceId: string, invoiceNumber: string): Promise<void> {
  await matchPaymentLink(invoiceId, invoiceNumber, '');
}

/** Browser side: after an invoice is reopened, restored or undone, or money is taken off it: give it a link again. */
export async function restorePaymentLink(invoiceId: string, invoiceNumber: string): Promise<void> {
  await matchPaymentLink(invoiceId, invoiceNumber, '?restore=1');
}

async function matchPaymentLink(invoiceId: string, invoiceNumber: string, query: string): Promise<void> {
  const body = await fetch(`/api/invoices/${invoiceId}/sync-payment-link${query}`, { method: 'POST' })
    .then(r => (r.ok ? r.json() : null)).catch(() => null) as { result: string; sent: boolean } | null;
  if (!body) {
    window.alert(`The payment link for ${invoiceNumber} could not be updated. It may be missing or still take the old amount: check the invoice and Stripe.`);
  } else if ((body.result === 'replaced' || body.result === 'created') && body.sent) {
    window.alert(`${invoiceNumber} has a new payment link. "Pay online" in the email they already have no longer works ("View invoice online" shows the new one), so resend the invoice.`);
  }
}
