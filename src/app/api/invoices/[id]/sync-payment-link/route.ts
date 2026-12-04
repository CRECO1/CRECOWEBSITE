import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';
import { syncInvoicePaymentLink } from '@/lib/payment-link-sync';

/** POST /api/invoices/[id]/sync-payment-link — match the payment link to the balance after it changes. */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAdmin();
  if (auth.error) return auth.error;
  try {
    return NextResponse.json({ ok: true, ...(await syncInvoicePaymentLink(auth.supabase, id)) });
  } catch (err) {
    console.error('Payment link sync failed:', err);
    return NextResponse.json({ error: 'Could not update the payment link' }, { status: 502 });
  }
}
