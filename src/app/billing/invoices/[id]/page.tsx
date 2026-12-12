'use client';

/**
 * /billing/invoices/[id] — view, send, mark paid, void, delete.
 *
 * Read-only display by default — click "Edit" to make changes, "Save" to
 * commit. Actions sit in the top bar: download PDF, send (or resend) to
 * client, mark paid (with method + amount), mark void, delete.
 *
 * Heavy actions (PDF, email) call the /api routes; everything else is
 * direct Supabase mutation through the admin's session.
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  ArrowLeft, Download, Send, CheckCircle, AlertTriangle, Trash2,
  Pencil, Save, X, RotateCw, Ban, Mail, Repeat, Copy, BellRing, DollarSign,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import {
  calculateTotals, formatMoney, formatDate, effectiveStatus,
  STATUS_STYLES, lineAmount, balanceDue,
  type Invoice, type InvoiceLineItem, type InvoiceEmailEvent, type InvoiceView, describeEventSource, recipientRole, openLooksAutomated,
} from '@/lib/invoices';
import { FALLBACK_TEMPLATE, substituteTemplate } from '@/lib/invoice-email';
import { buildInvoiceEmailPreview } from '@/lib/invoice-email-html';
import { formInputCls as inputCls } from '@/lib/form-styles';
import { REMINDER_STAGES, type ReminderStage } from '@/lib/invoice-reminders';
import { ModalBase } from '@/components/ui/ModalBase';
import { logActivity } from '@/lib/activity-log';
import { listInvoiceAttachments, uploadInvoiceAttachment, removeInvoiceAttachment, attachmentUrl, type InvoiceAttachmentInfo } from '@/lib/invoice-attachments';
import { useToast } from '@/components/billing/Toast';
import { turnOffPaymentLink, syncPaymentLink, restorePaymentLink } from '@/lib/turn-off-payment-link';
import { backToDraftIfNeverSent } from '@/lib/invoice-draft';
import { useWorkspaceOrThrow } from '@/components/billing/WorkspaceProvider';

type Editable = Omit<Invoice, 'line_items'> & { line_items: InvoiceLineItem[] };
type PaymentRow = { id: string; amount: number; method: string | null; paid_at: string; notes: string | null; source: string };
type CreditRow = { id: string; amount: number; reason: string | null; issued_at: string };

export default function InvoiceDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const toast = useToast();
  // Multi-tenancy: edits to line items need to include workspace_id on
  // the new rows. Throws if used outside a WorkspaceProvider — fail
  // loud rather than silently insert without a workspace.
  const workspace = useWorkspaceOrThrow();
  const id = params?.id;

  const [invoice, setInvoice] = useState<Editable | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Editable | null>(null);
  const [busy, setBusy] = useState<null | string>(null);     // which action is in-flight
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Compose-before-send modal state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeSubject, setComposeSubject] = useState('');
  const [composeMessage, setComposeMessage] = useState('');
  const [composeCc, setComposeCc] = useState('');

  // Mark-paid modal state. Replaces the old window.prompt flow with a proper
  // styled form: method pills, amount (defaults to invoice total), payment
  // date (defaults to today, supports backdating to bank-deposit date), and
  // optional notes that append to internal_notes for audit context.
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [paidMethod, setPaidMethod] = useState<string>('Check');
  const [paidAmountStr, setPaidAmountStr] = useState<string>('');
  const [paidDate, setPaidDate] = useState<string>(() => new Date().toISOString().slice(0, 10));
  const [paidNotes, setPaidNotes] = useState<string>('');

  // Escape-to-close on both modals — matches platform convention. Gated on
  // !busy so a mid-send keypress doesn't cancel the in-flight request.
  // ModalBase handles Escape + focus trap on each modal below — the
  // `disableClose={busy === '...'}` gates close attempts while the
  // matching write is in flight, matching the old useEscapeKey pattern.

  // Future-date warning for the mark-paid date picker. Backdating is a
  // legitimate feature (matching the bank-deposit clear date), but a date
  // in the future is almost always a fat-finger — surface it before save.
  const todayIso = new Date().toISOString().slice(0, 10);
  const paidDateIsFuture = paidDate > todayIso;

  // Reminder history for this invoice
  const [reminders, setReminders] = useState<{ stage: ReminderStage; sent_at: string }[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [credits, setCredits] = useState<CreditRow[]>([]);
  const [creditOpen, setCreditOpen] = useState(false);
  const [creditAmountStr, setCreditAmountStr] = useState('');
  const [creditReason, setCreditReason] = useState('');

  // Resend email events (delivered/opened/clicked/bounced) — powers the
  // "Email tracking" card. Populated by the Resend webhook; the page
  // just reads what's already in the DB.
  const [emailEvents, setEmailEvents] = useState<InvoiceEmailEvent[]>([]);
  // Confirmed human signals from the public invoice page (viewed online / downloaded PDF / clicked Pay online).
  const [views, setViews] = useState<InvoiceView[]>([]);

  // Who an invoice email went to and what each person actually did. Resend reports each event against the
  // specific address, and each recipient has their own copy + signed link, so a To and a Cc are tracked
  // separately. Strongest signal wins: viewed online (a real browser loaded the page) > opened by what looks
  // like a person > opened only automatically (scanner / privacy proxy / within seconds of delivery) > delivered.
  type Person = {
    role: 'to' | 'cc'; delivered: boolean; deliveredAt: number | null; bounced: boolean;
    humanOpens: number; autoOpens: number; autoWhy: Set<string>; lastOpen: string | null; sources: Set<string>;
    views: number; lastView: string | null; viewSources: Set<string>; pdfs: number; payClicks: number;
  };
  const buildPeople = () => {
    const people = new Map<string, Person>();
    const get = (who: string, role: 'to' | 'cc'): Person => {
      const cur = people.get(who);
      if (cur) return cur;
      const fresh: Person = { role, delivered: false, deliveredAt: null, bounced: false, humanOpens: 0, autoOpens: 0, autoWhy: new Set(), lastOpen: null, sources: new Set(), views: 0, lastView: null, viewSources: new Set(), pdfs: 0, payClicks: 0 };
      people.set(who, fresh);
      return fresh;
    };
    const ordered = [...emailEvents].reverse();
    for (const ev of ordered) {
      const who = ev.recipient_email?.toLowerCase();
      if (!who) continue;
      const p = get(who, recipientRole(ev));
      if (ev.event_type === 'email.delivered') { p.delivered = true; p.deliveredAt = new Date(ev.occurred_at).getTime(); }
      if (ev.event_type === 'email.bounced' || ev.event_type === 'email.complained') p.bounced = true;
    }
    for (const ev of ordered) {
      if (ev.event_type !== 'email.opened') continue;
      const who = ev.recipient_email?.toLowerCase();
      if (!who) continue;
      const p = get(who, recipientRole(ev));
      const why = openLooksAutomated(ev, p.deliveredAt);
      if (why) { p.autoOpens += 1; p.autoWhy.add(why); } else p.humanOpens += 1;
      p.lastOpen = ev.occurred_at;
      const src = describeEventSource(ev); if (src) p.sources.add(src);
    }
    for (const v of [...views].reverse()) {
      const who = v.recipient_email?.toLowerCase();
      if (!who) continue;
      const p = get(who, v.role === 'cc' ? 'cc' : 'to');
      if (v.kind === 'view') {
        p.views += 1; p.lastView = v.created_at;
        const ua = v.user_agent ?? '';
        const os = /iPhone|iPad|iPod/i.test(ua) ? 'iPhone/iPad' : /Android/i.test(ua) ? 'Android' : /Windows/i.test(ua) ? 'Windows' : /Mac OS X|Macintosh/i.test(ua) ? 'Mac' : null;
        const br = /Edg\//i.test(ua) ? 'Edge' : /Firefox\//i.test(ua) ? 'Firefox' : /Chrome\//i.test(ua) ? 'Chrome' : /Safari\//i.test(ua) ? 'Safari' : null;
        const label = [br, os && `on ${os}`].filter(Boolean).join(' '); if (label) p.viewSources.add(label);
      }
      if (v.kind === 'pdf') p.pdfs += 1;
      if (v.kind === 'pay_click') p.payClicks += 1;
    }
    return people;
  };
  const trackingHeadline = () => {
    const people = buildPeople();
    const viewers = [...people.entries()].filter(([, p]) => p.views > 0).map(([w]) => w);
    const openers = [...people.entries()].filter(([, p]) => p.humanOpens > 0).map(([w]) => w);
    const autoOnly = [...people.values()].some(p => p.autoOpens > 0);
    if (viewers.length) return { tone: 'green' as const, text: `Viewed online by ${viewers.join(', ')}` };
    if (openers.length) return { tone: 'green' as const, text: `Opened by ${openers.join(', ')}` };
    if (autoOnly) return { tone: 'amber' as const, text: 'Opened — but only automatically so far (no confirmed read yet)' };
    return null;
  };
  const renderRecipientBreakdown = () => {
    const people = buildPeople();
    if (!people.size) return null;
    return (
      <div className="mt-3 border border-border rounded-md divide-y divide-border">
        {[...people.entries()].map(([who, p]) => {
          const status = p.bounced ? { text: 'Bounced', cls: 'text-red-700 font-semibold' }
            : p.views ? { text: `Viewed online ${p.views}×`, cls: 'text-green-800 font-semibold' }
            : p.humanOpens ? { text: `Opened ${p.humanOpens}×`, cls: 'text-green-800 font-semibold' }
            : p.autoOpens ? { text: `Opened ${p.autoOpens}× — looks automatic`, cls: 'text-amber-700 font-semibold' }
            : p.delivered ? { text: 'Delivered · not opened', cls: 'text-foreground-muted' }
            : { text: 'Sent', cls: 'text-foreground-muted' };
          return (
            <div key={who} className="px-3 py-2 text-caption">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-primary break-all">{who} <span className="font-normal text-foreground-muted">({p.role === 'cc' ? 'Cc copy' : 'To'})</span></span>
                <span className={status.cls}>{status.text}</span>
              </div>
              {p.views > 0 && (
                <div className="text-foreground-muted mt-0.5">
                  Last viewed {p.lastView ? new Date(p.lastView).toLocaleString() : '—'}{p.viewSources.size ? ` · ${[...p.viewSources].join(', ')}` : ''}
                  {p.pdfs > 0 ? ' · downloaded the PDF' : ''}{p.payClicks > 0 ? ' · clicked Pay online' : ''}
                </div>
              )}
              {p.views === 0 && (p.pdfs > 0 || p.payClicks > 0) && (
                <div className="text-foreground-muted mt-0.5">{p.pdfs > 0 ? 'Downloaded the PDF' : ''}{p.pdfs > 0 && p.payClicks > 0 ? ' · ' : ''}{p.payClicks > 0 ? 'Clicked Pay online' : ''}</div>
              )}
              {(p.humanOpens + p.autoOpens) > 0 && p.views === 0 && (
                <div className="text-foreground-muted mt-0.5">
                  Last email open {p.lastOpen ? new Date(p.lastOpen).toLocaleString() : '—'}{p.sources.size ? ` · ${[...p.sources].join(', ')}` : ''}
                  {p.autoOpens > 0 ? ` · likely automatic (${[...p.autoWhy].join('; ')})` : ''}
                </div>
              )}
            </div>
          );
        })}
        <p className="px-3 py-2 text-caption text-foreground-muted">
          “Viewed online” is the reliable signal — it means they opened the invoice page in a browser from their own link. Email opens are weaker: Outlook and Hotmail block the tracking image, and mail security scanners and Apple’s privacy proxy trigger it without a person.
        </p>
      </div>
    );
  };

  // Global email template — loaded once on mount, used as the fallback
  // when this invoice doesn't carry a per-invoice email_subject/message.
  const [emailTemplate, setEmailTemplate] = useState<{ default_subject: string; default_message: string }>(FALLBACK_TEMPLATE);

  const load = useCallback(async () => {
    if (!id) return;
    setError(null);
    const { data: inv, error: e1 } = await supabase.from('invoices').select('*').eq('id', id).single();
    if (e1 || !inv) {
      setError(e1?.message ?? 'Invoice not found');
      return;
    }
    const { data: items } = await supabase
      .from('invoice_line_items')
      .select('*')
      .eq('invoice_id', id)
      .order('sort_order', { ascending: true });
    setInvoice({ ...(inv as Invoice), line_items: (items ?? []) as InvoiceLineItem[] });

    // Reminder history — pre-migration this table doesn't exist; ignore that
    // error so the page still renders without it.
    const { data: rems } = await supabase
      .from('invoice_reminders')
      .select('stage, sent_at')
      .eq('invoice_id', id)
      .order('sent_at', { ascending: true });
    setReminders((rems ?? []) as { stage: ReminderStage; sent_at: string }[]);

    // Email open/click/bounce events from Resend (populated by the
    // /api/resend/webhook route). Newest first so the most recent
    // activity is visible at the top of the activity log.
    const { data: events } = await supabase
      .from('invoice_email_events')
      .select('*')
      .eq('invoice_id', id)
      .order('occurred_at', { ascending: false });
    setEmailEvents((events ?? []) as InvoiceEmailEvent[]);
    // Page-view signals — tolerate the table not existing yet (pre-migration) so the page still renders.
    const { data: viewRows } = await supabase
      .from('invoice_views')
      .select('*')
      .eq('invoice_id', id)
      .order('created_at', { ascending: false });
    setViews((viewRows ?? []) as InvoiceView[]);

    // Payment ledger — the sum of these drives the invoice's paid/partial
    // status (recalc trigger, migration 0046).
    const { data: pmts } = await supabase
      .from('invoice_payments')
      .select('id, amount, method, paid_at, notes, source')
      .eq('invoice_id', id)
      .order('paid_at', { ascending: true });
    setPayments((pmts ?? []) as PaymentRow[]);

    // Credit notes applied to this invoice — reduce the balance alongside
    // payments (recalc trigger, migration 0047).
    const { data: crs } = await supabase
      .from('invoice_credits')
      .select('id, amount, reason, issued_at')
      .eq('invoice_id', id)
      .order('issued_at', { ascending: true });
    setCredits((crs ?? []) as CreditRow[]);
  }, [id]);

  useEffect(() => { load(); }, [load]);

  // Pull the global email template once on mount (used as fallback for
  // the live preview when this invoice doesn't have a per-invoice override).
  useEffect(() => {
    (async () => {
      const { data } = await supabase
        .from('invoice_settings')
        .select('default_subject, default_message')
        .eq('workspace_id', workspace.id)
        .single();
      if (data) setEmailTemplate(data);
    })();
  }, [workspace.id]);

  const status = invoice ? effectiveStatus(invoice) : 'draft';
  const statusStyle = STATUS_STYLES[status];

  // ── Actions ────────────────────────────────────────────────────────────

  /**
   * Step 1 of the send flow — load the per-invoice override (if set) or
   * the global template (substituted against this invoice), and pop the
   * Compose modal pre-filled. The actual send happens in confirmSend()
   * once the admin clicks Send inside the modal.
   *
   * Resolution: per-invoice override → global template → FALLBACK_TEMPLATE.
   */
  async function openCompose() {
    if (!invoice) return;
    setError(null);
    setInfo(null);

    // Prefer per-invoice override
    if (invoice.email_subject && invoice.email_message) {
      setComposeSubject(invoice.email_subject);
      setComposeMessage(invoice.email_message);
    } else {
      // Pull the saved template; fall back to defaults if 0011 hasn't run
      const { data: settings } = await supabase
        .from('invoice_settings')
        .select('default_subject, default_message')
        .eq('workspace_id', workspace.id)
        .single();
      const template = settings ?? FALLBACK_TEMPLATE;
      setComposeSubject(invoice.email_subject ?? substituteTemplate(template.default_subject, invoice));
      setComposeMessage(invoice.email_message ?? substituteTemplate(template.default_message, invoice));
    }
    setComposeCc(invoice.cc_email ?? '');
    setComposeOpen(true);
  }

  async function confirmSend() {
    if (!invoice) return;
    setBusy('send');
    setError(null);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: composeSubject,
          message: composeMessage,
          cc: composeCc.trim() || undefined,
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? 'Send failed');
      }
      setComposeOpen(false);
      setInfo(`Invoice sent to ${invoice.client_email}${composeCc.trim() ? ` (cc ${composeCc.trim()})` : ''}.`);
      logActivity({
        action: invoice.sent_at ? 'sent' : 'sent',
        entity_type: 'invoice',
        entity_id: invoice.id,
        entity_label: invoice.invoice_number,
        diff: { to: invoice.client_email, cc: composeCc.trim() || null, resend: !!invoice.sent_at },
      });
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /** Back to the saved template, not to this invoice's own wording or the built-in text. */
  function resetCompose() {
    if (!invoice) return;
    setComposeSubject(substituteTemplate(emailTemplate.default_subject, invoice));
    setComposeMessage(substituteTemplate(emailTemplate.default_message, invoice));
  }

  /**
   * Step 1 — open the mark-paid modal with sensible defaults (amount =
   * invoice.total, date = today, method = last-used or "Check"). The actual
   * write happens in confirmMarkPaid() once the operator clicks Save.
   *
   * Decoupling the open from the write lets us validate the amount before
   * touching the row and lets the operator dismiss without consequence.
   */
  function openMarkPaid() {
    if (!invoice) return;
    setError(null);
    setInfo(null);
    setPaidAmountStr(String(balanceDue(invoice)));
    setPaidDate(new Date().toISOString().slice(0, 10));
    setPaidMethod('Check');
    setPaidNotes('');
    setMarkPaidOpen(true);
  }

  async function confirmMarkPaid() {
    if (!invoice) return;
    const amount = Number(paidAmountStr);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Amount must be a positive number.');
      return;
    }
    setBusy('paid');
    // paid_at is the authoritative timestamp. We store the operator's chosen
    // date at 12:00 UTC noon to avoid timezone drift when displayed back.
    // If they backdate to "the day the deposit cleared," that's the date
    // that lands on the invoice / shows in monthly paid totals.
    const fullyPaid = amount >= balanceDue(invoice) - 0.005;
    // Record the payment in the ledger. The recalc trigger (migration 0046)
    // derives the invoice's paid_amount + status — 'partial' when this
    // payment doesn't cover the full balance, 'paid' when it does. paidDate
    // is the cash-basis date the operator chose.
    // The ledger never reclassifies a draft, so recording money on one takes it out of draft first.
    const wasDraft = invoice.status === 'draft';
    if (wasDraft) {
      const { error: draftErr } = await supabase.from('invoices').update({ status: 'sent' }).eq('id', invoice.id);
      if (draftErr) { setBusy(null); setError(draftErr.message); return; }
    }
    const { data: payment, error } = await supabase
      .from('invoice_payments')
      .insert({
        workspace_id: workspace.id,
        invoice_id: invoice.id,
        amount,
        method: paidMethod || 'Other',
        paid_at: paidDate,
        notes: paidNotes.trim() || null,
        source: 'manual',
      })
      .select('id')
      .single();
    if (error) {
      if (wasDraft) await backToDraftIfNeverSent(invoice.id);
      setBusy(null);
      setError(error.message);
      return;
    }
    // Paid in full turns the link off; a part payment swaps it for one that charges what is left.
    await syncPaymentLink(invoice.id, invoice.invoice_number);
    setBusy(null);
    setMarkPaidOpen(false);
    logActivity({
      action: 'payment_recorded',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_label: invoice.invoice_number,
      diff: { amount, method: paidMethod, date: paidDate, fully_paid: fullyPaid },
    });
    const remaining = Math.max(0, balanceDue(invoice) - amount);
    toast.show({
      message: `Recorded ${formatMoney(amount)} on ${invoice.invoice_number} via ${paidMethod}${fullyPaid ? ' — paid in full' : ` — ${formatMoney(remaining)} balance remaining`}.`,
      undo: async () => {
        // Undo removes just this payment row; the recalc trigger reverts the
        // invoice's status + paid_amount.
        const { error: undoErr } = await supabase
          .from('invoice_payments')
          .delete()
          .eq('id', payment.id);
        if (undoErr) return;
        await backToDraftIfNeverSent(invoice.id);
        await restorePaymentLink(invoice.id, invoice.invoice_number);
        logActivity({
          action: 'reopened',
          entity_type: 'invoice',
          entity_id: invoice.id,
          entity_label: invoice.invoice_number,
          diff: { via: 'undo', removed_payment: payment.id },
        });
        await load();
      },
    });
    await load();
  }

  function openCredit() {
    if (!invoice) return;
    setError(null);
    setCreditAmountStr(String(balanceDue(invoice)));
    setCreditReason('');
    setCreditOpen(true);
  }
  async function addCredit() {
    if (!invoice) return;
    const amount = Number(creditAmountStr);
    if (!Number.isFinite(amount) || amount <= 0) { setError('Credit amount must be a positive number.'); return; }
    setBusy('credit');
    const { error } = await supabase.from('invoice_credits').insert({
      workspace_id: workspace.id,
      invoice_id: invoice.id,
      amount,
      reason: creditReason.trim() || null,
    });
    setBusy(null);
    if (error) { setError(error.message); return; }
    setCreditOpen(false);
    await syncPaymentLink(invoice.id, invoice.invoice_number);
    logActivity({
      action: 'updated', entity_type: 'invoice', entity_id: invoice.id,
      entity_label: invoice.invoice_number, diff: { credit_added: amount, reason: creditReason.trim() || null },
    });
    await load();
  }
  async function deleteCredit(creditId: string) {
    if (!invoice) return;
    setBusy('delcredit');
    const { error } = await supabase.from('invoice_credits').delete().eq('id', creditId);
    setBusy(null);
    if (error) { setError(error.message); return; }
    await backToDraftIfNeverSent(invoice.id);
    await restorePaymentLink(invoice.id, invoice.invoice_number);
    logActivity({
      action: 'updated', entity_type: 'invoice', entity_id: invoice.id,
      entity_label: invoice.invoice_number, diff: { credit_removed: creditId },
    });
    await load();
  }

  async function deletePayment(paymentId: string) {
    if (!invoice) return;
    setBusy('delpay');
    const { error } = await supabase.from('invoice_payments').delete().eq('id', paymentId);
    setBusy(null);
    if (error) { setError(error.message); return; }
    await backToDraftIfNeverSent(invoice.id);
    await restorePaymentLink(invoice.id, invoice.invoice_number);
    logActivity({
      action: 'reopened',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_label: invoice.invoice_number,
      diff: { removed_payment: paymentId },
    });
    await load();
  }

  async function reopenInvoice() {
    if (!invoice) return;
    setBusy('reopen');
    // Remove all payments; the recalc trigger reverts the invoice to 'sent'
    // (effectiveStatus() re-derives 'overdue' on read) and clears paid fields.
    const { data: removed, error } = await supabase
      .from('invoice_payments')
      .delete()
      .eq('invoice_id', invoice.id)
      .select('id');
    if (error) {
      setBusy(null);
      setError(error.message);
      return;
    }
    // An invoice marked paid from the list used to get no payment row, so removing none recalculates nothing.
    if (!removed?.length && Number(invoice.credited_amount ?? 0) < Number(invoice.total)) {
      const { error: e } = await supabase.from('invoices')
        .update({ status: 'sent', paid_amount: null, paid_at: null, paid_method: null })
        .eq('id', invoice.id);
      if (e) { setBusy(null); setError(e.message); return; }
    }
    await backToDraftIfNeverSent(invoice.id);
    logActivity({
      action: 'reopened',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_label: invoice.invoice_number,
    });
    await restorePaymentLink(invoice.id, invoice.invoice_number);
    setBusy(null);
    await load();
  }

  /** A void invoice keeps its payments and credits, so its status comes back from them. */
  async function reopenVoid() {
    if (!invoice) return;
    setBusy('reopen');
    const settled = [...payments, ...credits].reduce((sum, row) => sum + Number(row.amount), 0);
    const back = settled > 0
      ? (settled >= Number(invoice.total) - 0.005 ? 'paid' : 'partial')
      : (invoice.sent_at ? 'sent' : 'draft');
    const { error } = await supabase.from('invoices').update({ status: back }).eq('id', invoice.id);
    if (error) { setBusy(null); setError(error.message); return; }
    logActivity({ action: 'reopened', entity_type: 'invoice', entity_id: invoice.id, entity_label: invoice.invoice_number, diff: { from: 'void' } });
    await restorePaymentLink(invoice.id, invoice.invoice_number);
    setBusy(null);
    await load();
  }

  async function generatePaymentLink() {
    if (!invoice) return;
    setBusy('link');
    setError(null);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/payment-link`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error ?? 'Could not generate payment link');
      }
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  /**
   * Manually fire the next unsent reminder stage right now, bypassing the
   * cron's schedule. Useful when the operator notices the email hasn't
   * been opened in 5 days and wants to push without editing the schedule.
   *
   * Server route picks the next unsent stage automatically based on the
   * invoice's due_date and the reminder history, so the operator doesn't
   * need to pick the stage — they just click and we send the right one.
   */
  async function sendReminderNow() {
    if (!invoice) return;
    setBusy('remind');
    setError(null);
    try {
      const res = await fetch(`/api/invoices/${invoice.id}/remind`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error ?? 'Could not send reminder');
      setInfo(`Reminder sent · ${body.stage ?? 'next stage'}.`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function toggleReminders(next: boolean) {
    if (!invoice) return;
    setBusy('reminders');
    const { error } = await supabase
      .from('invoices')
      .update({ reminders_enabled: next })
      .eq('id', invoice.id);
    setBusy(null);
    if (error) {
      setError(error.message);
      return;
    }
    await load();
  }

  async function markVoid() {
    if (!invoice) return;
    if (!window.confirm('Mark this invoice as void? This is reversible — you can reopen later.')) return;
    setBusy('void');
    const { error } = await supabase.from('invoices').update({ status: 'void' }).eq('id', invoice.id);
    if (error) { setBusy(null); setError(error.message); return; }
    // Kill the Stripe link so no one pays a void invoice
    await turnOffPaymentLink(invoice.id, invoice.invoice_number);
    setBusy(null);
    logActivity({
      action: 'voided',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_label: invoice.invoice_number,
    });
    const prevStatus = invoice.status;
    toast.show({
      message: `Voided ${invoice.invoice_number}.`,
      undo: async () => {
        const { error: undoErr } = await supabase
          .from('invoices')
          .update({ status: prevStatus })
          .eq('id', invoice.id);
        if (undoErr) return;
        logActivity({
          action: 'reopened',
          entity_type: 'invoice',
          entity_id: invoice.id,
          entity_label: invoice.invoice_number,
          diff: { via: 'undo' },
        });
        await restorePaymentLink(invoice.id, invoice.invoice_number);
        await load();
      },
    });
    await load();
  }

  /**
   * Soft delete — sets deleted_at instead of removing the row. The
   * operator can restore from the Trash view. Hard-delete is reserved
   * for never-sent drafts; the destroy() flow now confirms with the
   * "soft delete + restore later" framing to encourage the safer path.
   */
  async function destroy() {
    if (!invoice) return;
    if (!window.confirm(`Move invoice ${invoice.invoice_number} to trash? You can restore it from the "Show deleted" toggle on the invoice list.`)) return;
    setBusy('delete');
    // Deactivate the Stripe link BEFORE soft-deleting the row — once
    // it's in trash we still don't want anyone hitting the pay URL.
    await turnOffPaymentLink(invoice.id, invoice.invoice_number);
    const { error } = await supabase
      .from('invoices')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', invoice.id);
    setBusy(null);
    if (error) { setError(error.message); return; }
    logActivity({
      action: 'deleted',
      entity_type: 'invoice',
      entity_id: invoice.id,
      entity_label: invoice.invoice_number,
    });
    // Toast lives on the list page so the operator can undo from there.
    // We pre-shove the toast via sessionStorage so the list pickup it
    // up on mount — bouncing through the router would lose the in-
    // memory toast state.
    try {
      sessionStorage.setItem('billing.pending_toast', JSON.stringify({
        kind: 'invoice_deleted',
        id: invoice.id,
        label: invoice.invoice_number,
      }));
    } catch { /* private mode — fine, no undo toast */ }
    router.push('/billing/invoices');
  }

  // ── Edit mode ───────────────────────────────────────────────────────────

  function startEdit() {
    if (!invoice) return;
    setDraft(JSON.parse(JSON.stringify(invoice)));
    setEditing(true);
    setError(null);
    setInfo(null);
  }

  function cancelEdit() {
    setDraft(null);
    setEditing(false);
  }

  async function saveEdit() {
    if (!draft) return;
    setBusy('save');
    const totals = calculateTotals(draft.line_items, draft.tax_rate);
    const { error: e1 } = await supabase
      .from('invoices')
      .update({
        client_name: draft.client_name.trim(),
        client_email: draft.client_email.trim().toLowerCase(),
        client_company: draft.client_company?.trim() || null,
        client_address: draft.client_address?.trim() || null,
        issue_date: draft.issue_date,
        due_date: draft.due_date,
        payment_terms: draft.payment_terms?.trim() || 'Net 30',
        property_reference: draft.property_reference?.trim() || null,
        tax_rate: draft.tax_rate,
        subtotal: totals.subtotal,
        tax_amount: totals.tax_amount,
        total: totals.total,
        notes: draft.notes?.trim() || null,
        internal_notes: draft.internal_notes?.trim() || null,
        stripe_payment_link_url: draft.stripe_payment_link_url?.trim() || null,
        email_subject: draft.email_subject?.trim() || null,
        email_message: draft.email_message?.trim() || null,
        // Only touched when edited, so saving an unrelated change never depends on the cc_email column existing.
        ...((draft.cc_email?.trim().toLowerCase() || null) !== (invoice?.cc_email ?? null)
          ? { cc_email: draft.cc_email?.trim().toLowerCase() || null }
          : {}),
      })
      .eq('id', draft.id);
    if (e1) { setBusy(null); setError(e1.message); return; }

    // Wipe + reinsert line items — simple and reliable for the editing scale
    await supabase.from('invoice_line_items').delete().eq('invoice_id', draft.id);
    const rows = draft.line_items
      .filter(it => it.description.trim())
      .map((it, sort_order) => ({
        workspace_id: workspace.id,
        invoice_id: draft.id,
        description: it.description.trim(),
        quantity: Number(it.quantity) || 0,
        rate: Number(it.rate) || 0,
        amount: lineAmount(it),
        sort_order,
      }));
    if (rows.length > 0) {
      const { error: e2 } = await supabase.from('invoice_line_items').insert(rows);
      if (e2) { setBusy(null); setError(e2.message); return; }
    }

    // Audit trail: record what changed. Editing a sent invoice after the
    // client received it is allowed but must be traceable; settled
    // (paid/void) invoices are frozen at the DB level (migration 0044).
    if (invoice) {
      const before = invoice;
      const changes: Record<string, { from: unknown; to: unknown }> = {};
      const track = (key: string, from: unknown, to: unknown) => {
        if (from !== to) changes[key] = { from, to };
      };
      track('total', Number(before.total), totals.total);
      track('subtotal', Number(before.subtotal), totals.subtotal);
      track('tax_rate', Number(before.tax_rate), draft.tax_rate);
      track('client_name', before.client_name, draft.client_name.trim());
      track('client_email', before.client_email, draft.client_email.trim().toLowerCase());
      track('issue_date', before.issue_date, draft.issue_date);
      track('due_date', before.due_date, draft.due_date);
      track('line_items', before.line_items.length, rows.length);
      if (Object.keys(changes).length > 0) {
        logActivity({
          action: 'updated',
          entity_type: 'invoice',
          entity_id: draft.id,
          entity_label: draft.invoice_number,
          diff: { status: before.status, changed: changes },
        });
      }
    }

    await syncPaymentLink(draft.id, draft.invoice_number);

    setBusy(null);
    setEditing(false);
    setDraft(null);
    await load();
  }

  function updDraftItem(i: number, patch: Partial<InvoiceLineItem>) {
    if (!draft) return;
    setDraft({
      ...draft,
      line_items: draft.line_items.map((it, idx) =>
        idx === i ? { ...it, ...patch, amount: lineAmount({ ...it, ...patch }) } : it,
      ),
    });
  }

  function addDraftLine() {
    if (!draft) return;
    setDraft({
      ...draft,
      line_items: [
        ...draft.line_items,
        { description: '', quantity: 1, rate: 0, amount: 0, sort_order: draft.line_items.length },
      ],
    });
  }

  function removeDraftLine(i: number) {
    if (!draft || draft.line_items.length === 1) return;
    setDraft({ ...draft, line_items: draft.line_items.filter((_, idx) => idx !== i) });
  }

  const view = editing && draft ? draft : invoice;
  const totals = useMemo(
    () => view ? calculateTotals(view.line_items, view.tax_rate) : { subtotal: 0, tax_amount: 0, total: 0 },
    [view],
  );

  // Compute the effective (subject, message) that would actually send today,
  // following the same resolution order as the server's send route:
  //   1. Per-invoice override (email_subject / email_message on the row)
  //   2. Global template substituted against this invoice
  //
  // Then render that into the preview iframe via buildInvoiceEmailPreview.
  // The workspace W-9 goes out with every invoice, so the preview lists it too.
  const [previewW9, setPreviewW9] = useState<string | null>(null);
  useEffect(() => {
    supabase.from('invoice_settings').select('w9_storage_path, w9_filename').eq('workspace_id', workspace.id).maybeSingle()
      .then(({ data }) => setPreviewW9(data?.w9_storage_path ? (data.w9_filename || 'W-9.pdf') : null));
  }, [workspace.id]);

  const previewHtml = useMemo(() => {
    if (!view) return '';
    const subject = view.email_subject || substituteTemplate(emailTemplate.default_subject, view);
    const message = view.email_message || substituteTemplate(emailTemplate.default_message, view);
    return buildInvoiceEmailPreview({ invoice: view, subject, message, extraAttachments: previewW9 ? [previewW9] : [] });
  }, [view, emailTemplate, previewW9]);

  if (!invoice && !error) {
    return <div className="min-h-screen bg-background-cream flex items-center justify-center text-foreground-muted">Loading…</div>;
  }
  if (!invoice) {
    return (
      <div className="min-h-screen bg-background-cream flex items-center justify-center">
        <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6">{error}</div>
      </div>
    );
  }

  return (
    <main className="min-h-screen bg-background-cream pb-20">
      <header className="border-b border-border bg-white">
        <div className="mx-auto max-w-6xl pl-16 pr-6 lg:px-6 py-5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <Link href="/billing/invoices" className="inline-flex items-center gap-1.5 text-body-sm text-foreground-muted hover:text-primary">
              <ArrowLeft className="h-4 w-4" /> Invoices
            </Link>
            <span className="text-foreground-muted">/</span>
            <h1 className="font-heading text-heading-md font-bold text-primary truncate flex items-center gap-2 flex-wrap">
              <span className="font-mono">{invoice.invoice_number}</span>
              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-caption font-semibold border ${statusStyle.className}`}>
                {statusStyle.label}
              </span>
              {invoice.recurring_template_id && (
                <Link
                  href={`/billing/recurring/${invoice.recurring_template_id}`}
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-caption font-semibold border bg-gold/10 text-gold-dark border-gold/30 hover:bg-gold/20"
                  title="Part of a recurring template"
                >
                  <Repeat className="h-3 w-3" /> Recurring
                </Link>
              )}
            </h1>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {editing ? (
              <>
                <button type="button" onClick={cancelEdit} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-foreground-muted hover:text-primary">
                  <X className="h-4 w-4" /> Cancel
                </button>
                <button type="button" onClick={saveEdit} disabled={busy === 'save'} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-body-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-60">
                  <Save className="h-4 w-4" /> {busy === 'save' ? 'Saving…' : 'Save'}
                </button>
              </>
            ) : (
              <>
                <a href={`/api/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-primary hover:border-primary">
                  <Download className="h-4 w-4" /> PDF
                </a>
                {/* Duplicate — always available regardless of status. The
                    most common use: re-billing the same client for the same
                    retainer next month without setting up a recurring
                    template. Carries client + line items + tax to /new. */}
                <Link
                  href={`/billing/invoices/new?clone=${invoice.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-primary hover:border-primary"
                  title="Create a new invoice prefilled with this invoice's client + line items"
                >
                  <Copy className="h-4 w-4" /> Duplicate
                </Link>
                {status !== 'paid' && status !== 'void' && (
                  <>
                    <button type="button" onClick={startEdit} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-primary hover:border-primary">
                      <Pencil className="h-4 w-4" /> Edit
                    </button>
                    <button type="button" onClick={openCompose} disabled={busy === 'send'} className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-body-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-60">
                      <Send className="h-4 w-4" /> {invoice.sent_at ? 'Resend' : 'Send'}
                    </button>
                    <button type="button" onClick={openMarkPaid} disabled={busy === 'paid'} className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-4 py-2 text-body-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60">
                      <CheckCircle className="h-4 w-4" /> Mark paid
                    </button>
                  </>
                )}
                {(status === 'paid' || (status === 'void' && !invoice.deleted_at)) && (
                  <button type="button" onClick={status === 'void' ? reopenVoid : reopenInvoice} disabled={busy === 'reopen'} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-foreground-muted hover:text-primary disabled:opacity-60">
                    <RotateCw className="h-4 w-4" /> Reopen
                  </button>
                )}
                {status !== 'void' && status !== 'paid' && (
                  <button type="button" onClick={markVoid} disabled={busy === 'void'} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-foreground-muted hover:text-destructive disabled:opacity-60">
                    <Ban className="h-4 w-4" /> Void
                  </button>
                )}
                {invoice.deleted_at ? (
                  <button
                    type="button"
                    onClick={async () => {
                      setBusy('restore');
                      const { error: e } = await supabase
                        .from('invoices')
                        .update({ deleted_at: null })
                        .eq('id', invoice.id);
                      if (e) { setBusy(null); setError(e.message); return; }
                      await restorePaymentLink(invoice.id, invoice.invoice_number);
                      setBusy(null);
                      logActivity({
                        action: 'restored',
                        entity_type: 'invoice',
                        entity_id: invoice.id,
                        entity_label: invoice.invoice_number,
                      });
                      setInfo('Restored from trash.');
                      await load();
                    }}
                    disabled={busy === 'restore'}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-green-300 bg-white px-4 py-2 text-body-sm text-green-700 hover:bg-green-50 disabled:opacity-60"
                  >
                    Restore
                  </button>
                ) : (
                  <button type="button" onClick={destroy} disabled={busy === 'delete'} className="inline-flex items-center justify-center h-9 w-9 rounded-lg border border-border bg-white text-foreground-muted hover:text-destructive hover:border-destructive disabled:opacity-60" aria-label="Move invoice to trash">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-6xl px-6 py-8 space-y-6">
        {error && (
          <div className="flex items-start gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-body-sm text-destructive">
            <AlertTriangle className="h-5 w-5 shrink-0 mt-0.5" /> <div>{error}</div>
          </div>
        )}
        {info && (
          <div className="flex items-start gap-3 rounded-lg border border-green-200 bg-green-50 p-4 text-body-sm text-green-800">
            <CheckCircle className="h-5 w-5 shrink-0 mt-0.5" /> <div>{info}</div>
          </div>
        )}

        {view && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <section className="lg:col-span-1 space-y-6">
              <Card title="Bill to">
                {editing ? (
                  <>
                    <Field label="Client name *"><input className={inputCls} value={view.client_name} onChange={e => setDraft(d => d && ({ ...d, client_name: e.target.value }))} /></Field>
                    <Field label="Email *"><input className={inputCls} type="email" value={view.client_email} onChange={e => setDraft(d => d && ({ ...d, client_email: e.target.value }))} /></Field>
                    <Field label="Company"><input className={inputCls} value={view.client_company ?? ''} onChange={e => setDraft(d => d && ({ ...d, client_company: e.target.value }))} /></Field>
                    <Field label="Billing address"><textarea className={inputCls} rows={3} value={view.client_address ?? ''} onChange={e => setDraft(d => d && ({ ...d, client_address: e.target.value }))} /></Field>
                  </>
                ) : (
                  <div className="space-y-1 text-body-sm">
                    <div className="font-semibold text-primary">{view.client_name}</div>
                    {view.client_company && <div className="text-foreground-muted">{view.client_company}</div>}
                    {view.client_address && <div className="text-foreground-muted whitespace-pre-line">{view.client_address}</div>}
                    <div className="text-gold-dark"><a href={`mailto:${view.client_email}`} className="hover:underline">{view.client_email}</a></div>
                  </div>
                )}
              </Card>

              <Card title="Dates & terms">
                {editing ? (
                  <>
                    <Field label="Issue date"><input className={inputCls} type="date" value={view.issue_date} onChange={e => setDraft(d => d && ({ ...d, issue_date: e.target.value }))} /></Field>
                    <Field label="Due date"><input className={inputCls} type="date" value={view.due_date} onChange={e => setDraft(d => d && ({ ...d, due_date: e.target.value }))} /></Field>
                    <Field label="Payment terms"><input className={inputCls} value={view.payment_terms ?? ''} onChange={e => setDraft(d => d && ({ ...d, payment_terms: e.target.value }))} /></Field>
                    <Field label="Property reference"><input className={inputCls} value={view.property_reference ?? ''} onChange={e => setDraft(d => d && ({ ...d, property_reference: e.target.value }))} /></Field>
                  </>
                ) : (
                  <dl className="space-y-2 text-body-sm">
                    <Row label="Issued" value={formatDate(view.issue_date)} />
                    <Row label="Due" value={formatDate(view.due_date)} />
                    <Row label="Terms" value={view.payment_terms ?? 'Net 30'} />
                    {view.property_reference && <Row label="Property" value={view.property_reference} />}
                    {invoice.sent_at && <Row label="Sent" value={formatDate(invoice.sent_at.slice(0, 10))} />}
                    {invoice.paid_at && <Row label="Paid" value={`${formatDate(invoice.paid_at.slice(0, 10))} · ${invoice.paid_method ?? '—'} · ${formatMoney(invoice.paid_amount ?? invoice.total)}`} />}
                    {balanceDue(invoice) > 0.005 && (
                      <Row label="Balance due" value={formatMoney(balanceDue(invoice))} />
                    )}
                  </dl>
                )}
              </Card>

              {payments.length > 0 && (
                <Card title="Payments">
                  <ul className="space-y-2">
                    {payments.map(p => (
                      <li key={p.id} className="flex items-start justify-between gap-2 text-body-sm">
                        <div>
                          <div className="font-medium text-primary">{formatMoney(Number(p.amount))} · {p.method ?? '—'}</div>
                          <div className="text-caption text-foreground-muted">
                            {formatDate(p.paid_at)}{p.source !== 'manual' ? ` · ${p.source}` : ''}{p.notes ? ` · ${p.notes}` : ''}
                          </div>
                        </div>
                        {invoice.status !== 'void' && (
                          <button
                            type="button"
                            onClick={() => deletePayment(p.id)}
                            disabled={busy === 'delpay'}
                            className="shrink-0 text-caption text-destructive hover:underline disabled:opacity-50"
                            aria-label="Remove payment"
                          >
                            Remove
                          </button>
                        )}
                      </li>
                    ))}
                    <li className="flex items-center justify-between border-t border-border pt-2 text-body-sm font-semibold">
                      <span>Balance due</span>
                      <span className={balanceDue(invoice) > 0.005 ? 'text-primary' : 'text-green-700'}>{formatMoney(balanceDue(invoice))}</span>
                    </li>
                  </ul>
                </Card>
              )}

              {invoice.status !== 'draft' && invoice.status !== 'void' && (
                <Card title="Credits">
                  {credits.length > 0 && (
                    <ul className="space-y-2 mb-3">
                      {credits.map(cr => (
                        <li key={cr.id} className="flex items-start justify-between gap-2 text-body-sm">
                          <div>
                            <div className="font-medium text-primary">−{formatMoney(Number(cr.amount))}</div>
                            <div className="text-caption text-foreground-muted">{formatDate(cr.issued_at)}{cr.reason ? ` · ${cr.reason}` : ''}</div>
                          </div>
                          <button
                            type="button"
                            onClick={() => deleteCredit(cr.id)}
                            disabled={busy === 'delcredit'}
                            className="shrink-0 text-caption text-destructive hover:underline disabled:opacity-50"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {creditOpen ? (
                    <div className="space-y-2">
                      <input type="number" min="0" step="0.01" className={inputCls} value={creditAmountStr} onChange={e => setCreditAmountStr(e.target.value)} placeholder="Amount" autoFocus />
                      <input className={inputCls} value={creditReason} onChange={e => setCreditReason(e.target.value)} placeholder="Reason (e.g. goodwill, overbilled)" />
                      <div className="flex gap-2">
                        <button type="button" onClick={addCredit} disabled={busy === 'credit' || !Number(creditAmountStr)} className="rounded-lg bg-gold px-3 py-1.5 text-body-sm font-semibold text-primary hover:bg-gold-light disabled:opacity-60">
                          {busy === 'credit' ? 'Adding…' : 'Add credit'}
                        </button>
                        <button type="button" onClick={() => setCreditOpen(false)} className="rounded-lg border border-border px-3 py-1.5 text-body-sm text-foreground-muted hover:bg-background-cream">Cancel</button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" onClick={openCredit} className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-body-sm font-semibold text-primary hover:bg-background-cream">
                      + Add credit
                    </button>
                  )}
                </Card>
              )}

              <Card title="Payment link">
                {editing ? (
                  <Field label="Stripe payment link URL"><input className={inputCls} value={view.stripe_payment_link_url ?? ''} onChange={e => setDraft(d => d && ({ ...d, stripe_payment_link_url: e.target.value }))} placeholder="https://buy.stripe.com/..." /></Field>
                ) : view.stripe_payment_link_url ? (
                  <div className="space-y-2">
                    <a href={view.stripe_payment_link_url} target="_blank" rel="noopener noreferrer" className="block text-body-sm text-gold-dark hover:underline break-all">
                      {view.stripe_payment_link_url}
                    </a>
                    <p className="text-caption text-foreground-muted">Bank transfer (ACH) only. Stripe will auto-mark this invoice paid when the customer checks out.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <p className="text-caption text-foreground-muted">No payment link yet. Generate one for bank (ACH) checkout, or paste a manually-created Stripe link via Edit.</p>
                    <button
                      type="button"
                      onClick={generatePaymentLink}
                      disabled={busy === 'link' || invoice.status === 'paid' || invoice.status === 'void'}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-gold px-3 py-1.5 text-body-sm font-semibold text-primary hover:bg-gold-light disabled:opacity-60"
                    >
                      {busy === 'link' ? 'Creating…' : 'Generate Stripe payment link'}
                    </button>
                  </div>
                )}
              </Card>

              <AttachmentsCard invoiceId={invoice.id} workspaceId={invoice.workspace_id} locked={invoice.status === 'void'} />

              {/* Payment reminders — only relevant once the invoice has been
                  sent. Drafts don't get reminders. */}
              {invoice.status !== 'draft' && invoice.status !== 'void' && (
                <Card title="Payment reminders">
                  {/* Per-invoice toggle. The `reminders_enabled` column is
                      added by migration 0013 — if it's missing, default to
                      true. Disabling stops the cron from firing further
                      reminders for this client. */}
                  <label className="flex items-start gap-3 rounded-lg border border-border p-3 cursor-pointer hover:border-gold/50 transition-colors">
                    <input
                      type="checkbox"
                      checked={invoice.reminders_enabled !== false}
                      onChange={e => toggleReminders(e.target.checked)}
                      disabled={busy === 'reminders' || editing}
                      className="mt-0.5 h-4 w-4 rounded text-gold focus:ring-gold-dark"
                    />
                    <div>
                      <div className="text-body-sm font-semibold text-primary">Auto-send reminders</div>
                      <div className="text-caption text-foreground-muted">Cron checks daily and emails this client at each stage below — until the invoice is paid.</div>
                    </div>
                  </label>

                  <div className="mt-3 space-y-1.5">
                    {REMINDER_STAGES.map(def => {
                      const log = reminders.find(r => r.stage === def.stage);
                      const sent = !!log;
                      const sentDate = log ? new Date(log.sent_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
                      return (
                        <div key={def.stage} className="flex items-center justify-between gap-2 text-caption">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${sent ? 'bg-green-600' : 'bg-foreground-subtle'}`} />
                            <span className={`truncate ${sent ? 'text-primary' : 'text-foreground-muted'}`}>{def.label}</span>
                          </div>
                          {sent ? (
                            <span className="text-foreground-muted shrink-0">Sent {sentDate}</span>
                          ) : (
                            <span className="text-foreground-muted/60 shrink-0">Scheduled</span>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Manual fire — picks the next unsent stage server-side
                      and emails it now. Useful when the cron's schedule is
                      too patient and the operator wants to nudge the client
                      ahead of the next trigger date. */}
                  {invoice.reminders_enabled !== false && reminders.length < REMINDER_STAGES.length && (
                    <button
                      type="button"
                      onClick={sendReminderNow}
                      disabled={busy === 'remind'}
                      className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-gold/40 bg-gold/5 px-3 py-1.5 text-caption font-semibold text-gold-dark hover:bg-gold/10 disabled:opacity-60"
                    >
                      <BellRing className="h-3.5 w-3.5" />
                      {busy === 'remind' ? 'Sending…' : 'Send reminder now'}
                    </button>
                  )}
                </Card>
              )}

              {/* Email open tracking — populated by the Resend webhook.
                  Only shown after the invoice has been sent at least once. */}
              {invoice.status !== 'draft' && invoice.status !== 'void' && (
                <Card title="Email tracking">
                  {!invoice.last_email_message_id ? (
                    <p className="text-body-sm text-foreground-muted">
                      No tracking message id on file. Send (or re-send) the invoice to start tracking opens.
                    </p>
                  ) : ((invoice.open_count ?? 0) > 0 || views.length > 0) ? (
                    <div className="space-y-2 text-body-sm">
                      {(() => {
                        const h = trackingHeadline();
                        const green = !h || h.tone === 'green';
                        return (
                          <div className={`inline-flex items-center gap-2 px-2 py-1 rounded-md border font-semibold ${green ? 'bg-green-50 border-green-200 text-green-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
                            <CheckCircle className="h-4 w-4" />
                            {h ? h.text : `Opened ${invoice.open_count} time${invoice.open_count !== 1 ? 's' : ''}`}
                          </div>
                        );
                      })()}
                      <Row label="First open" value={invoice.first_opened_at ? new Date(invoice.first_opened_at).toLocaleString() : '—'} />
                      <Row label="Most recent" value={invoice.last_opened_at ? new Date(invoice.last_opened_at).toLocaleString() : '—'} />
                      {renderRecipientBreakdown()}
                      {emailEvents.length > 0 && (
                        <details className="mt-3">
                          <summary className="cursor-pointer text-caption text-gold-dark font-semibold hover:text-gold">
                            Activity log ({emailEvents.length} event{emailEvents.length !== 1 ? 's' : ''})
                          </summary>
                          <ul className="mt-2 space-y-1.5 text-caption">
                            {emailEvents.map(ev => (
                              <li key={ev.id} className="flex items-center justify-between gap-2 border-b border-border pb-1.5 last:border-0">
                                <span className="text-foreground-muted">
                                  {new Date(ev.occurred_at).toLocaleString()}
                                  {ev.recipient_email ? <span className="text-primary"> · {ev.recipient_email}</span> : null}
                                  {describeEventSource(ev) ? <span> · {describeEventSource(ev)}</span> : null}
                                </span>
                                <span className="font-mono text-primary">
                                  {ev.event_type.replace('email.', '')}
                                </span>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <div className="inline-flex items-center gap-2 px-2 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-900 font-medium text-body-sm">
                        Not yet opened
                      </div>
                      {renderRecipientBreakdown()}
                      <p className="text-caption text-foreground-muted">
                        We'll record the open here as soon as the client loads the email. Some email clients block tracking images for privacy — if you suspect they read it but it doesn't show, that's why.
                      </p>
                    </div>
                  )}
                  {emailEvents.some(ev => ev.event_type === 'email.bounced' || ev.event_type === 'email.complained') && (
                    <p className="mt-3 text-caption text-red-700">
                      ⚠ A bounce or complaint was reported for this invoice. Check the activity log above.
                    </p>
                  )}
                </Card>
              )}
            </section>

            <section className="lg:col-span-2 space-y-6">
              <Card title="Line items">
                {editing ? (
                  <>
                    <div className="space-y-3">
                      {view.line_items.map((it, i) => (
                        <div key={i} className="grid grid-cols-12 gap-2 items-start">
                          <input className={`${inputCls} col-span-12 sm:col-span-6`} value={it.description} onChange={e => updDraftItem(i, { description: e.target.value })} />
                          <input className={`${inputCls} col-span-3 sm:col-span-1`} type="number" min="0" step="0.01" value={it.quantity || ''} onChange={e => updDraftItem(i, { quantity: Number(e.target.value) || 0 })} />
                          <input className={`${inputCls} col-span-4 sm:col-span-2`} type="number" min="0" step="0.01" value={it.rate || ''} onChange={e => updDraftItem(i, { rate: Number(e.target.value) || 0 })} />
                          <div className="col-span-4 sm:col-span-2 text-right py-2.5 font-mono text-body-sm">{formatMoney(it.amount)}</div>
                          <button type="button" onClick={() => removeDraftLine(i)} disabled={view.line_items.length === 1} className="col-span-1 inline-flex items-center justify-center h-10 w-10 rounded-lg text-foreground-muted hover:text-destructive hover:bg-destructive/5 disabled:opacity-30">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      ))}
                    </div>
                    <button type="button" onClick={addDraftLine} className="mt-3 text-body-sm font-semibold text-gold-dark hover:text-gold">+ Add line</button>
                  </>
                ) : (
                  <table className="w-full text-body-sm">
                    <thead>
                      <tr className="text-left text-caption uppercase tracking-widest text-foreground-muted border-b border-border">
                        <th className="py-2 font-semibold">Description</th>
                        <th className="py-2 font-semibold text-right">Qty</th>
                        <th className="py-2 font-semibold text-right">Rate</th>
                        <th className="py-2 font-semibold text-right">Amount</th>
                      </tr>
                    </thead>
                    <tbody>
                      {view.line_items.map(it => (
                        <tr key={it.id ?? it.sort_order} className="border-b border-border last:border-0">
                          <td className="py-3 text-primary">{it.description}</td>
                          <td className="py-3 text-right font-mono text-foreground-muted">{it.quantity}</td>
                          <td className="py-3 text-right font-mono text-foreground-muted">{formatMoney(it.rate)}</td>
                          <td className="py-3 text-right font-mono font-semibold text-primary">{formatMoney(it.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </Card>

              <Card title="Totals">
                <div className="flex justify-end">
                  <div className="w-full max-w-sm space-y-2 text-body-sm">
                    <div className="flex justify-between"><span className="text-foreground-muted">Subtotal</span><span className="font-mono">{formatMoney(totals.subtotal)}</span></div>
                    <div className="flex justify-between items-center gap-3">
                      <label className="text-foreground-muted flex items-center gap-2">
                        Tax rate
                        {editing ? (
                          <input className="w-20 rounded border border-border px-2 py-1 text-right font-mono text-body-sm" type="number" min="0" max="100" step="0.001" value={view.tax_rate ? (view.tax_rate * 100).toString() : ''} onChange={e => setDraft(d => d && ({ ...d, tax_rate: (Number(e.target.value) || 0) / 100 }))} placeholder="0" />
                        ) : (
                          <span className="font-mono">{view.tax_rate ? `${(view.tax_rate * 100).toFixed(2).replace(/\.?0+$/, '')}%` : '0%'}</span>
                        )}
                      </label>
                      <span className="font-mono">{formatMoney(totals.tax_amount)}</span>
                    </div>
                    <div className="flex justify-between pt-2 border-t-2 border-gold">
                      <span className="font-heading text-heading-sm font-bold text-primary">Total</span>
                      <span className="font-heading text-heading-sm font-bold text-gold-dark font-mono">{formatMoney(totals.total)}</span>
                    </div>
                  </div>
                </div>
              </Card>

              <Card title="Notes">
                {editing ? (
                  <>
                    <Field label="Memo shown on the invoice"><textarea className={inputCls} rows={3} value={view.notes ?? ''} onChange={e => setDraft(d => d && ({ ...d, notes: e.target.value }))} /></Field>
                    <Field label="Internal notes (admins only)"><textarea className={inputCls} rows={2} value={view.internal_notes ?? ''} onChange={e => setDraft(d => d && ({ ...d, internal_notes: e.target.value }))} /></Field>
                  </>
                ) : (
                  <div className="space-y-3 text-body-sm">
                    {view.notes ? (
                      <div>
                        <p className="text-caption uppercase tracking-widest text-foreground-muted mb-1">Memo</p>
                        <p className="text-primary whitespace-pre-line">{view.notes}</p>
                      </div>
                    ) : <p className="text-caption text-foreground-muted">No memo on the client-facing invoice.</p>}
                    {view.internal_notes && (
                      <div className="pt-3 border-t border-border">
                        <p className="text-caption uppercase tracking-widest text-foreground-muted mb-1">Internal (admins only)</p>
                        <p className="text-primary whitespace-pre-line">{view.internal_notes}</p>
                      </div>
                    )}
                  </div>
                )}
              </Card>

              {/* Email override card — what the client sees when this invoice is sent. */}
              <Card title="Email">
                {editing ? (
                  <>
                    <p className="text-caption text-foreground-muted">
                      Custom subject + message for this invoice only. Leave blank to use the global template at send time.
                    </p>
                    <Field label="CC (this invoice only)">
                      <input
                        type="email"
                        className={inputCls}
                        value={view.cc_email ?? ''}
                        onChange={e => setDraft(d => d && ({ ...d, cc_email: e.target.value }))}
                        placeholder="Optional — copied when this invoice is emailed"
                      />
                    </Field>
                    <Field label="Subject">
                      <input
                        className={inputCls}
                        value={view.email_subject ?? ''}
                        onChange={e => setDraft(d => d && ({ ...d, email_subject: e.target.value }))}
                        placeholder="Leave blank to use global template"
                      />
                    </Field>
                    <Field label="Message">
                      <textarea
                        className={`${inputCls} font-mono text-caption`}
                        rows={8}
                        value={view.email_message ?? ''}
                        onChange={e => setDraft(d => d && ({ ...d, email_message: e.target.value }))}
                        placeholder="Leave blank to use global template"
                      />
                    </Field>
                  </>
                ) : view.email_subject || view.email_message || view.cc_email ? (
                  <div className="space-y-3 text-body-sm">
                    {view.cc_email && (
                      <div>
                        <p className="text-caption uppercase tracking-widest text-foreground-muted mb-1">
                          {invoice.sent_at ? 'CC\u2019d on send' : 'CC when sent'}
                        </p>
                        <p className="text-primary">{view.cc_email}</p>
                      </div>
                    )}
                    {view.email_subject && (
                      <div>
                        <p className="text-caption uppercase tracking-widest text-foreground-muted mb-1">Subject</p>
                        <p className="text-primary">{view.email_subject}</p>
                      </div>
                    )}
                    {view.email_message && (
                      <div>
                        <p className="text-caption uppercase tracking-widest text-foreground-muted mb-1">Message</p>
                        <p className="text-primary whitespace-pre-line text-caption font-mono">{view.email_message}</p>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-caption text-foreground-muted">
                    Using the global template. <Link href="/billing/invoices/settings" className="text-gold-dark hover:underline">Edit the default →</Link>
                  </p>
                )}

                {/* Live preview — same HTML the client would receive right
                    now. Resolves per-invoice override → global template
                    substituted, then renders into the sandboxed iframe.
                    Updates as you edit. */}
                <div className="pt-2">
                  <p className="text-caption uppercase tracking-widest text-foreground-muted mb-2">Preview · this is what the client sees</p>
                  <iframe
                    srcDoc={previewHtml}
                    title="Invoice email preview"
                    sandbox="allow-popups allow-popups-to-escape-sandbox"
                    className="w-full h-[640px] rounded-lg border border-border bg-background-cream"
                  />
                </div>
              </Card>
            </section>
          </div>
        )}
      </div>

      {/* Compose-before-send modal — wrapped in {invoice && ...} so the
          inner JSX (which dereferences invoice.X freely) is never built
          when invoice is null. ModalBase itself still gates on `open`. */}
      {invoice && (
      <ModalBase
        open={composeOpen}
        onClose={() => setComposeOpen(false)}
        disableClose={busy === 'send'}
        size="2xl"
        labelledBy="compose-title"
        backdropClassName="bg-black/50"
      >
            {/* Header */}
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-gold/15 text-gold">
                  <Mail className="h-4 w-4" />
                </span>
                <div>
                  <h2 id="compose-title" className="font-heading text-body font-bold text-primary">
                    Send invoice {invoice.invoice_number}
                  </h2>
                  <p className="text-caption text-foreground-muted">
                    Review and edit before sending
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !busy && setComposeOpen(false)}
                disabled={!!busy}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted hover:text-primary hover:bg-background-cream disabled:opacity-50"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-5 space-y-4">
              <div>
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1">To</span>
                <div className="rounded-lg bg-background-cream border border-border px-3 py-2.5 text-body-sm text-primary">
                  {invoice.client_email}
                </div>
              </div>

              <label className="block">
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1">CC (optional)</span>
                <input
                  type="email"
                  className={inputCls}
                  placeholder="zack@crecotx.com"
                  value={composeCc}
                  onChange={e => setComposeCc(e.target.value)}
                />
              </label>

              <label className="block">
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1">Subject</span>
                <input
                  type="text"
                  className={inputCls}
                  value={composeSubject}
                  onChange={e => setComposeSubject(e.target.value)}
                />
              </label>

              <label className="block">
                <span className="flex items-center justify-between text-caption uppercase tracking-widest text-foreground-muted mb-1">
                  <span>Message</span>
                  <button
                    type="button"
                    onClick={resetCompose}
                    className="text-caption normal-case tracking-normal text-gold-dark hover:text-gold"
                  >
                    Reset to template
                  </button>
                </span>
                <textarea
                  className={inputCls}
                  rows={10}
                  value={composeMessage}
                  onChange={e => setComposeMessage(e.target.value)}
                />
                <p className="mt-1.5 text-caption text-foreground-muted">
                  Goes above the auto-generated summary and Pay-online button. Edit the global default at{' '}
                  <Link href="/billing/invoices/settings" className="text-gold-dark hover:underline">/billing/invoices/settings</Link>.
                </p>
              </label>

              <div className="rounded-lg bg-background-cream/60 border border-border px-4 py-3 text-caption text-foreground-muted">
                <div className="font-semibold text-primary text-body-sm mb-1">Attached</div>
                <div>📎 {invoice.invoice_number}.pdf — full invoice rendered with line items, totals, and payment instructions</div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-6 py-4 border-t border-border bg-background-cream/40 flex items-center justify-between gap-3 rounded-b-2xl">
              <p className="text-caption text-foreground-muted">
                Sending will mark this invoice as <span className="font-semibold">Sent</span>.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setComposeOpen(false)}
                  disabled={!!busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-foreground-muted hover:text-primary disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmSend}
                  disabled={busy === 'send' || !composeSubject.trim() || !composeMessage.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-5 py-2 text-body-sm font-semibold text-white hover:bg-primary/90 disabled:opacity-60"
                >
                  <Send className="h-4 w-4" /> {busy === 'send' ? 'Sending…' : 'Send invoice'}
                </button>
              </div>
            </div>
      </ModalBase>
      )}

      {/* Mark-paid modal — same {invoice && ...} guard as above so the body
          can dereference invoice.X freely. */}
      {invoice && (
      <ModalBase
        open={markPaidOpen}
        onClose={() => setMarkPaidOpen(false)}
        disableClose={busy === 'paid'}
        size="md"
        labelledBy="markpaid-title"
        backdropClassName="bg-black/50"
      >
            <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-border">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-green-100 text-green-800">
                  <DollarSign className="h-4 w-4" />
                </span>
                <div>
                  <h2 id="markpaid-title" className="font-heading text-body font-bold text-primary">
                    Mark {invoice.invoice_number} paid
                  </h2>
                  <p className="text-caption text-foreground-muted">
                    Record the payment and close out this invoice
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !busy && setMarkPaidOpen(false)}
                disabled={!!busy}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-foreground-muted hover:text-primary hover:bg-background-cream disabled:opacity-50"
                aria-label="Close"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              {/* Method pills — keyboard-navigable, semantic radio behavior */}
              <div>
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-2">Method</span>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5" role="radiogroup" aria-label="Payment method">
                  {['Check', 'ACH', 'Stripe', 'Cash', 'Other'].map(m => {
                    const selected = paidMethod === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setPaidMethod(m)}
                        className={`rounded-lg border-2 px-3 py-2 text-body-sm font-semibold transition-colors ${
                          selected
                            ? 'border-gold bg-gold/5 text-primary'
                            : 'border-border bg-white text-foreground-muted hover:border-gold/50'
                        }`}
                      >
                        {m}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block">
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1">
                  Amount received <span className="text-foreground-muted/60 normal-case">· invoice total {formatMoney(invoice.total)}</span>
                </span>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-foreground-muted">$</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={paidAmountStr}
                    onChange={e => setPaidAmountStr(e.target.value)}
                    className={`${inputCls} pl-7 font-mono`}
                    autoFocus
                  />
                </div>
                {Number(paidAmountStr) > 0 && Math.abs(Number(paidAmountStr) - balanceDue(invoice)) > 0.005 && (
                  <p className="mt-1.5 text-caption text-amber-700">
                    {Number(paidAmountStr) < balanceDue(invoice)
                      ? `⚠ Partial payment — the invoice will be marked Partial with ${formatMoney(balanceDue(invoice) - Number(paidAmountStr))} still due.`
                      : '⚠ Amount exceeds the balance due — the invoice will be marked Paid in full.'}
                  </p>
                )}
              </label>

              <label className="block">
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1">Payment date</span>
                <input
                  type="date"
                  value={paidDate}
                  onChange={e => setPaidDate(e.target.value)}
                  className={inputCls}
                />
                {paidDateIsFuture ? (
                  <p className="mt-1.5 text-caption text-amber-700">
                    ⚠ This date is in the future. Cash-basis reports treat the invoice as paid on this date — usually you want today or the deposit-clear date.
                  </p>
                ) : (
                  <p className="mt-1.5 text-caption text-foreground-muted">
                    Backdate to the day the deposit cleared. Defaults to today.
                  </p>
                )}
              </label>

              <label className="block">
                <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1">
                  Notes <span className="text-foreground-muted/60 normal-case">(optional)</span>
                </span>
                <textarea
                  rows={2}
                  value={paidNotes}
                  onChange={e => setPaidNotes(e.target.value)}
                  className={inputCls}
                  placeholder='Check #1234, deposit batch B-072, etc.'
                />
                <p className="mt-1.5 text-caption text-foreground-muted">
                  Appended to the invoice&apos;s internal notes for audit context.
                </p>
              </label>
            </div>

            <div className="px-6 py-4 border-t border-border bg-background-cream/40 flex items-center justify-between gap-3 rounded-b-2xl">
              <p className="text-caption text-foreground-muted">
                Invoice will close as <span className="font-semibold text-green-700">Paid</span>.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setMarkPaidOpen(false)}
                  disabled={!!busy}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white px-4 py-2 text-body-sm text-foreground-muted hover:text-primary disabled:opacity-60"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmMarkPaid}
                  disabled={busy === 'paid' || !Number(paidAmountStr) || Number(paidAmountStr) <= 0}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-green-700 px-5 py-2 text-body-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60"
                >
                  <CheckCircle className="h-4 w-4" /> {busy === 'paid' ? 'Saving…' : 'Mark paid'}
                </button>
              </div>
            </div>
      </ModalBase>
      )}
    </main>
  );
}


/**
 * Files that go out with this invoice's email (signed proposal, contract…), plus whether the workspace
 * W-9 will be attached. Stored in the private tax-documents bucket under invoices/<id>/ (lib/invoice-attachments).
 */
function AttachmentsCard({ invoiceId, workspaceId, locked }: { invoiceId: string; workspaceId: string; locked: boolean }) {
  const [files, setFiles] = useState<InvoiceAttachmentInfo[] | null>(null);
  const [w9Name, setW9Name] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const reload = useCallback(async () => {
    setFiles(await listInvoiceAttachments(supabase, invoiceId));
    const { data } = await supabase.from('invoice_settings').select('w9_storage_path, w9_filename').eq('workspace_id', workspaceId).maybeSingle();
    setW9Name(data?.w9_storage_path ? (data.w9_filename || 'W-9.pdf') : null);
  }, [invoiceId, workspaceId]);
  useEffect(() => { reload(); }, [reload]);

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true); setErr(null);
    const r = await uploadInvoiceAttachment(supabase, invoiceId, file);
    if (!r.ok) setErr(r.error);
    await reload();
    setBusy(false);
  }
  async function open(path: string) {
    const url = await attachmentUrl(supabase, path);
    if (url) window.open(url, '_blank', 'noopener');
  }
  async function remove(a: InvoiceAttachmentInfo) {
    if (!window.confirm(`Remove ${a.filename} from this invoice? It won't be attached to the email anymore.`)) return;
    setBusy(true);
    if (!(await removeInvoiceAttachment(supabase, a.path))) setErr('Could not remove that file.');
    await reload();
    setBusy(false);
  }

  return (
    <Card title="Attachments">
      <div className="space-y-2">
        <p className="text-caption text-foreground-muted">Sent with the invoice email, along with the invoice PDF.</p>
        <ul className="space-y-1.5">
          <li className="flex items-center justify-between gap-2 text-body-sm">
            <span>📎 Invoice PDF</span><span className="text-caption text-foreground-muted">always</span>
          </li>
          <li className="flex items-center justify-between gap-2 text-body-sm">
            {w9Name === undefined ? <span className="text-foreground-muted">Checking W-9…</span>
              : w9Name ? <><span>📎 {w9Name}</span><span className="text-caption text-foreground-muted">W-9 on file</span></>
              : <><span className="text-red-700">No W-9 on file</span><Link href="/billing/invoices/settings" className="text-caption text-gold-dark hover:underline">Add in settings</Link></>}
          </li>
          {(files ?? []).map(a => (
            <li key={a.path} className="flex items-center justify-between gap-2 text-body-sm">
              <button type="button" onClick={() => open(a.path)} className="text-left text-gold-dark hover:underline break-all">📎 {a.filename}</button>
              {!locked && <button type="button" onClick={() => remove(a)} disabled={busy} className="text-caption text-foreground-muted hover:text-red-700">Remove</button>}
            </li>
          ))}
        </ul>
        {!locked && (
          <label className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-body-sm font-semibold hover:bg-surface-subtle ${busy ? 'opacity-60' : ''}`}>
            <input type="file" accept="application/pdf,.pdf" className="sr-only" onChange={onPick} disabled={busy} />
            {busy ? 'Working…' : '+ Attach a PDF'}
          </label>
        )}
        {err && <p className="text-caption text-red-700">{err}</p>}
      </div>
    </Card>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-white p-5 sm:p-6 space-y-4">
      <h2 className="font-heading text-body font-bold text-primary">{title}</h2>
      <div className="space-y-3">{children}</div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-caption uppercase tracking-widest text-foreground-muted mb-1.5">{label}</span>
      {children}
    </label>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-foreground-muted">{label}</dt>
      <dd className="text-primary text-right">{value}</dd>
    </div>
  );
}
