# Marketing Plan

Goal: maximize **quality signups and activated users** through ads and marketing, via **small incremental experiments** — never spend the budget upfront. Initial budget: the **$500 Google Ads credit** already on the account (expandable if a channel proves out).

**Operator: Claude Code.** This plan is executed by Claude in this repo, session over session. Division of labor:

- **Claude does:** write all ad copy/creatives and landing content, construct UTM-tagged links, set up and adjust campaigns by driving the local browser against the owner's logged-in ad accounts, run the attribution report, apply the decision rules, keep the budget ledger and experiment queue below up to date, and ship funnel/SEO code changes via PRs.
- **Owner does:** keep ad-account billing valid, approve each new experiment's budget cap before launch (starting or increasing spend always requires owner approval; stopping spend does not), confirm the interactive `yarn script:prod` prompt (or run it), and press "submit" on anything published under a human identity (Product Hunt, Show HN, community posts, sponsorship outreach emails).
- **Cadence:** while an experiment is live, Claude reviews performance every 3–4 days (attribution report + ad-platform dashboard), makes the kill/iterate/scale call per the framework below, and carries the experiment forward accordingly. The **`/marketing-operate`** project skill (`.claude/skills/marketing-operate/`) runs one full operating cycle — observe → decide → act → record, including launching planned experiments and pausing losing ones; starting or increasing spend always requires owner approval, while stopping spend does not. Invoke it on that cadence (manually, or on a schedule via `/loop` or `/schedule`). Any session picking up this work should read this file first — it is the source of truth for budget state and experiment status; per-experiment history lives in the diary (below).

## Context and constraints

