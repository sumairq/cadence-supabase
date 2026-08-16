# Handoff: Cadence landing header redesign

## Overview
Redesign of the header/hero of the Cadence landing page (1:1 instructor booking). The old header was a plain cream page with a stacked headline, search field and week calendar. The new one keeps the cream page but introduces a full-width photographic band directly under the headline; the search bar and a "next opening" card sit on top of that band as an overlay. The week calendar continues below, unchanged in function.

## About the Design Files
The files in this bundle are **design references created in HTML** — prototypes showing intended look and behavior, not production code to copy. Recreate them in the target codebase's existing environment (React, Vue, Svelte, native, etc.) using its established components, tokens, and patterns. If no environment exists yet, pick the framework appropriate to the project and implement there.

Note: `.dc.html` files are a design-tool format. Open them in a browser to view; read the markup between `<x-dc>` and `</x-dc>` for structure. Styling is deliberately inline — treat it as spec values, not as an authoring style to copy.

## Fidelity
**High fidelity.** Colors, type, spacing, and states below are final and should be matched. Layout is desktop-first; responsive rules were not designed (see Responsive below).

## Screens / Views

### 1. Landing page — `Cadence Landing.dc.html` (the chosen direction, "1C")
**Purpose:** visitor understands the offer, searches for an instructor, or scans open hours this week.

Page background `#FCF9F1`, text `#16151A`. Content column max-width **1400px**, centered, horizontal padding **52px** — except the photo band, which is full-bleed edge to edge.

Vertical order:

**a. Nav bar** — padding 26px 52px, space-between.
- Wordmark "Cadence": Archivo 700, 23px, letter-spacing −0.02em, `#16151A`.
- Links "Browse", "Teach", "Log in": Archivo 400, 15px, `#4A4553`, 32px gap. Hover: `#A96F1B`.

**b. Headline block** — padding 52px 52px 44px, flex row, `align-items: flex-end`, gap 56px.
- H1, max-width 820px, Archivo 700, **66px**, line-height 1.0, letter-spacing −0.032em, `text-wrap: balance`. Copy: "Book an hour with someone who has *already done it.*" — the final phrase is an `<em>`: Newsreader italic 400, same size, color `#A96F1B`.
- Support paragraph, max-width 290px, Newsreader 400, 19px/1.5, `#5C5748`. Copy: "1:1 sessions with instructors who teach for a living. Real open times, one payment. No packages, no subscription."

**c. Photo band (the core of the redesign)** — full-bleed, height **340px**, background `#16151A` behind the image.
- Image: object-fit cover, fills the band. In the prototype this is a drop-in placeholder component (`image-slot.js`); in production it is a normal responsive `<img>`/CDN image. Art direction: a wide, low-contrast photo of a lesson in progress, subject weighted to the right so the left side stays quiet under the scrim.
- Scrim overlay, `pointer-events: none`, full inset:
  `linear-gradient(90deg, rgba(20,17,26,.86) 0%, rgba(20,17,26,.58) 52%, rgba(20,17,26,.22) 100%)`
- Overlay content: same 1400px / 52px content column, vertically centered, space-between, gap 36px. Overlay wrapper is click-through; the search block and card re-enable pointer events.
  - **Search block** (width `min(58%, 640px)`, column, gap 14px):
    - Label "SEARCH INSTRUCTORS": IBM Plex Mono 400, 11px, letter-spacing 0.16em, uppercase, `#D89B3C`.
    - Field row: background `#FCF9F1`, radius 4px, padding 8px, gap 10px.
      - Input: transparent, no border, Archivo 17px, `#16151A`, padding 12px, placeholder "guitar, German, squats…" in `#9A9382`.
      - Button "Find someone": background `#2B2140`, text `#FCF9F1`, Archivo 600 16px, padding 14px 26px, radius 3px. Hover `#3A2D57`.
    - Try-links row (14px, `rgba(252,249,241,.66)`): "Try" + piano · Spanish · systems design · strength, each `#FCF9F1` with a 1px `rgba(252,249,241,.4)` underline. Links to prefilled search results.
  - **"Next opening" card** (right): background `rgba(252,249,241,.12)`, 1px border `rgba(252,249,241,.24)`, radius 4px, padding 22px 24px, `backdrop-filter: blur(6px)`, column gap 8px.
    - Label "NEXT OPENING": IBM Plex Mono 11px, 0.14em, uppercase, `rgba(252,249,241,.66)`.
    - Value "27 min": Archivo 700, 32px, −0.02em, `#FCF9F1`. Live countdown to the soonest bookable slot.
    - Meta "Yusuf Demir · guitar": Newsreader 17px, `rgba(252,249,241,.82)`. Links to that instructor's booking page.

**d. Stats strip** — padding 18px 52px, space-between, IBM Plex Mono 12px, 0.1em, uppercase, `#8A8272`, 1px bottom border `#E7E1D3`. Left "12 instructors · 7 categories", right "180 sessions open this week". All numbers are live.

