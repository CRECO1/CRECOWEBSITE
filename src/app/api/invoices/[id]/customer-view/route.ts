import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/api-auth';
import { signInvoiceView } from '@/lib/invoice-view-token';

/**
 * GET /api/invoices/[id]/customer-view — "View invoice online" in the billing email preview.
 * Shows staff the customer's page with ?preview=1, which records no view. A draft has no customer page, so it
 * opens the PDF instead. The link is signed to the staff member, never to the client.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const auth = await requireAdmin();
  if (auth.error) return auth.error;

  const { data: invoice } = await auth.supabase.from('invoices').select('id, status').eq('id', id).maybeSingle();
  if (!invoice) return NextResponse.json({ error: 'Invoice not found' }, { status: 404 });
  if (invoice.status === 'draft') return NextResponse.redirect(new URL(`/api/invoices/${invoice.id}/pdf`, req.url));

  const { data: { user } } = await auth.supabase.auth.getUser();
  const token = signInvoiceView({ inv: invoice.id, email: (user?.email ?? 'staff@crecotx.com').toLowerCase(), role: 'cc' });
  return NextResponse.redirect(new URL(`/inv/${token}?preview=1`, req.url));
}
