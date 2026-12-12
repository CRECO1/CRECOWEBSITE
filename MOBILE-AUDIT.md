# Mobile Responsive Audit — crecotx.com (CRECOWEBSITE)

**Date:** 2026-10-18 · **Method:** static review of `src/`, `tailwind.config.ts`, `globals.css`, and the compiled Tailwind CSS in `.next/static/css` (to confirm which classes actually exist). No browser was run, so widths below are computed from the code (container = viewport − 32px up to 640px; base font 16px, 17px ≥768, 18px ≥1024) and should be spot-checked on a real 320/375/390 device.
**Scope:** public marketing site. `/billing`, `/admin`, `/manage` were skipped (desktop operator tools).

## Summary

The site is already mobile-aware: a working hamburger menu, a Call/Text/Inquire sticky bar, 44px tap targets in the footer and header, 19px form text (so iOS won't zoom on focus), `100svh` hero, `overflow-x: clip` guards, and wrapper scrolling on wide tables. The problems are specific bugs, not a missing mobile layer.

| Severity | Count | Headline |
|---|---|---|
| Critical | 0 | Nothing makes a page unusable at 320–430px. |
| High | 3 | Type-scale classes that don't exist (13 page H1s + ~45 headings render at body size on phones); mobile menu can't scroll; valuation result overflows. |
| Medium | 5 | Sticky filter bar eats the viewport; tour scheduler grids too tight; missing `autocomplete` on 9 forms; no horizontal-scroll cue on tables; minimal header has no navigation. |
| Low | 6 | Safe-area, scroll indicator overlap, gallery arrows, etc. |

**Viewport meta: OK.** `src/app/layout.tsx` exports no `viewport`, so Next.js 15 injects `width=device-width, initial-scale=1` on every App Router page (including error/not-found and all route layouts). There is no `maximum-scale` / `user-scalable=no` anywhere, so pinch-zoom works (good for accessibility). The two hand-written HTML responses (`api/tour-confirm/route.ts:40`, `unsubscribe/route.ts:19`) include the tag explicitly. Recommendation only: add an explicit `export const viewport` (see L1).

---

## HIGH

### H1. `text-display-md`, `text-heading-md` and `text-display-xs` are not defined, so headings fall back to body size on phones
- **Where:** `tailwind.config.ts:78-85` defines `display-xl`, `display-lg`, `display`, `display-sm`, `heading-xl`, `heading-lg`, `heading`, `heading-sm` only. Verified against the compiled stylesheet: `.text-display-md`, `.text-heading-md`, `.text-display-xs` → **0 rules** (while `.text-display-sm` exists).
- **Affected:** 13 page H1s use `text-display-md sm:text-display-lg`: `app/property-alerts/page.tsx:63`, `market-brief/page.tsx:86`, `8000-fair-oaks-pkwy/page.tsx:218`, `careers/page.tsx:99`, `property-valuation/page.tsx:130`, `markets/page.tsx:116`, `guides/page.tsx:79`, `guides/[slug]/page.tsx:137`, `list-your-space/page.tsx:130`, `development-opportunities/page.tsx:122`, and the shared templates `components/marketing/CityAssetPage.tsx:196`, `RepresentationPage.tsx:59`, `CityHubPage.tsx:295` (these three drive every `/{city}-{asset}` landing page and the representation pages, i.e. dozens of SEO entry pages). `text-heading-md` is used 42× (card/section H3s, e.g. `8000-fair-oaks-pkwy/page.tsx:316,337,358`, `app/error.tsx:40`). `text-display-xs` is used at `list-your-space/page.tsx:187,208` and `development-opportunities/page.tsx:183`.
- **Breaks at:** every width **below 640px** (H1s) and at all widths for the `heading-md` / `display-xs` uses. Tailwind's preflight resets headings to `font-size: inherit`, so these render at the 19px body size: a phone visitor lands on a page whose H1 looks like a paragraph and the visual hierarchy is lost. At ≥640px the H1s jump to `display-lg`, which is why this looks fine on desktop. Text doesn't overflow, but it hurts first impression and likely scroll depth on the pages that get the most organic mobile traffic.
- **Fix:** add the missing tokens to `fontSize` in `tailwind.config.ts`, e.g.
  ```ts
  'display-md': ['clamp(1.75rem, 3vw + 0.75rem, 2.5rem)', { lineHeight: '1.15', letterSpacing: '-0.02em', fontWeight: '600' }],
  'display-xs': ['clamp(1.375rem, 2vw + 0.75rem, 1.75rem)', { lineHeight: '1.25', fontWeight: '600' }],
  'heading-md': ['1.625rem', { lineHeight: '1.3', fontWeight: '600' }],
  ```
  (a 28px floor at 320px with the longest H1 word "Representation"/"Opportunities" at 28px Playfair Bold ≈ 250px still fits in 288px; verify). Then add a lint/CI check that greps classes against the config so undefined tokens can't ship silently.

### H2. Mobile menu overlay cannot scroll, so bottom links and the Call/Text buttons are unreachable on short phones
- **Where:** `components/layout/Header.tsx:222` (`#mobile-menu`: `fixed inset-0 top-20 … xl:hidden`, no `overflow-y-auto`), with body scroll locked at `:41-48`.
- **Breaks at:** any phone ≤ ~740px of visible height, i.e. iPhone SE/8/mini, most Androids with browser chrome, and **all phones in landscape**. Content height ≈ 8 links × ~65px (`py-4` + 24px `text-heading`) + `py-8` + `mt-10` + the stacked Call/Text block ≈ 740px, against a visible menu area of (viewport − 80px header − browser UI). On a 667px-tall SE (≈ 550px visible) roughly the last three links ("Contact Us", "Team") and the Call/Text buttons are cut off, and because `body` is `overflow:hidden` and the overlay doesn't scroll, there is no way to reach them. This also hits the hamburger range 768–1279px (tablets in landscape).
- **Fix:** add `overflow-y-auto overscroll-contain` and a bottom padding that respects the dynamic viewport: `className="fixed inset-x-0 top-20 bottom-0 z-40 overflow-y-auto overscroll-contain bg-white xl:hidden"`; tighten to `py-3` rows (still ≥44px) and make the Call/Text block `sticky bottom-0 bg-white pb-[env(safe-area-inset-bottom)]` so it is always visible.

### H3. Valuation result's 3-column dollar figures overflow on phones
- **Where:** `components/forms/PropertyValuationForm.tsx:282-286` (`grid grid-cols-3 gap-3 text-center`, values at `text-heading-md sm:text-display-sm`, where `heading-md` is undefined (H1) so it's 19px bold).
- **Breaks at:** < ~430px. Each column is about (288 − 2×20 padding − 24 gaps)/3 ≈ 75px wide; a formatted figure such as `$12,345,678` is unbreakable and ≈ 125px at 19px Playfair Bold, so the Low/High values overlap the neighbouring column or are clipped. This is the payoff screen of the site's main lead-gen tool.
- **Fix:** `grid grid-cols-1 gap-4 sm:grid-cols-3`, drop the `border-x` on mobile (use `border-y sm:border-y-0 sm:border-x`), and add `break-words`/`tabular-nums`. Alternatively abbreviate on phones (`$12.3M`).

---

## MEDIUM

### M1. Sticky filter bar on `/listings` consumes ~40% of a phone screen
- **Where:** `app/listings/ListingsClient.tsx:263-300` (`sticky top-20 z-30`; search `min-w-[220px] flex-1` + up to three `h-11` selects + Grid/Map toggle inside `flex flex-wrap gap-3 py-4`).
- **Breaks at:** ≤ 480px. The controls wrap to 3–4 rows (≈ 56px each + `py-4`), so header 80px + filter bar ≈ 240–280px stay pinned while scrolling, leaving ~300px of a 667px screen for listing cards.
- **Fix:** make the bar non-sticky below `md` (`md:sticky`), or collapse the three selects behind a "Filters" button / bottom sheet and keep only search + toggle sticky. Give the selects `w-full min-w-0 sm:w-auto` in a 2-column grid on phones.

### M2. Tour scheduler grids are cramped at 320–375px
- **Where:** `components/forms/TourSchedulerForm.tsx:209` (`grid-cols-5` day buttons with 17px "Oct 18"), `:240` (`grid-cols-3` times), `:262` (`grid-cols-3` tour formats with icon + label + 15px description). It sits in a narrow card/sidebar, so the available width is often < 288px.
- **Breaks at:** ≤ 375px. Day cells are ≈ 45–50px wide, so "Oct 18" wraps to two lines or touches the border, and the three format cards (~85px) wrap their descriptions to 4–5 lines, making an uneven, hard-to-tap row. Tap targets are tall enough, but the width is not.
- **Fix:** `grid-cols-3 sm:grid-cols-5` for days (render 6 days, or horizontally scroll with `snap-x`), `grid-cols-1 min-[420px]:grid-cols-3` for formats (drop the description on phones), and keep `text-body-sm` ≥ 16px.

### M3. Nine forms lack `autocomplete` (and `inputMode` where useful), so mobile autofill and keyboards are weaker
- **Where (email/tel inputs with no `autoComplete`):** `components/forms/ListYourSpaceForm.tsx`, `DevelopmentOpportunityForm.tsx`, `DevelopmentInterestForm.tsx`, `CareerApplicationForm.tsx`, `TourSchedulerForm.tsx`, `NewsletterSignup.tsx`, `PropertyAlertsForm.tsx`, `app/contact/page.tsx`, `app/sell/SellInquiryForm.tsx`, `app/listings/[slug]/ListingContactForm.tsx`. Forms that do it right (use as the model): `InlineLeadForm`, `RetailLeasingInquiryForm`, `PropertyValuationForm`, `app/get-started/page.tsx`.
- **Positive:** `type="email"` / `type="tel"` are used consistently (60 inputs), form text is 17–19px (no iOS focus-zoom), the global `input,select,textarea { min-height: 3rem }` rule (`globals.css:104-107`) gives ≥48px targets, and 89 labels/aria-labels cover 60 inputs.
- **Impact:** on phones, no one-tap fill of name/email/phone, which is the biggest form-completion lever on mobile (the contact, sell and listing-inquiry forms are the conversion points).
- **Fix:** add `autoComplete="name" | "email" | "tel" | "organization"` (and `autoComplete="street-address"` for address fields); `inputMode="numeric"` on size/price fields (already done in the valuation form); `enterKeyHint="send"` on the last field.

### M4. Wide tables scroll sideways with no visual cue
- **Where:** `components/marketing/AvailableListingsTable.tsx:71-72` (`min-w-[640px]`), `components/marketing/CapRateTable.tsx:43-44`, `app/compare/page.tsx:105-106` (`min-w-[640px]`, noindex).
- **Breaks at:** < 640px. Each is wrapped in `overflow-x-auto`, so the page itself doesn't overflow (good), but the columns beyond the first are invisible and nothing suggests scrolling (first column isn't sticky, no edge fade).
- **Fix:** add a right-edge gradient (`after:` pseudo-element or `mask-image`) and a "Swipe →" caption `sm:hidden`; make the first column `sticky left-0 bg-white`; or render a stacked card list below `sm` for the listings table.

### M5. `variant="minimal"` header removes all navigation on mobile (and desktop)
- **Where:** `components/layout/Header.tsx` (`variant !== 'minimal'` gates both the nav and the hamburger); used by `/get-started` and `app/subscribe/confirmed/page.tsx:46-ish`.
- **Impact:** intentional for the quiz funnel, but on `/subscribe/confirmed` (a dead-end page reached from email) the only way out is the two buttons in the body. The global sticky bar is also suppressed on `/get-started`, `/sell`, `/contact`.
- **Fix:** keep the minimal header on `/get-started` only; use the default header (with menu) on confirmation pages.

---

## LOW

- **L1. No explicit viewport export / safe-area handling.** Add to `app/layout.tsx`: `export const viewport: Viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#1A1A1A' }` and add `pb-[env(safe-area-inset-bottom)]` to `MobileStickyCTA.tsx:77`, `listings/[slug]/MobileInquiryBar.tsx:28` and the property pages' sticky bars. Without it, the bars sit tight against the iPhone home indicator when the site is added to the Home Screen (`appleWebApp.capable` is true in the layout metadata).
- **L2. Hero scroll indicator overlaps content.** `app/page.tsx:~332` (`absolute bottom-8 … animate-bounce`, 40px tall) sits inside the `pb-12` (48px) padding, so on short phones it overlaps the "Browse properties" link and may intercept its taps. Hide on mobile (`hidden md:block`) or add `pointer-events-none`.
- **L3. Gallery arrows hidden below `sm`.** `components/marketing/ListingGallery.tsx:228,263` rely on swipe in the lightbox; make sure touch swipe is implemented (not verified statically), otherwise phone users can only close and reopen photos.
- **L4. Chat launcher stacking.** `components/chat/ChatWidget.tsx:202` sits at `max-md:bottom-24` to clear the 64px sticky bar; on the property pages (own sticky bar) and ≥768px/<1024px listing pages (`MobileInquiryBar` shows until `lg`) the offsets differ, so the launcher can overlap the bar's right button. Only mounted when `NEXT_PUBLIC_CHAT_ENABLED === 'true'`. Align offsets via a CSS variable for the bar height.
- **L5. Breadcrumb links are small tap targets.** `components/marketing/Breadcrumbs.tsx:58-66` (15px text, no vertical padding, truncated at 160/260px). Add `py-2` / `inline-flex min-h-[44px] items-center`.
- **L6. `min-h-screen` / `70vh` on mobile.** Used on ~25 `<main>` elements and `ListingsMap` (`height='70vh'`); harmless because content is taller, but on the map the 70vh box plus the 280px sticky stack (M1) can leave under 150px of map on a short phone. Use `dvh` units (`min-h-[100dvh]`, `70dvh`).

## Coverage notes

- **Responsive coverage:** ~750 breakpoint-prefixed utilities across pages/components (including billing/admin); `Container` pads `px-4 sm:px-6 lg:px-8`; footer, header, sticky CTA and listing pages are explicitly mobile-designed. I found no pages or sections without mobile handling. Fixed widths are limited to `min-w-[220px]`/`[640px]` (guarded by wrap/scroll), a `w-[380px]` chat panel (reset to full-screen under `md`), and 1200×630 OG-image components (not rendered to users).
- **Hidden on mobile:** only decorative or duplicative items (listing gallery thumbnails 2–3, "Grid/Map" text labels, desktop nav, the header phone number, which is replaced by a 44px phone icon and the sticky bar). No primary CTA is removed on phones.
- **Images/media:** no `<iframe>`/`<video>` embeds; images use `next/image` with `sizes` and Tailwind preflight `max-width:100%`.
- **Not verified statically:** touch-swipe in the lightbox, real rendering of long dynamic strings from the database (listing titles/addresses), Leaflet map controls' tap size (the `.leaflet-control-attribution` is set to 10px, `globals.css:582`), and third-party widgets (reCAPTCHA badge placement over the sticky bar). Test these on a device at 320, 375 and 430px.

## Suggested order

1. H1 (add the three missing tokens). One-line config change, biggest visible win on the highest-traffic SEO pages.
2. H2 (scrollable menu) and H3 (valuation result grid).
3. M1–M3 (listings filter bar, tour scheduler, autocomplete).
4. Low items alongside the next release.
