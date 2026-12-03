import { NextRequest, NextResponse } from 'next/server';
import { sendLeadToCrm } from '@/lib/crm-lead';
import { createClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { verifyRecaptcha } from '@/lib/recaptcha';
import { escapeHtml, clampString, isValidEmail, oneLine, safePhone, MAX_LEN } from '@/lib/sanitize';
import { screenSubmission } from '@/lib/bot-filter';
import { buildSignupContext } from '@/lib/signup-context';
import { leadSourceLabel } from '@/lib/lead-source-label';
import { checkEmailQuality } from '@/lib/email-quality';
import { pushToCrm, isSubscriptionSource } from '@/lib/crm';
import { enforceRateLimit, mailAllowed, teamAlertAllowed } from '@/lib/rate-limit';
import { scoreLead, tierSubjectLabel, tierColor } from '@/lib/lead-score';
import { leadAlertRecipients, leadCrmOwners } from '@/lib/lead-owner';
import { getLeadOwner } from '@/lib/broker';

// Resolved at request time (not module load) so env var changes from Vercel
// take effect on next deploy without code changes. Defaults to Resend's free
// shared sender; once the domain is verified set RESEND_FROM_VERIFIED=true
// (or override via RESEND_FROM_EMAIL) to send from noreply@crecotx.com.
function getFromEmail(): string {
  if (process.env.RESEND_FROM_EMAIL) return process.env.RESEND_FROM_EMAIL;
  if (process.env.RESEND_FROM_VERIFIED === 'true') return 'CRECO <noreply@crecotx.com>';
  return 'onboarding@resend.dev';
}

/**
 * Tailored Day-0 confirmation email for valuation-request leads.
 * The standard "we received your inquiry" is too generic for someone who
 * just engaged with the cap-rate tool — this email previews what the full
 * broker valuation will include and primes the response.
 */
function valuationConfirmationHtml(name: string): string {
  const safeName = escapeHtml(name);
  return `
    <div style="font-family:Helvetica,Arial,sans-serif;max-width:600px;color:#1A1A1A">
      <div style="margin:0 0 20px;padding:0 0 18px;border-bottom:2px solid #C9A962">
        <a href="https://www.crecotx.com" style="text-decoration:none;display:inline-block">
          <img src="https://www.crecotx.com/images/creco-logo-light.png" alt="CRECO" width="180" style="display:block;width:180px;max-width:180px;height:auto;border:0" />
        </a>
      </div>
      <h2 style="margin:0 0 16px;color:#1A1A1A;font-size:20px">Got it, ${safeName}.</h2>
      <p style="line-height:1.6">Thanks for using the CRECO valuation tool. <strong style="color:#1A1A1A">Zachary A. Stovall, CRECO&#39;s broker/owner, will follow up personally about your Broker Opinion of Value</strong> &mdash; a personal read on your property, not an auto-reply.</p>
      <p style="line-height:1.6;margin-top:16px"><strong>What the Broker Opinion of Value covers that the preliminary range can&#39;t:</strong></p>
      <ul style="line-height:1.7;color:#3B3B3B;padding-left:20px">
        <li>Comparable Texas commercial transactions from the last 12 months in your submarket</li>
        <li>Lease analysis — WALT, tenant credit, escalators, expense recovery structure</li>
        <li>Condition adjustment — deferred capex, functional obsolescence, modernization upside</li>
        <li>Market-timing read — whether the current cycle favours a hold, list, or 1031 strategy</li>
        <li>Net-to-seller math at multiple price points if you're considering disposition</li>
      </ul>
      <div style="margin:26px 0;padding:18px 20px;background:#1A1A1A;border-radius:10px;text-align:center">
        <p style="margin:0 0 12px;color:#FFFFFF;font-size:14px">Don&#39;t want to wait? Reach Zack directly now.</p>
        <a href="tel:+12108173443" style="display:inline-block;padding:11px 22px;margin:0 6px 8px 0;background:#C9A962;color:#1A1A1A;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px">&#9742; Call (210) 817-3443</a>
        <a href="sms:+12108173443" style="display:inline-block;padding:11px 22px;margin:0 0 8px;background:#C9A962;color:#1A1A1A;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px">&#9993; Text (210) 817-3443</a>
        <p style="margin:12px 0 0;color:#999;font-size:11px">Or just reply to this email &mdash; it goes straight to him.</p>
      </div>
      <p style="color:#525252;margin:24px 0 0">— Zachary A. Stovall, Broker<br/>CRECO, Commercial Real Estate Company</p>
      <p style="color:#999;font-size:11px;margin:24px 0 0">TREC #9014367 · 8000 Fair Oaks Pkwy, Suite 100, Fair Oaks Ranch, TX 78015</p>
    </div>
  `;
}

/**
 * Generic T+0 confirmation email.
 *
 * Sent immediately after any non-valuation inquiry lands. Companion to
 * the /api/cron/lead-followup T+24hr sequence — those two emails together
 * turn "form submit → radio silence → 'did you get my message?' phone
 * call" into "form submit → confirmation → next-day check-in with 3
 * curated listings → broker call".
 *
 * Upgrade from the previous 3-line boilerplate:
 *   - CRECO-branded header banner (mirrors the valuation confirmation)
 *   - "What happens next" 3-step timeline that matches the on-page
 *     InquirySuccessCard so post-submit expectations line up across
 *     surfaces
 *   - "Skip the wait" phone CTA with visual weight
 *   - TREC + address footer
 */
function genericConfirmationHtml(name: string, propertyInterest: string | null): string {
  const safeName = escapeHtml(name || 'there');
  const interestLine = propertyInterest
    ? `<p style="line-height:1.6;margin:0 0 14px">You reached out about <strong>${escapeHtml(propertyInterest)}</strong> &mdash; we&#39;ve got that on the queue and someone from our team will pick it up personally.</p>`
    : `<p style="line-height:1.6;margin:0 0 14px">Someone from our team will pick this up personally &mdash; a real person, not an auto-router.</p>`;
  return `
    <div style="font-family:Helvetica,Arial,sans-serif;max-width:600px;color:#1A1A1A">
      <div style="margin:0 0 20px;padding:0 0 18px;border-bottom:2px solid #C9A962">
        <a href="https://www.crecotx.com" style="text-decoration:none;display:inline-block">
          <img src="https://www.crecotx.com/images/creco-logo-light.png" alt="CRECO" width="180" style="display:block;width:180px;max-width:180px;height:auto;border:0" />
        </a>
      </div>
      <h2 style="margin:0 0 16px;color:#1A1A1A;font-size:20px">Got it, ${safeName}.</h2>
      ${interestLine}
      <p style="font-family:Georgia,serif;font-weight:600;letter-spacing:0.05em;text-transform:uppercase;color:#C9A962;font-size:12px;margin:22px 0 10px">What happens next</p>
      <table style="width:100%;border-collapse:collapse;margin:0 0 6px">
        <tr>
          <td style="width:36px;padding:4px 0;vertical-align:top">
            <div style="width:26px;height:26px;background:#C9A962;color:#1A1A1A;border-radius:50%;text-align:center;line-height:26px;font-weight:700;font-size:13px">1</div>
          </td>
          <td style="padding:4px 0 4px 6px;vertical-align:top;line-height:1.5">
            <strong style="color:#1A1A1A">Confirmation email &mdash; that&#39;s this one.</strong><br/>
            <span style="color:#525252;font-size:14px">If you don&#39;t see it in 5 minutes, check your spam folder and mark as safe.</span>
          </td>
        </tr>
        <tr>
          <td style="width:36px;padding:8px 0;vertical-align:top">
            <div style="width:26px;height:26px;background:#C9A962;color:#1A1A1A;border-radius:50%;text-align:center;line-height:26px;font-weight:700;font-size:13px">2</div>
          </td>
          <td style="padding:8px 0 8px 6px;vertical-align:top;line-height:1.5">
            <strong style="color:#1A1A1A">A personal reply, usually within one business day &mdash; from a real person on our team, not an auto-responder.</strong><br/>
            <span style="color:#525252;font-size:14px">By phone if you left a number, by email otherwise.</span>
          </td>
        </tr>
        <tr>
          <td style="width:36px;padding:8px 0;vertical-align:top">
            <div style="width:26px;height:26px;background:#C9A962;color:#1A1A1A;border-radius:50%;text-align:center;line-height:26px;font-weight:700;font-size:13px">3</div>
          </td>
          <td style="padding:8px 0 8px 6px;vertical-align:top;line-height:1.5">
            <strong style="color:#1A1A1A">Walk-through or call setup.</strong><br/>
            <span style="color:#525252;font-size:14px">We&#39;ll propose a tour time or a 15-minute briefing call &mdash; whichever fits your stage.</span>
          </td>
        </tr>
      </table>
      <div style="margin:26px 0;padding:18px 20px;background:#1A1A1A;border-radius:10px;text-align:center">
        <p style="margin:0 0 12px;color:#FFFFFF;font-size:14px">Prefer to talk right now?</p>
        <a href="tel:+12108173443" style="display:inline-block;padding:11px 22px;background:#C9A962;color:#1A1A1A;text-decoration:none;border-radius:6px;font-weight:600;font-size:14px">Call (210) 817-3443</a>
        <p style="margin:12px 0 0;color:#999;font-size:11px">Or reply to this email &mdash; goes straight to our team.</p>
      </div>
      <p style="line-height:1.6;color:#525252;font-size:14px">While you wait, feel free to <a href="https://www.crecotx.com/listings" style="color:#B8973F">browse active Texas properties</a> or read the <a href="https://www.crecotx.com/insights" style="color:#B8973F">latest market insights</a>.</p>
      <p style="color:#525252;margin:24px 0 0">&mdash; The CRECO Team</p>
      <p style="color:#999;font-size:11px;margin:24px 0 0">TREC #9014367 &middot; 8000 Fair Oaks Pkwy, Suite 100, Fair Oaks Ranch, TX 78015</p>
    </div>
  `;
}

export async function POST(req: NextRequest) {
  // Per-IP rate limit before any parsing. See /lib/rate-limit.ts for
  // the design rationale (best-effort, defense in depth on top of
  // reCAPTCHA + honeypot). 8/min matches the inquiry endpoint — same
  // form-fill cadence assumption.
  const limited = await enforceRateLimit(req, {
    namespace: 'leads',
    max: 8,
    windowMs: 60_000,
  });
  if (limited) return limited;

  try {
    const body = await req.json();
    const ctx = buildSignupContext(req, body);
    const {
      name: rawName, company: rawCompany, email: rawEmail, phone: rawPhone,
      message: rawMessage, property_interest: rawPropertyInterest,
      source: rawSource, recaptchaToken, website,
      // Attribution payload — set by the client's analytics lib reading
      // the creco_attr cookie at submit time. All fields are optional;
      // anonymous direct visits will carry nothing here.
      utm_source: rawUtmSource, utm_medium: rawUtmMedium,
      utm_campaign: rawUtmCampaign, utm_term: rawUtmTerm,
      utm_content: rawUtmContent, referrer: rawReferrer,
      landing_page: rawLandingPage,
    } = body;

    // Honeypot — `website` is an invisible field; if filled it's almost
    // certainly a bot. Return 200 OK so the bot thinks it succeeded and
    // doesn't retry with a different strategy.
    if (typeof website === 'string' && website.length > 0) {
      return NextResponse.json({ success: true, message: 'Lead received' });
    }

    // Bot screen — mandatory fill-time stamp + keyboard-mash names (see
    // lib/bot-filter). reCAPTCHA stays fail-open on purpose; this is what
    // stops a token-less scripted POST instead.
    const screened = screenSubmission({ tag: 'leads', body: body as Record<string, unknown>, name: rawName, successBody: { success: true, message: 'Lead received' } });
    if (screened) return screened;

    // Disposable domains and addresses whose domain cannot receive mail. This
    // one answers honestly — a real person who mistyped needs to know.
    const quality = await checkEmailQuality(rawEmail, { checkMx: true });
    if (!quality.ok) {
      console.warn('[leads] rejected on email quality', { reason: quality.reason, domain: quality.domain });
      return NextResponse.json({
        error: quality.reason === 'disposable'
          ? 'Please use a permanent email address.'
          : quality.reason === 'no-mx'
            ? "That email domain can't receive mail — check the spelling?"
            : 'Valid email is required',
      }, { status: 400 });
    }

    if (!isValidEmail(rawEmail)) {
      return NextResponse.json({ error: 'Valid email is required' }, { status: 400 });
    }
    const email = rawEmail.trim().toLowerCase();

    const name = clampString(rawName, MAX_LEN.name);
    if (!name) {
      return NextResponse.json({ error: 'Name is required' }, { status: 400 });
    }

    // Sanitize / clamp all other user-controlled inputs before they hit DB
    // or get interpolated into HTML emails.
    const company = clampString(rawCompany, MAX_LEN.company);
    const phone = safePhone(rawPhone);
    const message = clampString(rawMessage, MAX_LEN.message);
    const property_interest = clampString(rawPropertyInterest, MAX_LEN.shortField);
    const source = clampString(rawSource, MAX_LEN.shortField) || 'contact';
    // Listing forms send their slug so the lead routes to that listing's broker.
    const rawListingSlug = (body as { listing_slug?: unknown }).listing_slug;
    const listingSlug = typeof rawListingSlug === 'string' && /^[a-z0-9-]{1,120}$/.test(rawListingSlug) ? rawListingSlug : null;
    const owner = getLeadOwner({ listingSlug, source });
    // A listing inquiry is an owner offering CRECO the mandate on their space —
    // the lead this business most wants to win. Kept separate from a valuation
    // request, which only asks what a property is worth.
    const isListing = source === 'listing-inquiry';
    // Two more owner intents, each kept separate so the broker can tell at a
    // glance whether someone wants to lease, sell, or talk about a site.
    const isDisposition = source === 'disposition-inquiry';
    const isDevelopment = source === 'development-inquiry';
    // Subscription-shaped sources (e.g. the 'market-report' card, which posts
    // here with a placeholder name) are newsletter opt-ins, not inquiries: the
    // contact is still saved below, but no "new lead" alert goes to the team.
    const isSubscription = isSubscriptionSource(source);

    // Clamp every attribution field to a safe length. These are user-
    // controllable (anyone can hand-craft utm_*), so we treat them as
    // unsafe strings and never interpolate raw into emails or HTML.
    const utm_source   = clampString(rawUtmSource,   MAX_LEN.shortField) || null;
    const utm_medium   = clampString(rawUtmMedium,   MAX_LEN.shortField) || null;
    const utm_campaign = clampString(rawUtmCampaign, MAX_LEN.shortField) || null;
    const utm_term     = clampString(rawUtmTerm,     MAX_LEN.shortField) || null;
    const utm_content  = clampString(rawUtmContent,  MAX_LEN.shortField) || null;
    const referrer     = clampString(rawReferrer,    MAX_LEN.shortField) || null;
    const landing_page = clampString(rawLandingPage, MAX_LEN.shortField) || null;

    // Anti-spam: reCAPTCHA v3 score check (no-op if RECAPTCHA_SECRET_KEY unset)
    const captcha = await verifyRecaptcha(recaptchaToken);
    if (!captcha.ok) {
      // Without this a blocked submission leaves no trace of why. No personal
      // details: just enough to tell a bot from a lost lead.
      console.warn('[leads] rejected on spam check', { reason: captcha.reason, score: captcha.score ?? null, source });
      return NextResponse.json({ error: 'Spam check failed', reason: captcha.reason }, { status: 400 });
    }

    let leadId: string | null = null;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    // Server-side write: use the service-role key. The publishable key is the
    // browser's anon key, and the anon role no longer has INSERT on this table
    // (see supabase/rls-anon-write-lockdown.sql). Falling back to it would log a
    // row-level-security error and silently drop the submission.
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseKey) console.error('[leads] SUPABASE_SERVICE_ROLE_KEY is not set — the submission cannot be stored.');

    if (supabaseUrl && supabaseKey) {
      const supabase = createClient(supabaseUrl, supabaseKey);
      const { data, error } = await supabase.from('leads').insert([{
        name,
        email,
        phone: phone || null,
        company: company || null,
        message: message || null,
        property_interest: property_interest || null,
        source,
        status: 'new',
        utm_source, utm_medium, utm_campaign, utm_term, utm_content,
        referrer, landing_page,
      }]).select('id').single();

      // Also create the contact in the CRM (owner: the broker). Non-blocking.
      // A valuation request is an OWNER telling us what they hold and hinting
      // they may sell — the highest-intent lead this site produces. Tagging it
      // that way keeps it findable instead of sitting in the general pile.
      const isValuation = source === 'valuation-request';
      await sendLeadToCrm({
        name, email, phone, company, message,
        ...leadCrmOwners(owner),
        // The slug decides what KIND of lead this is; the page the form was
        // actually on decides WHERE it came from. Before this, an inline
        // landlord form on /landlord-representation reported itself as
        // /list-your-space, because the whole label was a per-slug constant.
        source: leadSourceLabel({
          kind: isValuation
            ? 'Valuation request'
            : isListing
              ? 'Listing inquiry'
              : isDisposition
                ? 'Disposition inquiry'
                : isDevelopment
                  ? 'Development opportunity'
                  : 'website',
          defaultPath: isValuation
            ? '/property-valuation'
            : isListing
              ? '/list-your-space'
              : isDisposition
                ? '/sell'
                : isDevelopment
                  ? '/development-opportunities'
                  : '',
          pagePath: ctx.pagePath,
          landingPage: landing_page,
          // Unclassified leads keep the raw slug visible, as they always have.
          note: isValuation || isListing || isDisposition || isDevelopment ? null : source,
        }),
        type: isListing ? 'Landlord/Investor'
          : isDevelopment ? 'Landlord/Investor'
          : (isValuation || isDisposition || source === 'sell' ? 'Seller' : 'Tenant'),
        // Attribution — captured above and written to our own `leads` row;
        // these are the fields the CRM webhook reads to derive channel.
        utm_source, utm_medium, utm_campaign, utm_term, utm_content,
        referrer, landing_page,
        page_path: ctx.pagePath,
        // Visit trail + seconds-on-site → the CRM webhook sanitises and stores
        // them, so the lead shows what pages it visited and for how long.
        journey: (body as { journey?: Array<{ p: string; t: number }> }).journey ?? null,
        time_on_site_sec: (body as { time_on_site_sec?: number }).time_on_site_sec ?? null,
        page_views: (body as { page_views?: number }).page_views ?? null,
        // Placement id, where the form reports one. Most lead forms are the
        // only capture on their page and send nothing; the value exists for
        // the surfaces that repeat (the alerts card sits in six places).
        surface: clampString((body as Record<string, unknown>).surface, MAX_LEN.shortField) || null,
        geo: ctx.geo,
        device: ctx.device,

        tags: isValuation
          ? ['Valuation', 'Owner']
          : isListing
            ? ['Listing Lead', 'Landlord', 'CRECO']
            : isDisposition
              ? ['Sale', 'Disposition', 'CRECO']
              : isDevelopment
                ? ['Development', 'CRECO']
                : undefined,
      });

      if (error) {
        console.error('[leads] DB insert failed:', error.message);
      } else {
        leadId = data?.id ?? null;
      }
    }

    // Mirror to external CRM (noop if CRM_WEBHOOK_URL unset). Awaiting is
    // fine — the helper has its own 5-second timeout, and we'd rather know
    // about CRM failures than fire-and-forget into the void.
    await pushToCrm({
      event: source === 'valuation-request' ? 'valuation.requested' : 'lead.created',
      lead_id: leadId,
      source,
      name,
      email,
      phone: phone || null,
      company: company || null,
      message: message || null,
      property_interest: property_interest || null,
      listing_slug: listingSlug,
      // Attribution + visit journey — so the contact pushToCrm creates in the CRM
      // carries where it came from and what pages it visited (the "Lead
      // Attribution" tab). pushToCrm is the writer that actually authors the row
      // in prod, so this is what makes attribution land.
      utm_source, utm_medium, utm_campaign, utm_term, utm_content,
      referrer, landing_page,
      page_path: ctx.pagePath,
      surface: clampString((body as Record<string, unknown>).surface, MAX_LEN.shortField) || null,
      geo: ctx.geo,
      device: ctx.device,
      journey: (body as { journey?: Array<{ p: string; t: number }> }).journey ?? null,
      time_on_site_sec: (body as { time_on_site_sec?: number }).time_on_site_sec ?? null,
      page_views: (body as { page_views?: number }).page_views ?? null,
      // v2 visitor story (visitor id, visit count, first touch, ad click ids, environment).
      ...ctx.tracker,
    });

    if (process.env.RESEND_API_KEY) {
      const resend = new Resend(process.env.RESEND_API_KEY);

      // Triage score — computed from signals we already captured (source,
      // phone, company, message, attribution). Drives the subject line +
      // banner so the broker can prioritize hot leads from the inbox list.
      // Prospect never sees this; it's an internal signal only.
      const lead = scoreLead({ source, phone, company, message, property_interest, utm_medium });
      const tc = tierColor(lead.tier);
      const telHref = phone ? 'tel:' + phone.replace(/[^\d+]/g, '') : null;
      const attribution = [utm_source, utm_medium, utm_campaign].filter(Boolean).join(' / ');

      const reasonsHtml = lead.reasons.length
        ? `<ul style="margin:8px 0 0;padding-left:18px;color:${tc.fg};font-size:12px;line-height:1.6">${lead.reasons.map(r => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
        : '';
      const bannerHtml = `
        <div style="background:${tc.bg};color:${tc.fg};border-radius:10px;padding:14px 16px;margin:0 0 16px">
          <div style="font-size:15px;font-weight:700;letter-spacing:0.02em">${tc.label} &nbsp;·&nbsp; score ${lead.score}/100</div>
          ${reasonsHtml}
        </div>`;
      // One-tap actions so the broker can act inside 5 minutes — the single
      // biggest lever on CRE lead conversion.
      const ctaHtml = `
        <div style="margin:0 0 18px">
          ${telHref ? `<a href="${telHref}" style="display:inline-block;padding:11px 20px;margin:0 8px 8px 0;background:#B42318;color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px">&#9742; Call ${escapeHtml(phone)}</a>` : ''}
          <a href="mailto:${escapeHtml(email)}?subject=${encodeURIComponent('Re: your CRECO inquiry')}" style="display:inline-block;padding:11px 20px;margin:0 8px 8px 0;background:#1A1A1A;color:#fff;text-decoration:none;border-radius:6px;font-weight:700;font-size:14px">&#9993; Reply by email</a>
        </div>`;

      // Inbox-scannable subject. Hot leads with a phone shout "call now".
      // A listing inquiry is the pitch opportunity — make it unmistakable in
      // the inbox rather than one more line of triage.
      const subjectBase = isListing
        ? `🏢 LISTING OPPORTUNITY: ${name} wants CRECO to lease their space`
        : isDisposition
          ? `💰 DISPOSITION: ${name} wants to sell`
          : isDevelopment
            ? `🏗️ DEVELOPMENT SITE: ${name} has an opportunity`
            : `${tierSubjectLabel(lead.tier, lead.isRecruiting)}: ${name} — ${source}`;
      const subject = lead.tier === 'hot' && telHref ? `${subjectBase} · call now` : subjectBase;

      // All interpolated values escaped — even though our broker is the only
      // recipient of the notification, we don't want a malicious submission
      // to be able to inject markup into the inbox view. replyTo=lead's email
      // so the broker can just hit Reply to respond to the prospect directly.
      if (!isSubscription && await teamAlertAllowed()) await resend.emails.send({
        from: getFromEmail(),
        to: leadAlertRecipients(owner),
        replyTo: email,
        subject: oneLine(subject),
        html: `
          <div style="font-family:sans-serif;max-width:600px">
            ${bannerHtml}
            <h2 style="color:#1A1A1A;margin:0 0 12px">New Lead — CRECO</h2>
            ${ctaHtml}
            <table style="border-collapse:collapse;width:100%">
              <tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Name</td><td style="padding:8px 12px;border:1px solid #E8E5E0">${escapeHtml(name)}</td></tr>
              ${company ? `<tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Company</td><td style="padding:8px 12px;border:1px solid #E8E5E0">${escapeHtml(company)}</td></tr>` : ''}
              <tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Email</td><td style="padding:8px 12px;border:1px solid #E8E5E0"><a href="mailto:${escapeHtml(email)}">${escapeHtml(email)}</a></td></tr>
              <tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Phone</td><td style="padding:8px 12px;border:1px solid #E8E5E0">${escapeHtml(phone || '—')}</td></tr>
              <tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Source</td><td style="padding:8px 12px;border:1px solid #E8E5E0">${escapeHtml(source)}</td></tr>
              ${property_interest ? `<tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Property</td><td style="padding:8px 12px;border:1px solid #E8E5E0">${escapeHtml(property_interest)}</td></tr>` : ''}
              ${attribution ? `<tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Attribution</td><td style="padding:8px 12px;border:1px solid #E8E5E0">${escapeHtml(attribution)}</td></tr>` : ''}
              ${message ? `<tr><td style="padding:8px 12px;font-weight:bold;background:#FAFAF8;border:1px solid #E8E5E0">Message</td><td style="padding:8px 12px;border:1px solid #E8E5E0;white-space:pre-line">${escapeHtml(message)}</td></tr>` : ''}
            </table>
          </div>
        `,
      });

      // Prospect-facing confirmation. Tailored copy for valuation requests
      // (Day 0 of the valuation drip sequence); standard ack for everything
      // else. Subject line + body differ.
      const isValuation = source === 'valuation-request';
      // Market-report signups were promised "Free. No call." — the generic
      // "we'll be in touch" acknowledgement contradicts that, so skip it.
      if (!isSubscription && await mailAllowed(email)) await resend.emails.send({
        from: getFromEmail(),
        to: email,
        subject: isValuation
          ? 'Your CRECO valuation is on the way'
          : 'We received your inquiry — CRECO',
        html: isValuation ? valuationConfirmationHtml(name) : genericConfirmationHtml(name, property_interest || null),
      });
    }

    return NextResponse.json({ success: true, message: 'Lead received', lead_id: leadId });
  } catch (err) {
    console.error('Lead submission error:', err);
    return NextResponse.json({ error: 'Failed to submit lead' }, { status: 500 });
  }
}
