# Forms & CTA QA — crecotx.com — 2026-10-24

Production at commit `30408ae` (deploy `creco-d3w3chvwu`). Read-only investigation: no code changed, nothing deployed, **no lead, subscriber, account, email or CRM entry was created** (details under "How forms were tested").

## Bottom line
- **Nothing is broken.** 0 dead links, 0 404s, 0 500s, 0 redirect chains, 0 forms pointing at a missing or wrong endpoint, 0 placeholder CTAs. Every form I could exercise builds a valid request and reaches a live, correctly validating endpoint.
- **Not proven end to end:** I did not do a real submit (it would fire a broker alert, a CRM webhook and a customer email). The DB shows **no new leads since the 10-23 deploy** (latest 10-21) and **no subscribers since 9-30**. Volume is low (8 leads / 30 days), so this is probably just quiet traffic, but one real submit by Zack after reading this would settle it (see "Needs your confirmation").
- Footer social: the **Facebook** link was dead on every page (the LinkedIn icon had already been removed; an earlier version of this report wrongly counted a code comment as a live link). Fixed on `fix/reach-out-friction`, see below.
- **Reach-out friction (see its own section):** the simplification holds on `/contact`, `/sell`, `/list-your-space`, development, inline leads and property-alerts, with no regression. Four forms still carry friction: the tour scheduler requires **phone**, the Elkhorn retail form requires a **category and concept name**, the valuation page is a **2-step wizard**, and `/get-started` requires **phone, not email** (likely deliberate).

## Totals checked
| | Count |
|---|---|
| App-router pages (`page.tsx`) | 97 (16 dynamic patterns: listings, services, markets, guides, insights, submarkets, plus token pages and private `/billing`, `/admin`, `/manage`) |
| API route handlers | 47 |
| Live URLs fetched | **146** (sitemap 71 + route list + every internal link discovered; includes 34 query-string CTA variants and 4 PDF/PNG assets). All end at **200** |
| Anchors / buttons parsed on 105 pages | 7,290 / 586 |
| Distinct internal link targets in source | 118: 115 resolve; the other 3 are template prefixes or a doc comment (`/api/inv/${…}`, `/api/invoices/${…}`, `/flyer.pdf` in a code comment) |
| Listing detail pages (all active + leased in DB) | 11 of 11 are 200 |
| External URLs rendered on live pages | 51 |
| Form surfaces | 24 form components on 20 pages, posting to 7 endpoints |
| Form surfaces run in a real browser | 19 (see table) |

## (a) Every form → endpoint → working?

Method key. **Browser** = real page, real form code, real reCAPTCHA token, `fetch` intercepted so the request never left the page; I checked URL, `source`/`path`, fill-time stamp and token. **Endpoint** = live POST with an empty or honeypot payload (rejected or no-op before anything is stored).

