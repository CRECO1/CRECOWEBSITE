import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';
import { restoreInvoicePaymentLink, syncInvoicePaymentLink } from '@/lib/payment-link-sync';

/** POST /api/invoices/[id]/sync-payment-link — match the payment link to the balance after it changes. With ?restore=1, also give back a link to an invoice that owes money again. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  try {
    const match = req.nextUrl.searchParams.get('restore') === '1' ? restoreInvoicePaymentLink : syncInvoicePaymentLink;
    return NextResponse.json({ ok: true, ...(await match(auth.supabase, id)) });
  } catch (err) {
    console.error('Payment link sync failed:', err);
    return NextResponse.json({ error: 'Could not update the payment link' }, { status: 502 });
  }
}
