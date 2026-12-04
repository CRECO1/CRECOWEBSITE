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
  const body = await fetch(`/api/invoices/${invoiceId}/sync-payment-link`, { method: 'POST' })
    .then(r => (r.ok ? r.json() : null)).catch(() => null) as { result: string; sent: boolean } | null;
  if (!body) {
    window.alert(`The payment link for ${invoiceNumber} could not be updated. It may still take the old amount: check it in Stripe.`);
  } else if (body.result === 'replaced' && body.sent) {
    window.alert(`${invoiceNumber} has a new payment link for the new balance. "Pay online" in the email they already have no longer works ("View invoice online" shows the new one), so resend the invoice.`);
  }
}