**e. Week calendar** — padding 48px 52px 80px.
- Header row: left "THIS WEEK · OPEN HOURS" (IBM Plex Mono 12px, 0.14em, uppercase, `#6B6558`); right "Amber marks a bookable hour" (Archivo 14px, `#6B6558`). 22px below.
- Body: flex, gap 10px. Hour rail 34px wide, IBM Plex Mono 11px `#A39B8B`, labels 06/10/14/18/22 at 48px intervals down a 220px track.
- 7 day columns in a `repeat(7, 1fr)` grid, gap 12px. Each column: day label above (IBM Plex Mono 11px, 0.1em, uppercase, `#6B6558`; today is `#A96F1B` with the date in `#16151A` bold), then a 220px track, background `#F4F0E6`, radius 3px, with two 1px `#E7E1D3` divider lines at 1/3 and 2/3.
- Sessions: 3px-tall `#D89B3C` bars, inset 8px from the left, top offset = start time, width = duration. **Constrain bars with `left:8px; right:8px` or a max-width — percentage widths near 100% overflow the column.** In production these are real availability records, hoverable/clickable to open the slot.

### 2. Direction comparison — `Cadence Header.dc.html`
Three explored header directions side by side (1A full-bleed, 1B split panel, 1C chosen). Reference only; do not implement 1A/1B.

## Interactions & Behavior
- Search: typing filters/suggests instructors; submit (button or Enter) navigates to results. Try-links are one-click prefilled searches.
- Nav links navigate; "Log in" opens auth.
- Next-opening card: countdown ticks each minute; the whole card links to that instructor's booking flow.
- Calendar bars: hover raises a tooltip (instructor, subject, time, price); click opens booking. Hover state suggested: bar height 3px → 5px, color `#C88A2B`, 120ms ease.
- Photo band: static, no parallax. Image must load with a `#16151A` background behind it so the overlay text is legible before/without the image.
- Loading: skeleton the stats strip and calendar bars in `#F4F0E6`; keep the headline and search interactive immediately.
- Empty search results: keep the band and search; replace results with a suggestion list.

## Responsive
Not designed. Recommended: below ~900px, drop the "next opening" card out of the band (move it under the search as an inline line of text), let the band grow to ~420px, headline to ~40px, and turn the 7-column calendar into a horizontally scrollable strip or a day-by-day list.

## State Management
- `query` (search input), `suggestions`, `isSearching`
- `nextOpening` { minutes, instructorName, subject, href } — polled or countdown-derived
- `weekAvailability` — array of 7 days, each an array of { startMinute, durationMinutes, instructorId, subject, href }
- `stats` { instructorCount, categoryCount, openSessionCount }
- Header prop toggles carried in the prototype: `showTryLinks`, `showNextOpening` (both default true).

## Design Tokens
Colors
- Page cream `#FCF9F1`; secondary surface `#F4F0E6`; hairline `#E7E1D3`
- Ink `#16151A`; body `#5C5748`; muted `#6B6558`; faint `#8A8272`; faintest `#A39B8B`; placeholder `#9A9382`
- Nav link `#4A4553`
- Navy (primary action) `#2B2140`, hover `#3A2D57`
- Amber `#D89B3C`; amber text-on-cream `#A96F1B`
- Band base `#16151A`; scrim stops `rgba(20,17,26,.86 / .58 / .22)`
- On-dark text `#FCF9F1`, secondary `rgba(252,249,241,.82 / .66)`; glass fill `rgba(252,249,241,.12)`, glass border `rgba(252,249,241,.24)`

Type — Archivo (400/500/600/700) UI + headlines; Newsreader (400, italic) editorial paragraphs and names; IBM Plex Mono (400/500) labels, stats, dates.
- H1 66/1.0/−0.032em 700 · Wordmark 23/700/−0.02em · Card value 32/700/−0.02em
- Body serif 19/1.5 · small serif 17 · UI 15–17 · small UI 14
- Mono labels 11–12px, uppercase, letter-spacing 0.1–0.16em

Spacing: 8 / 10 / 12 / 14 / 18 / 22 / 26 / 32 / 44 / 48 / 52 / 56 / 80. Content max-width 1400, gutter 52.
Radius: 3px (buttons, tracks), 4px (fields, cards). Band height 340; calendar track 220.
Shadows: none in the chosen direction — depth comes from the photo band and the scrim.

## Assets
- No production images included. The band uses a placeholder slot; supply a licensed wide photo (≥2400px wide, low contrast, subject right-weighted).
- Fonts from Google Fonts: Archivo, Newsreader, IBM Plex Mono. Self-host in production.
- `image-slot.js` is a prototype-only drag-and-drop placeholder component. Do not ship it.

## Files
- `Cadence Landing.dc.html` — the design to implement.
- `Cadence Header.dc.html` — the three explored directions (context only).
- `image-slot.js` — prototype image placeholder (not for production).
