/**
 * Browser side: turn off an invoice's payment link(s). A failure is shown in a dialog, because the page reloads
 * right after (which would wipe an inline message) and the link can still take money.
 */
export async function turnOffPaymentLink(invoiceId: string, invoiceNumber: string): Promise<void> {
  const ok = await fetch(`/api/invoices/${invoiceId}/deactivate-payment-link`, { method: 'POST' })
    .then(r => r.ok, () => false);
  if (!ok) window.alert(`The payment link for ${invoiceNumber} could not be turned off. It can still take money: turn it off in Stripe.`);
}
