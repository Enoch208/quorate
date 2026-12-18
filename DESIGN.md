# Quorate design standard

Every Quorate page must help a player answer three questions. Can we play? What will I pay? What happens to my money if the group changes?

This standard covers the website, booking flow, receipts, overlays, error states and product footage. Apply it to new routes and changes to existing ones. An intentional change to a shared pattern must update its implementation, this guide and the relevant tests together.

## 1. Choose a page structure

| Surface | Required order | Existing implementation |
| --- | --- | --- |
| Homepage | Promise, player and captain actions, optional film, price comparison with simulation context, payment rules and recorded testnet runs, walkthrough, refund example, questions | [Home](apps/web/app/page.tsx) |
| Price comparison | What changes, player count control, price per player, reason, join action | [Match](apps/web/components/match.tsx) and [phone](apps/web/components/phone.tsx) |
| Walkthrough | One open explanation, its matching visual and an action that opens the relevant example | [Guide](apps/web/components/guide.tsx) and [scenes](apps/web/components/match-scenes.tsx) |
| Dashboard | Sidebar, page title, join and create actions, next decision, personal money, week and fixtures | [Workspace](apps/web/components/dashboard/workspace.tsx) and [overview](apps/web/components/dashboard/overview.tsx) |
| Game and money lists | Current section, search by venue or date, filter, linked records with role and status, recovery for empty results | [Records](apps/web/components/dashboard/records.tsx) |
| Captain | Fixture terms, review, publish, share, latest feasible split, explicit close or cancellation, outcome | [Creation](apps/web/components/captain-create.tsx) and [management](apps/web/components/captain-manage.tsx) |
| Shared invitation | Fixture, joining deadline, private maximum, hold, edit and leave controls, personal outcome | [Join](apps/web/components/player-invite.tsx) and [private receipt](apps/web/components/player-receipt.tsx) |
| Invitation | Fixture, deadline, share, private limit, effect of that limit, join action and alternative outcome | [Booking](apps/web/components/booking.tsx) |
| Receipt | Outcome, fixture, what changed, itemised amounts, personal total, next action | [Receipt](apps/web/components/receipt.tsx) |
| Menu or search | Clear purpose, close control, labelled destinations, recovery for no results | [Navigation](apps/web/components/navigation.tsx) and [search](apps/web/components/search.tsx) |
| Loading, empty or error | Identify what is happening, preserve known information, provide a way forward when action is possible | [Loading state](apps/web/components/booking.tsx) and [missing page](apps/web/app/not-found.tsx) |

Use the closest structure. A new route does not justify a new visual identity. Reuse `Header`, `Logo`, `Fixture`, `Ledger`, `Arrow` and the existing controls before adding a component. Give the page one main heading and each decision one primary action.

## 2. Composition and spacing

- Keep the fixed campaign header on one line on the public homepage and missing-page screen. Place the radial mark and Quorate wordmark at the left and one contextual link at the right. Align their vertical centres. Keep status banners, promotional copy and extra actions out of this row.
- Use the shared `.container` for editorial sections. It caps content at 1,560 px with side gutters of `clamp(18px, 5vw, 76px)`. At a 1,800 px viewport, the content edges sit 120 px from each side.
- Anchor the homepage to the glowing football horizon. Keep the two-line title above the moving light and both role buttons below it. Leave the gap clear. Explain the split at the fixture, without a paragraph over the ball.
- Pair the primary player action with an outlined captain action. Only the film control sits below them. Put live Fiber testnet play in the game menu, search and footer. Explain the simulation at the price comparison and on the demo fixture, before a player commits.
- Give the product visual roughly half the width of a desktop section. The walkthrough uses 41% for the text and 53% for the scene. Keep headings and actions on the same left edge. Stack the scene above the steps at 900 px and below.
- Use the dashboard workspace for game creation, review, invitations, confirmation, receipts and both interactive demos. Keep the fixture and total alongside the decision. Use 18 px outer gutters and 18 px inner padding on phones.
- Group related items with 8–16 px gaps. Use 24–40 px between major elements in a group. Start a new editorial section with 48–72 px on mobile or 72–150 px on desktop. Reuse an existing layout rule before creating a new spacing value.
- Separate receipt lines with alignment and a single rule above the personal total. Reserve rounded surfaces for actual content groups, media and controls. Never wrap each paragraph, statistic or line item in a card.

### Dashboard layout