| Form (page) | Required fields | Posts to | Result |
|---|---|---|---|
| Contact (`/contact`) | name, email (phone optional) | `/api/leads` `source=contact` | ✅ Browser |
| Footer newsletter (every page) | email | `/api/subscribe` `source=footer` | ✅ Browser |
| Sell (`/sell`) | name, email, address | `/api/leads` `disposition-inquiry` | ✅ Browser |
| List your space (`/list-your-space`) | name, email, address | `/api/leads` `listing-inquiry` | ✅ Browser |
| Property alerts (`/property-alerts`) | name/email fields | `/api/subscribe` `property-alerts-page` | ✅ Browser |
| Development opportunities | name, email, location | `/api/leads` `development-inquiry` | ✅ Browser |
| Valuation, 3-step wizard (`/property-valuation`) | address, then contact | `/api/leads` `valuation-request` | ✅ Browser (all steps) |
| Careers (`/careers`) | 3 fields + license status | `/api/inquiry` `path=agent` | ✅ Browser |
| Get started (`/get-started`, 5 paths) | name, phone | `/api/inquiry` `path=tenant/buyer/seller/pm/exploring` | ✅ Browser (tenant); the 5 client path ids all match the server's accepted list |
| Listing page: brochure request | email | `/api/leads` `brochure-request` | ✅ Browser |
| Listing page: tour scheduler | name, email, phone, date, time | `/api/tour-request` | ✅ Browser |
| Listing page: message tab (also `/15033-main-st-lytle`) | name, email | `/api/leads` `listing` | ✅ Browser |
| Service / owner / city pages inline lead | name, email | `/api/leads` `tenant-needs` | ✅ Browser |
| Guide download (`/guides/*`) | email | `/api/subscribe` `guide:<slug>` | ✅ Browser |
| Market brief capture | email | `/api/leads` `market-report` | ✅ Browser |
| Property alerts inline | email | `/api/subscribe` `property-alerts-inline` | ✅ Browser |
| 8000 Fair Oaks retail/executive inquiry (inline + modal) | 2 fields | `/api/leads` `8000-fair-oaks-pkwy-retail` | ✅ Browser |
| 8923 Elkhorn retail leasing (inline + modal) | 3 fields + **concept category** | `/api/leads` `8923-dietz-elkhorn-<category>` | ✅ Browser (shows "Pick a concept category" until one is chosen) |
| Broker profile "Send message" (`/about`) | name/email | `/api/leads` `broker-profile` | ✅ Browser; sends **no reCAPTCHA token** (Low #3) |
| Workspace signup (`/signup`) | brokerage, email, password | `/api/onboard` | ✅ Browser (intercepted; no account created) |
| `/api/leads`, `/inquiry`, `/tour-request`, `/subscribe` | n/a | live | ✅ Endpoint: empty payload → 400 validation, honeypot → 200 no-op, GET → 405 |
| `/api/onboard` | n/a | live | ✅ Endpoint: empty → 400 spam-check message, honeypot → 200 |
| AI chat widget (`/api/chat`) | n/a | live | ✅ Endpoint reachable (empty → 400). Not exercised: a real message calls the paid Anthropic API |
| Exit-intent and Save-search modals | email | `/api/subscribe` | ⚠️ Not triggered in the browser. They use the same shared hook (`useCaptureSubmit`) as the other subscribe forms that passed |
| Owner report (`/r/<token>`), invoice beacon (`/inv/<token>`) | token | `/api/owner-report`, `/api/inv/*/seen` | ⚠️ Endpoint reachable (bad token → 400/204); no real token used |
| Tour-confirm, unsubscribe, subscribe-confirm | token | confirm button → POST | ✅ Bogus tokens: page renders, POST returns the correct "not found" |

**Cross-origin tracker:** `initTracker` posts to `fairoaksrealtygroup.com/api/track`; that host is up (200) and answers the OPTIONS probe (204).
**Email-campaign unsubscribe:** `crecotx.com/api/campaigns/unsubscribe` → rewrite to FairOaks responds (a bogus token returns its "not found" page), so links in sent campaigns still resolve.

## (b) Every CTA / link → resolves?
- **Internal:** all 118 source targets and every link on 105 rendered pages were fetched. 146 URLs, all 200. Four single-hop 308 aliases (`/join`→`/careers`, `/team`→`/about`, `/tenant-needs`→`/get-started`, `/what-is-my-commercial-property-worth`→`/property-valuation`); **no page links to those aliases**, so users never hit a redirect.
- **Query-string CTAs** (`/listings?type=…&city=…`, `/property-alerts?type=…`, `/get-started?path=…`): 34 variants, all 200.
- **`tel:`** 539 links to `+12108173443` (plus 1 differently formatted, same number). **`mailto:`** 135 links, all `info@crecotx.com`.
- **Anchors:** 7,290; the only unresolved in-page anchor is `#top` on `/list-your-space` (harmless, browsers scroll to top).
- **Unknown URL:** returns a real 404 page with navigation (not a dead end).
- **Assets:** brochure/flyer/legal PDFs and the site-plan PNG all 200.
- **External (51):** 47 are fine. Findings in the next section.

## (c) Anything broken — ranked

**High (a broken form/CTA that costs a lead): none.**

**Needs your confirmation (not a bug; I couldn't prove it without sending real notifications)**
- No lead in the DB since the 10-23 deploy (latest 10-21, 0 in the last 24 h) and no subscriber since 9-30 (19 total). `service_role` has INSERT on both tables, the subscribe insert matches the table schema, the endpoints respond, the browser payloads are valid, and Vercel shows no errors in 2 days. Everything points at "quiet weekend". The one thing it can't rule out is a failure only the real insert would reveal. **Suggested check:** submit the `/contact` form once yourself and confirm it lands in `leads` and the broker inbox.

**Medium**
1. **Footer Facebook link dead on every page.** `facebook.com/crecotx` → "This content isn't available right now". Instagram works. (Correction: LinkedIn `linkedin.com/company/crecotx` is a 404 but is **not linked** anywhere; the footer already omitted it and only a code comment mentioned it.) Fixed below.

**Low / informational**
1. **Unlinked pages:** `/sold` has no inbound link (sitemap only), so it can't be found by browsing. `/8923-dietz-elkhorn` is unlinked on purpose (the Elkhorn listing card goes to elkhornpoint.com); `/signup` is deliberately unlinked.
2. **8923 Elkhorn retail form** won't submit until a "concept category" is chosen (inline error shown). Intended, but it is one more required click than the other forms.
3. **Broker-profile form (`/about` modal) sends no reCAPTCHA token** (every other form does). The server accepts it, so no lead is lost, but that form has weaker spam protection than the rest.
4. **Dead code / open TODOs:** `HeroCallback.tsx` is not used anywhere. `AiWelcome` response-time promise and `hero-proof.ts` are pending your wording (TODO(Zack)). No "coming soon" copy renders: the one in `PropertyLandingPage` is a fallback when a page has no listings.
5. **Console noise:** every page logs 4 "Unrecognized feature" warnings for Permissions-Policy names the browser doesn't know (`ambient-light-sensor`, `battery`, `document-domain`, `web-share`). Harmless, but removing them from `next.config.js` quiets it.
6. **External links I could not verify:** two CBRE report links return 403 to scripts (bot-blocking, likely fine in a browser); the FRED link failed from my command-line client (HTTP/2 error), unchecked in a browser.
7. **Get-started requires phone; `/contact`, `/sell` etc. don't.** Consistent with the endpoint (`/api/inquiry` demands name + phone) but worth knowing when you tune conversion.

## Reach-out friction (added check)
Intent from `e7daca6`, `434cb55`, `1342e04`: a prospect should be able to reach us with name + email (+ the one essential field), with no questions or steps in the way. Checked against the live code (`required` attributes, `disabled` submit conditions, step state, server validation) and confirmed in the browser by submitting each form **without touching any optional field**.

**Verdict: the intent holds for every main contact path. No regression since those commits** (nothing has touched these forms since `434cb55`). Four forms still carry friction that those commits didn't cover; none is a bug, but they depart from the stated intent.

| Path | Required (client + server) | Optional | Gate before submit? | Holds? |
|---|---|---|---|---|
| `/contact` | name, email | phone, company, reason dropdown, message | None. One screen, submit always reachable | ✅ |
| `/sell` | name, email, property address | everything else | None | ✅ |
| `/list-your-space` | name, email, property address | everything else | None | ✅ |
| Development inquiry (`/development-opportunities`) | name, email, site/area | everything else | None | ✅ |
| `/8000-fair-oaks-pkwy` inquiry (inline + modal) | name, email | phone, everything else | None | ✅ |
| Inline lead forms (services, owner, city, listings pages) | name, email | phone, context | None | ✅ |
| Listing "message" tab, `/15033`, brochure request, guide download, market brief, exit-intent / save-search | name + email, or email only | company, message | None | ✅ |
| `/property-alerts` (+ inline) | name, email | property type, submarket, all filters | None. Filters are optional | ✅ |
| `/about` broker "Send message" | name, email | message | None | ✅ |
| `/get-started` | **name + phone** (email optional) | email, all "help us find the right fit" taps | The picker is one tap, **but** the picker screen also shows an open "name + number → Call me" form, so no path pick is needed. Submit with zero answers confirmed (`answers: []`). Questions are optional taps | ✅ with a note (below) |

**Friction still present (decide whether to simplify):**
1. **Tour scheduler (listing pages, `/api/tour-request`): phone is required** (client `required` + server "Phone is required"), plus preferred date and time, and the submit stays **disabled until a date is picked**. Date and time are essential to a tour; **phone is not**, and it is the one required phone field left on a client-facing form. Medium. Fix: make phone optional in `TourSchedulerForm.tsx:186` and `api/tour-request/route.ts:141`.
2. **Elkhorn retail form (`/8923-dietz-elkhorn`, "Claim Your Suite"): four required answers**: a concept **category** pick, a **concept name** (a qualifying question, checked in JS before submit: `RetailLeasingInquiryForm.tsx:110-112`), then name and email. Medium. This is the one form where qualifying questions still stand in front of the submit. Fix: require only name + email; send category and concept name as optional.
3. **Property valuation (`/property-valuation`, 15 "Free Valuation / Value my property" links point here): a real two-step wizard.** Step 1 (address required; type, size, location, occupancy, rent optional) must be completed with "Next" before the contact step appears; the submit is on step 2. Only the address is mandatory and the rest is skippable, but contact info is *second*, not first. Low to medium. Fix: show address + name + email on one screen with the extras optional.
4. **`/get-started` requires phone and makes email optional** (the reverse of "name + email"). This looks deliberate: its copy says "leave your name and number — that's all we need," and the submit is a callback request. Confirm that's what you intend; if you want email-first like the rest of the site, flip `gs-phone`/`gs-email` and `api/inquiry` ("Name and phone are required").

**Not in scope but noted:** the Careers form requires 3 fields plus a license-status choice (job application, not client outreach).

**CTA routing:** "Get Started" / "Start" (26 links) → `/get-started` (one tap, then one screen; or the always-open callback form). "Contact us" (27) → `/contact` (single screen). "Free Valuation" (15) → the 2-step wizard in item 3. No CTA sends a prospect through a multi-question funnel before they can submit, other than the valuation and Elkhorn forms above.

## How forms were tested (nothing created)
- **Browser forms:** `window.fetch` was replaced on the page so POSTs to `/api/*` were captured and answered locally with a fake 200. Nothing reached the server. Test data was `QA TEST — ignore` / `qa-test@example.com`. reCAPTCHA calls went to Google only.
- **Live endpoint probes:** empty and honeypot payloads only. These return before any DB write, email, or CRM call. About 20 requests in total.
- **Read-only DB queries** (counts, latest timestamps, column names; one client portal token used only to confirm the portal returns 200 earlier in the deploy check). No PII read.
- **Created in production by this QA:** nothing. Nothing to delete.

## Files
Crawl data and scripts are in the session scratchpad only; none were added to the repo apart from this report (left uncommitted).

## Fixes applied — branch `fix/reach-out-friction` (not deployed)
| # | Item | What changed | Files |
|---|---|---|---|
| 1 | **Property valuation** | Two-step wizard → **one screen, contact first**. Required: name, email, property address. Phone optional. Property type, size, location, how-it-is-used and rent moved into an "Optional" box below the contact fields, **nothing pre-selected** (the old form silently sent "Retail / leased / inside 1604" for people who skipped the questions; now only answers actually given go into the lead). Instant range still appears when type + leased + rent are given. `?address=` prefill from the listings search still works. Page copy no longer promises "20 seconds / tell us about the property first". | `src/components/forms/PropertyValuationForm.tsx`, `src/app/property-valuation/page.tsx` |
| 2 | **Elkhorn "Claim Your Suite"** | Only name + email required. Concept category and concept name are optional (labelled so). With no category the lead is tagged `source=8923-dietz-elkhorn-general`, `property_interest=8923 Dietz Elkhorn`. | `src/components/forms/RetailLeasingInquiryForm.tsx` |
| 3 | **Tour scheduler** | Phone optional on the client (label "Phone (optional)", no `required`) **and the server** (`/api/tour-request` no longer returns "Phone is required"; empty phone stored as null in `leads`/CRM; the broker email shows "not provided — reply by email" instead of a broken `tel:` link). Date still required; submit is not blocked by phone. | `src/components/forms/TourSchedulerForm.tsx`, `src/app/api/tour-request/route.ts` |
| 4 | **`/get-started`** | Left as is (name + phone required, email optional): deliberate callback design. | none |
| 5 | **Dead social links** | Removed the Facebook icon/link from the footer (`facebook.com/crecotx`); Instagram kept. LinkedIn was already absent. **No `sameAs` entries needed removing**: `src/lib/schema.ts` never listed LinkedIn or Facebook, only TODO comments, which I updated to say both were removed pending real URLs. | `src/components/layout/Footer.tsx`, `src/lib/schema.ts` |

**Verification (no leads created):** `tsc` clean, `next lint` no errors, `next build` passes. I ran the built app locally with every outbound key (Supabase, Resend, CRM, reCAPTCHA secret) blanked, so nothing could be stored or sent, then:
- Server: `/api/tour-request` with **no phone** → 200 (log: "submission cannot be stored", i.e. nothing written); no date → still 400; bad email → still 400.
- Browser, `fetch` intercepted, real form code: valuation with only name + email + address → valid `/api/leads` payload (`source=valuation-request`, empty phone, stamp present, no "Step n of 3"); valuation with every extra + rent → payload lists exactly the chosen answers and the instant range renders; Elkhorn with only name + email → payload `8923-dietz-elkhorn-general`; tour with name + email + a day, no phone → payload to `/api/tour-request`.
- Not run against production (it isn't deployed); the existing production forms were left untouched.