- Product: ReadTube (https://www.read.tube) — turns YouTube (and Bilibili) subscriptions into a readable, searchable, annotatable inbox of AI-written summaries and articles. The differentiator vs. one-off "paste a URL" summarizers (Eightify, NoteGPT, Recall, etc.): it follows your **subscriptions** continuously, like a newsletter inbox, with search, notes, and multi-language articles.
- Pricing: **free during beta**. Paid tiers (Curator $10/mo, Scholar $30/mo) are "coming soon" and not purchasable — there is no Stripe integration yet. So there is no CAC-vs-LTV math to run; the funnel we can optimize today is **visit → signup → activation**.
- Success metrics, in order:
  1. **Cost per signup** (`SignupAttribution` row per signup, attributed by UTM).
  2. **Activation rate of paid signups** — an activated signup subscribed to ≥1 channel or added ≥1 video, and consumed something. A channel that delivers cheap signups who never activate is still a dead channel.
- Guardrail while free: treat **$5/signup** as the ceiling and **$2.50/activated-signup-adjacent** as the "interesting" line. These are placeholders until we see real numbers; tighten them once paid tiers exist and real LTV is measurable.
- **Ad policy: no known risk.** ReadTube is a wholesome productivity/reading tool; standard approvals expected. Keep ad copy claims mapped to real, shipped features anyway.
- **Google Ads credit (verified Aug 16, 2026):** the "$500 credit" is the *spend $500, get $500* intro offer on the existing Google Ads account (888-925-2284), which is shared with another product — "$500 away from $500 credit", deadline **Oct 13, 2026**. It is a match on real spend, not free budget, and there is no separate ReadTube ads account under this login (Google allows one intro credit per customer, and a fresh account would need its own billing setup). So ReadTube campaigns run as separate campaigns inside that account; combined Google spend across both products must hit $500 by Oct 13 for the $500 payout, which then funds scaling whatever won. If clean separation ever matters more than the credit, create a dedicated ReadTube ads account later.
- Reddit ads: the existing Reddit Ads account is tied to another product. Reddit's Business Manager does support multiple ad accounts per business, but creating additional ad accounts is limited to **managed** businesses (ones with a Reddit sales rep); self-serve advertisers effectively get one ad account per Reddit login. The workaround is a second Reddit user account on a different email (a Gmail `+` alias works) which can then be invited into the same Business Manager. Deprioritized: not needed for the current queue, and organic Reddit (Z track) comes first anyway.

## Assets

- **Product Hunt — launched (≈May 2026):** https://www.producthunt.com/posts/readtube-2 (post id 1140604). As of Sep 4, 2026 it shows 5 upvotes, 6 followers, no reviews; the launch predates attribution tracking (mid-Aug), so no signups are traceable to it and the launch-day traffic pattern is spent. The review page at `/producthunt` (`apps/web/src/app/producthunt/`) still holds the tagline, description, topics, maker comment, and gallery images for reuse (Show HN, directories). The `ProductHuntButton` (already wired to this post) is present but commented out in `Hero.tsx`/`Header.tsx`; enabling it is a social-proof call for the owner.
- **Landing page:** hero with rotating verb + "Get Started" → `/sign-up` (Clerk), features ("Built for depth, not distraction"), pricing, FAQ. Public sample-video previews in the hero dropdown.
- **SEO surface:** indexable public reader pages (`/p/videos/[videoId]`) with sitemap, robots.txt, canonicals, and a signup CTA — shipped in PRs #138–#141.

## Tracking (already in place)

First-touch attribution is captured automatically: `UtmParamTracker` stores UTM params / referrer / landing page in localStorage (earliest wins), and after sign-in `AttributionTracker` writes one `SignupAttribution` row per user (see DESIGN.md "Signup attribution"). A `signed_up` Vercel Analytics event fires alongside, and a **Google Ads conversion** ("ReadTube sign-up", tag `AW-18390610665`) fires at the same moment via gtag.js — the tag loads site-wide in production only (`GoogleAdsTag` in the root layout), so Google's conversion counts should mirror `signed_up` 1:1 minus ad blockers. Reporting:

```bash
cd apps/web
yarn script:prod scripts/reportSignupAttribution.ts --days 30                      # by source / medium / campaign
yarn script:prod scripts/reportSignupAttribution.ts --days 30 --group-by term      # per keyword / audience
yarn script:prod scripts/reportSignupAttribution.ts --days 30 --group-by content   # per ad creative
yarn script:prod scripts/reportSignupAttribution.ts --days 30 --group-by landing   # per landing page (organic/SEO)
```

The report shows, per group: signups → activated (subscribed a channel or added a video) → consumed (read at least one video) → generations requested.

### UTM conventions (mandatory for every paid link)

All ad links must land on **www.read.tube** and carry:

| Param | Convention | Example |
| --- | --- | --- |
| `utm_source` | platform | `google`, `reddit`, `newsletter-<name>` |
| `utm_medium` | buying model | `cpc`, `sponsorship`, `social` |
| `utm_campaign` | `<yyyymm>-<channel>-exp<N>` | `202608-google-exp1` |
| `utm_term` | keyword / audience | `youtube-summarizer` (Google: use `{keyword}` ValueTrack in a final-URL suffix) |
| `utm_content` | creative variant | `rsa-a` |

Example: `https://www.read.tube/?utm_source=google&utm_medium=cpc&utm_campaign=202608-google-exp1&utm_term={keyword}&utm_content=rsa-a`

## Experiment framework

Each experiment gets: a hypothesis, a budget cap, a duration, and a **decision rule written down before launch**. Default rules:

- **Kill** if cost per signup > $5 after ~$50 of spend, or zero signups after $30.
- **Iterate** (new keywords/creative, same channel) if cost per signup ≤ $5 but activation is near zero.
- **Scale** (double budget) if cost per signup ≤ $2.50 and at least a third of paid signups activate.
- Review cadence: every 3–4 days per running experiment; never more than one *new* channel in flight at a time.

## Experiment queue

### E1 — Google Search exact-match probe ($150 cap) — KILLED (ran Aug 16–31, 2026; closed out Sep 4)

Hypothesis: people searching for YouTube summarizer tools have exactly the problem ReadTube solves, and the subscription-inbox angle differentiates it enough to convert clicks into signups at ≤ $5.

- Campaign `202608-google-exp1` (id 24149259742), **enabled Aug 16, 2026** with owner approval: Search-only (Display/Search-partners/AI Max all off), ad group `summarizer-intent` with 9 exact-match high-intent keywords, one RSA (`rsa-a`), 5 negative keywords, Maximize Clicks with $2 max-CPC limit, **campaign total budget $150**, dates **Aug 16–31, 2026** (~$9.4/day).
- Landing: homepage with full UTMs per the convention above (`utm_term={keyword}` via campaign final-URL suffix, verified live).
- Ads/keywords entered Google's ad review at launch; approved and serving as of Aug 17. Campaign-scoped assets added Aug 17 (4 sitelinks, 6 callouts, 1 structured snippet) plus the "ReadTube sign-up" conversion action; image assets are not available on this account (Google eligibility gate).
- Success: per the decision rules; compare keywords via `--group-by term` and the Google Ads keywords report. Review cadence: every 3–4 days, first touchpoint ~Aug 19–20.
- **Aug 20 review (iterate):** $35.90 spent — but 96% of it on `[youtube video to text]`, which delivered all 12 signups at $2.99 each with near-zero activation (2 activated, 0 consumed): transcription intent, not summarizer intent. Paused that keyword; the 8 summarizer keywords barely served at the $2 max-CPC cap (54 impressions combined), so the core hypothesis is still untested. Owner approved raising the cap to $3 (applied and verified same day). Next review ~Aug 23 decides whether summarizer terms can serve at all.
- **Sep 4 close-out (kill):** the campaign spent its cap ($149.72) and ended Aug 31. Final: 1,717 impressions, 193 clicks, 11.24% CTR, $0.78 CPC; **29 signups → 6 activated → 2 consumed**, **$5.16/signup** (21% activation), $6.69/signup in the post-iteration phase. The search terms report shows ~85% of spend went to the plain query "youtube transcript" via close-variant matching, whichever transcript-flavored keyword was enabled; true summarizer exact terms had ~200 impressions in 16 days and 0/7 activation. Transcript-intent signups were the only ones that activated (6/22), read (2), or generated (5). Killed per rule; the transcript pocket carries into the re-scoped E2, and the activation problem (54 signups → 8 activated across *all* sources in the window) into the Z track.
- Details, exact copy, and the build log: `marketing/diary/202608-google-exp1.md`.

### E2 — Google Search transcript-intent probe ($150 cap proposed) — PLANNED, pending owner approval

Re-scoped Sep 4, 2026 from the competitor-alternative angle, per E1's `--group-by term` and search-terms results: "youtube transcript" is the only Google Search query with real exact-match volume at probe CPCs ($0.56–0.82), it converts to signup at 13–15%, and it produced E1's only activations, readers, and generations. The probe pairs transcript-intent exact keywords (`[youtube transcript]`, `[youtube video transcript]`, `[youtube to text]`, …) with a dedicated `/youtube-transcript` landing page whose paste-a-URL flow survives sign-up and pre-opens the Add video modal. Competitor-alternative keywords stay as a small secondary ad group (≤ $30) so the original angle gets a free volume read; `[youtube summarizer]` at 229 impressions in 16 days says they will barely serve. **Prerequisites:** the Sep 4 first-run empty-state PR merged, the transcript landing page shipped (next Z-track item), owner approval of the re-scope and the $150 cap. Launch target mid/late September so the spend counts toward the Oct 13 credit deadline. Plan and draft creatives: `marketing/diary/202609-google-exp2.md`.

### E3 — Micro-sponsorship (~$100–150, one slot) — later

One niche newsletter or small creator in the productivity / PKM / digital-minimalism space, chosen after E1/E2 results. Sponsored links carry `utm_source=newsletter-<name>` / `utm_medium=sponsorship`. Human-negotiated, no platform review.

### Z — Zero-dollar track (runs continuously alongside)

- **Product Hunt launch** — done (≈May 2026, see Assets). Remaining PH levers are small: collect a few reviews from activated users, and decide whether to show the badge on the landing page.
- **Show HN** — the source-available angle (ELv2, self-hostable) plays well there. Draft title, first comment, and submission notes in `marketing/show-hn.md` (adapted from the Product Hunt maker comment with stale claims fixed). Owner submits.
- **Organic Reddit** — r/productivity, r/digitalminimalism, r/InternetIsBeautiful, r/SideProject; genuine posts, not link drops. Owner submits.
- **SEO comparison/alternative pages** — "Eightify alternative", "NoteGPT alternative", "best YouTube summarizer" style pages; the category has heavy listicle competition but ReadTube's subscription-inbox angle is a real differentiator. Watch `--group-by landing` for which pages convert.
- **Public video pages** — already shipped; monitor indexing in Search Console and signups via `landing_page` values.
- **Wrong-tube page** — Search Console shows many homepage visits from people who mistyped another site's name. Signed-out, first-time visitors from Google Search see one line on the homepage that links to `/wrong-tube` (see DESIGN.md "Wrong-tube page"). The `wrong_tube` Vercel event counts each step from seeing the line to signing up. Judge it with `--group-by campaign` (`wrong-tube`): signups and, above all, activation. Remove the line if it brings no activated signups after a month.
- **Funnel conversion work** — at a few hundred visitors, signup-rate improvements beat more traffic. **Activation is the measured bottleneck** (Aug 5 – Sep 4: 54 signups → 8 activated → 3 consumed, paid and organic alike). Shipped Sep 4: the first-run inbox empty state now offers "Paste a video URL" alongside "Add your first channel" and drops the stale `UCxxxxx` hint. **Next:** the `/youtube-transcript` landing page with a paste-URL input that survives sign-up and pre-opens the Add video modal (also E2's prerequisite); then watch activation in the attribution report.

## Budget ledger

| Date | Experiment | Spend | Signups | Activated | Decision |
| --- | --- | --- | --- | --- | --- |
| Aug 16, 2026 | E1 `202608-google-exp1` | $0.00 | — | — | **LIVE** (owner-approved); $150 cap, ends Aug 31; ads in review |
| Aug 17, 2026 | E1 `202608-google-exp1` | $4.84 to date | — | — | Serving (7.55% CTR, $1.21 avg CPC); added sitelinks/callouts/snippet + sign-up conversion tracking; first review ~Aug 19–20 |
| Aug 20, 2026 | E1 `202608-google-exp1` | $35.90 to date | 12 | 2 | **Iterate**: `[youtube video to text]` ate 96% of spend, $2.99/signup but ~zero activation → paused it; summarizer keywords barely served ($2 cap losing auctions); $2→$3 max-CPC raise owner-approved and applied |
| Sep 4, 2026 | E1 `202608-google-exp1` | **$149.72 final** | 29 | 6 | **Kill**: ended Aug 31 at cap; $5.16/signup, 21% activation; ~85% of spend went to "youtube transcript" close variants (the only activating traffic); summarizer exact terms have no volume and 0/7 activation |
| Sep 4, 2026 | E2 `202609-google-exp2` | $0.00 | — | — | **Planned** (re-scoped to transcript intent, $150 cap proposed); blocked on the transcript landing page and owner approval |

Total spent: **$149.72** (E1, concluded). No ReadTube spend is running. Credit status: **$149.70 of $500** toward the spend-$500-get-$500 offer on the shared ads account (the other product has spent $0), deadline Oct 13, 2026 — **$350.30 more combined spend** is needed for the payout; E2 at $150 gets partway, the rest has to come from either a scaled E2 or the other product.

## Experiment diary

Every experiment gets a diary file in **`marketing/diary/`**, named after its `utm_campaign` id (e.g. `202608-google-exp1.md`), following `marketing/diary/TEMPLATE.md`. The diary is the durable memory of execution: setup with exact UTM links, a dated execution log appended at every review touchpoint (never rewritten), findings, and the final outcome with the kill/iterate/scale decision. Create the file at planning time (status `planned`), fill in Setup at launch, and close it out with Outcome when the experiment ends — killed experiments record their findings too. The ledger above stays the at-a-glance budget summary; the diaries hold the detail.