- All dashboard routes share one layout. At 901 px and above, use a left-aligned paper sidebar and white workspace. At 900 px and below, use a labelled drawer with a visible close button. Keep the active destination visible and marked with `aria-current`. Keep search, join and create available at both sizes.
- Use the shared [Hugeicons component](apps/web/components/icon.tsx) for every interface icon, including public pages, search, dialogs, calendars, disclosures and empty states. Import individual glyphs and keep the shared 1.7 stroke width. Keep the custom crest and data visualisations separate. Use 24–28 px sidebar icons, 22–24 px detail icons and 21 px detail icons on phones. Give icon-only buttons an accessible name. Keep accompanying icons decorative.
- On desktop, align the sidebar profile with the bottom edge of the empty schedule. Use the shared `--edge` inset at both ends, between 24 and 64 px. Let additional fixtures extend the page naturally. On phones, leave 26 px or the device safe area below the final row, whichever is larger.
- Use the pitch photo for the featured fixture. Put outstanding refunds first, followed by games ready for confirmation and the next active fixture. Label an example explicitly. Never include a sample invitation in personal totals or the schedule.
- At 705 px and below, stack the fixture and money summary. Keep money in tabular figures and reserve blue for active controls and actions. Use text alongside every status. Label team totals separately from personal refunds.
- Group dates by London day, including when clocks change. Let users move between weeks and select a day. Show what the date filter means even when nothing matches. A record must link directly to the appropriate game or private receipt.
- Use [GameShell](apps/web/components/game-shell.tsx) and [Fixture](apps/web/components/fixture.tsx) throughout the booking flow. Preserve the workspace heading, dashboard link, search, current navigation item and mobile drawer. The main action replaces the dashboard’s join and create shortcuts during a task.
- At 745 px of available content width, place the task on the left and the fixture on the right. Align the top and bottom edges and use the dashboard column gap. Below that width, stack the fixture above the decision with a 16 px gap. Keep the first mobile form focused on the inputs and show the fixture at review.
- Use the same pitch photo, venue, date, player count, fee and deadline throughout. Derive draft prices from the selected fee. Put personal refunds immediately below the amount owed, with exports and team totals secondary. Keep actions in document flow so they never obscure a value.

## 3. Colour and surfaces

Use the tokens in [base.css](apps/web/app/base.css). Extend a shared token when a new semantic role is necessary. Do not introduce a route-specific primary colour.

| Token | Value | Use |
| --- | --- | --- |
| `--night` | `#0b0f1c` | Opening, price comparison, footer and dark overlays |
| `--ink` | `#171a29` | Headings, personal totals and dark text on light surfaces |
| `--paper` | `#f6f7fb` | Light background for the refund explanation |
| White | `#ffffff` | Primary type on dark backgrounds, receipts and FAQ surface |
| `--blue` | `#375ed3` | Primary action, selected limit, player progress |
| `--muted` | `#586074` | Supporting copy on white |
| `--line` | `#e1e5ee` | Light surface dividers |

- Let the dark opening flow through the walkthrough. Switch to paper for the refund example and white for the questions. Change header text, button border and background together. Keep them legible when scrolling in either direction.
- Use blue for interaction and emphasis. Reserve amber for a labelled pending or interrupted outcome. Keep warm light inside the artwork. Never communicate a payment status by colour alone.
- Require at least 4.5 to 1 contrast for normal text and 3 to 1 for large text and essential control boundaries. Check the lightest and darkest animation frames. Adjust the backdrop before adding shadows to copy.
- Use the same 20 px radius for dashboard panels, fixtures and receipts. Keep dividers at 1 px. Use translucent surfaces only where an image or the horizon sits underneath. Preserve opaque backgrounds behind amounts.

## 4. Type and numbers

Use locally served **DM Sans Variable** for language and **Inter Variable** for aligned figures. Keep the font imports in [layout.tsx](apps/web/app/layout.tsx). Review line breaks after both fonts finish loading.

| Role | Phone | Desktop | Treatment |
| --- | --- | --- | --- |
| Homepage title | 42–88 px | Fluid up to 174 px | Weight 470, line height 0.99, tracking −0.012 em, two balanced lines |
| Editorial heading | 34–64 px | 46–88 px | Weight 470, line height around 1.04 |
| Dashboard and booking title | 25–30 px | 34–44 px | Weight 520, line height 1.1, tracking −0.025 em, allow long outcomes to wrap beside the dashboard link |
| Body | 16–18 px | 18–24 px | Weight 400, line height 1.45–1.6, usually 25–30 em wide |
| Supporting details | 13–14 px | 14–16 px | Dates, units, captions and secondary instructions |
| Amounts | 16 px rows, 26 px total | 19 px rows, 26 px total | Tabular figures, weight 540–560, right aligned |

Keep amounts with their units. Align decimals in each column. Emphasise the player’s final amount once. Never shrink the entire page, truncate a status or let a currency label fall onto a line by itself. Shorten the wording or change the layout.

## 5. Words and financial states

Use direct, everyday British English. Write for the player reading the invitation. Start with the result or decision. Use sentence case, one idea per sentence and a concrete action. Keep headings short enough to read without pausing the animation.

