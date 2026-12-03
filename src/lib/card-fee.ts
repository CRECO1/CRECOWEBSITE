/**
 * Card processing fee on CRECO invoices. Only CREDIT cards pay it: debit, prepaid and unknown cards, bank and check never do.
 * Off unless CARD_FEE_ENABLED=on and STRIPE_PUBLISHABLE_KEY is set.
 */
const STRIPE_RATE = 0.029;
const STRIPE_FLAT_CENTS = 30;
export const CARD_FEE_MAX_PERCENT = 3; // card network ceiling

export const cardFeeOn = () => process.env.CARD_FEE_ENABLED === 'on' && Boolean(process.env.STRIPE_PUBLISHABLE_KEY);

/** Grossed up so the whole invoice is left after Stripe's cut, but never above 3% (which leaves under 30 cents short on small ones). */
export function cardFeeCents(dueCents: number, funding: string | null | undefined): number {
  if (funding !== 'credit') return 0;
  const grossedUp = Math.ceil((dueCents + STRIPE_FLAT_CENTS) / (1 - STRIPE_RATE)) - dueCents;
  return Math.min(grossedUp, Math.floor((dueCents * CARD_FEE_MAX_PERCENT) / 100));
}