| Situation | What the player must understand | Example wording |
| --- | --- | --- |
| Preview | A quote depends on who joins | With you, all ten can play. |
| Limit | The maximum is private and can exceed the charge | What’s the most you’ll pay? |
| Money held | A hold can be released before a payment | Released without charge |
| No affordable split | Explain which equal share failed and what was released | The game is off. Nobody paid. |
| Refusal after collection | Explain that the venue owes each payer their payment back | Owed to you |
| Booked | The receipt shows the player’s share. Only claim venue confirmation for a verified booking. | Demo booking complete. No venue was contacted. |
| Refund due | The share falls automatically. Label simulated receipt or explain how to claim a payment to the player’s wallet. | Owed to you |
| Refund received | The player has received the refund | You received |

- Show venue, full date, local time zone, deadline, headcount, total and personal share before commitment. Never reveal a teammate’s private limit.
- Anchor demo context to the fixture with **Demo** and to the film with **Booking demo**. Show the test unit alongside the price. Keep the global header and promotional artwork free of repeated disclaimers. A real testnet flow must identify its network and surface failures explicitly.
- Derive amounts and counts from [the domain package](packages/domain/booking.ts). Format amounts with `display()`. The same inputs must produce the same figures in the page, mockup, receipt and film.
- A release covers money that was never charged. A refund follows payment. Keep the two games distinct. Show projected venue proceeds while a refund is due and actual proceeds after receipt. Animation, navigation and elapsed time cannot confirm payment.
- Label actions by their consequence. Use “Join for up to …”, “See what happens without me” or “Start over”. Never imply a real booking in the demo. Avoid filler, unexplained abbreviations, fake activity, customer logos and unverified claims.

## 6. Interaction, artwork and motion

- Give interactive controls a minimum 44 × 44 px target. Primary controls use the shared blue pill, white label and one arrow where it indicates progression. Secondary actions use text or an outline.
- Support Tab, Enter, Space and native radio navigation. Provide visible focus, accessible names and text for every state. Escape closes a dialog and returns focus to its trigger. Keep sticky actions clear of the selected control, disclosure and final receipt amount.
- When search opens, focus the text field. Keep workspace search on white and public search on night. Give the whole search row a tinted surface and a fine contrasting divider. Preserve a visible caret, a high-contrast outline in forced colours, and visible focus on results, links and buttons. Arrow keys move through results. Escape returns to the trigger. Never suppress focus globally.
- Use the existing floodlit pitch photograph for the fixture, the live phone preview for price changes and the segmented ring for the refund example. Keep prices, dates and statuses as live text on the website. Crop by focal point and reserve media dimensions before loading.
- Use [the artwork sources](apps/web/art) for generated graphics. Check a poster, a moving frame and the loop boundary. Regenerate the film after changing its prices or labels. Ensure unreadable media has a working alternative.
- Use `--ease` for transitions. Allow 180–300 ms for control feedback, 350–560 ms for a scene change and up to 900 ms for the opening. Keep scroll native. Scrubbing backwards must restore the previous scene and its matching text.
- Only pin the guide above 900 px wide and at least 680 px high with motion enabled. Taps and keyboard controls must work at every width. Honour reduced motion and pause with a still horizon, no scroll pinning and immediate state changes. Start the silent booking film only on request and keep playback controls available.

## 7. Release checklist

A page fails review if any applicable check fails. Record the route, state, viewport and reproduction steps for each failure.

- [ ] Review at 375 × 812, 390 × 844 and 1440 × 900. Check 320, 768, 1024 and 1800 px widths and both sides of a changed breakpoint.
- [ ] Verify the first viewport, a mid-scroll frame, the end and the return scroll. Check a direct link, a reload and a slow load. No horizontal scrolling, clipped text, accidental blank space or actions obscured by fixed UI.
- [ ] Compare the invite, higher limit, confirmed booking, failed booking, refund due and refund received. Check each total and the wording against the domain result.
- [ ] Use two isolated browser profiles for captain and player. Verify a private receipt cannot be read by another player, confirm dashboard totals after a late join, and check that a stale price cannot be confirmed. Check the empty dashboard, desktop sidebar, mobile drawer and direct URLs.
- [ ] Test the keyboard path, focus return, reduced motion, manual pause, video fallback, empty search and a missing page. Confirm the mode is clear in any standalone receipt or film.
- [ ] Review the changed screens in Chromium and WebKit. Inspect screenshots at actual size after fonts load. A passing test suite alone cannot establish visual quality.
- [ ] Run the following from the repository root and resolve failures before shipping.

```sh
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm exec playwright test --browser=chromium
pnpm exec playwright test --browser=webkit
```
