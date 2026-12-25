---
version: alpha
name: Code Otter
description: Self-hosted pull request code review and scoring platform. Combines high-density technical daylight dashboards and GitHub-native review reports with an animated ordered-dither WebGL login showcase.
colors:
  background: "#ffffff"
  foreground: "#1f1f1f"
  primary: "#111111"
  on-primary: "#ffffff"
  brand: "#c2410c"
  on-brand: "#ffffff"
  brand-amber: "#f59e0b"
  brand-cream: "#fcecd9"
  showcase-bg: "#0a0a0b"
  showcase-fg: "#ffffff"
  showcase-muted: "#b3b3b3"
  surface-card-shell: "#fafafa"
  surface-panel: "#ffffff"
  surface-header: "#efefef"
  surface-muted: "#f3f3f3"
  surface-accent: "#ededed"
  surface-code: "#f5f5f5"
  sidebar-bg: "#f7f7f7"
  sidebar-fg: "#333333"
  sidebar-accent: "#e9e9e9"
  text-secondary: "#525252"
  text-muted: "#6b6b6b"
  border: "#e6e6e6"
  border-card: "#e5e5e5"
  ring-track: "#e9e9e9"
  badge-fg: "#404040"
  ok-bg: "#f0fdf4"
  ok-ring: "#15803d"
  warn-bg: "#fffbeb"
  warn-ring: "#b45309"
  bad-fg: "#991b1b"
  bad-bg: "#fef2f2"
  bad-ring: "#b91c1c"
  muted-bg: "#fafafa"
  info-bg: "#eff6ff"
  accent-bg: "#faf5ff"
typography:
  showcase-display:
    fontFamily: Inter
    fontSize: 40px
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: -0.025em
  login-h1:
    fontFamily: Inter
    fontSize: 28px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.025em
  stat-value:
    fontFamily: Inter
    fontSize: 22px
    fontWeight: 600
    lineHeight: 1
    fontFeature: "'tnum' 1"
  ring-score:
    fontFamily: Inter
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1
    fontFeature: "'tnum' 1"
  review-title:
    fontFamily: Inter
    fontSize: 18px
    fontWeight: 600
    lineHeight: 1.4
  topbar-title:
    fontFamily: Inter
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.5
  body-md:
    fontFamily: Inter
    fontSize: 15px
    fontWeight: 400
    lineHeight: 1.5
  label-md:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.4
  section-caps:
    fontFamily: Inter
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: 0.025em
  meta-sm:
    fontFamily: Inter
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.4
  code-inline:
    fontFamily: ui-monospace
    fontSize: 12.5px
    fontWeight: 400
    lineHeight: 1.4
  badge-xs:
    fontFamily: Inter
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.2
    fontFeature: "'tnum' 1"
  showcase-caps:
    fontFamily: Inter
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0.14em
rounded:
  badge: 4px
  xs: 5px
  sm: 6px
  md: 8px
  lg: 10px
  xl: 12px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 28px
  2xl: 40px
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.body-md}"
    rounded: "{rounded.lg}"
    padding: 16px
    height: 48px
  button-outline:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
    typography: "{typography.label-md}"
    rounded: "{rounded.md}"
    padding: 8px
    height: 36px
  stat-card-shell:
    backgroundColor: "{colors.surface-card-shell}"
    textColor: "{colors.foreground}"
    typography: "{typography.body-md}"
    rounded: "{rounded.xl}"
    padding: 14px
  stat-card-panel:
    backgroundColor: "{colors.surface-panel}"
    textColor: "{colors.foreground}"
    typography: "{typography.stat-value}"
    rounded: "{rounded.lg}"
    padding: 16px
  table-header:
    backgroundColor: "{colors.surface-card-shell}"
    textColor: "{colors.text-muted}"
    typography: "{typography.badge-xs}"
    padding: 8px
  badge-ok:
    backgroundColor: "{colors.ok-bg}"
    textColor: "{colors.badge-fg}"
    typography: "{typography.badge-xs}"
    rounded: "{rounded.badge}"
    padding: 6px
  badge-warn:
    backgroundColor: "{colors.warn-bg}"
    textColor: "{colors.badge-fg}"
    typography: "{typography.badge-xs}"
    rounded: "{rounded.badge}"
    padding: 6px
  badge-bad:
    backgroundColor: "{colors.bad-bg}"
    textColor: "{colors.badge-fg}"
    typography: "{typography.badge-xs}"
    rounded: "{rounded.badge}"
    padding: 6px
  badge-muted:
    backgroundColor: "{colors.muted-bg}"
    textColor: "{colors.badge-fg}"
    typography: "{typography.badge-xs}"
    rounded: "{rounded.badge}"
    padding: 6px
  badge-info:
    backgroundColor: "{colors.info-bg}"
    textColor: "{colors.badge-fg}"
    typography: "{typography.badge-xs}"
    rounded: "{rounded.badge}"
    padding: 6px
  badge-accent:
    backgroundColor: "{colors.accent-bg}"
    textColor: "{colors.badge-fg}"
    typography: "{typography.badge-xs}"
    rounded: "{rounded.badge}"
    padding: 6px
---

# Code Otter

Specification of the visual identity, token system, and component patterns across **Code Otter** ([`web/src/`](./web/src) and [`core/server.ts`](./core/server.ts)), structured according to the open [Google Stitch `DESIGN.md`](https://github.com/google-labs-code/design.md) specification.

## Overview

**Technical Utilitarianism meets Retro-Compute Precision.** Code Otter is an engineering tool that evaluates pull requests for code quality, blast radius, correctness risk, test coverage, readability, and PR hygiene using open-weight or hosted models.

The visual identity balances two distinct moods:
1. **High-Contrast Daylight Workspace** (Home Dashboard, Repository Queues, PR Review Reports, and Settings): Crisp white canvases (`#ffffff`), stone-grey card headers on the review page (`#efefef`), soft off-white sidebar and card shells (`#f7f7f7` / `#fafafa`), 1px structural hairlines (`#e6e6e6`), and zero decorative chrome. It reads like a fast, information-dense developer console blended with GitHub's native PR timeline.
2. **Dithered Shader Showcase** (Split Login Page): The right column of `/login` contrasts the utilitarian left sign-in column with a deep obsidian canvas (`#0a0a0b`) running a live WebGL 8×8 Bayer ordered-dither fragment shader (`DitherCanvas`) quantized at chunky `3px` cells into burnt orange (`#c2410c`), warm amber (`#f59e0b`), and cream (`#fcecd9`).

Core philosophical pillars enforced across every screen:
- **Talk to technical people**: No marketing filler or explanatory prose for concepts engineers already understand. Every setting is a label, a plain control, and an optional one-line hint.
- **Server-driven JSON schemas, one generic renderer**: Read-only dashboards (`HomePage`) are rendered by [`JsonReport`](./web/src/components/json-report.tsx); all settings and admin pages (`SettingsPage`) are rendered by [`JsonForm`](./web/src/components/json-form.tsx).
- **Plainest control wins**: Native `<select>` picklists over card selectors and `<input type="range">` over custom slider libraries.
- **Layout stability**: Cards reserve space for empty subtitles and action buttons (`invisible` when omitted) so neighbor cards never mismatch in height, and every page loads with a layout-mirroring skeleton ([`web/src/components/skeletons.tsx`](./web/src/components/skeletons.tsx)).

## Colors

The color system is built on neutral monochrome surfaces punctuated by a single interactive brand hue (**Burnt Orange**, `#c2410c`) and a three-tier semantic scoring palette (`ok`, `warn`, `bad`).

### Core Surfaces & Ink
- **Background (`#ffffff`)**: Main application viewport (`SidebarInset`), table bodies, and the inset body panel inside dashboard KPI cards.
- **Foreground (`#1f1f1f`)**: Primary body copy, table cells, and headings.
- **Primary Ink (`#111111` / `#ffffff`)**: High-emphasis primary buttons (`Continue with <provider>` on Login, `Save`, `Open pull request`).
- **Brand Orange (`#c2410c`)**: Interactive links (`text-brand`), active sidebar submenu indicator bars (`bg-brand`), range/checkbox input `accent-brand`, download progress bars, and focus rings (`--ring`).
- **Sidebar Surface (`#f7f7f7`) & Accent (`#e9e9e9`)**: Separates navigation from the `#ffffff` workspace via a `1px` `#e6e6e6` border; active/open dropdown triggers switch to `#e9e9e9`.
- **Card Header Surface (`#efefef`)**: Header bar of the review page cards (findings, scores, AI review) and of the Tools card.
- **Nested Card Shell (`#fafafa` / `bg-neutral-50`)**: Outer frame of dashboard KPI stat cards and table header rows (`DataTable`).
- **Showcase Dark (`#0a0a0b`)**: Background of the right-hand `/login` showcase column and bottom gradient scrim (`from-[#0a0a0b] via-[#0a0a0b]/70 to-transparent`).

### Semantic Scoring & Status Roles
Scores (`0–100`) pass through `tone(value, invert)` in [`web/src/types.ts`](./web/src/types.ts), where `>= 70` is `ok`, `40–69` is `warn`, and `< 40` is `bad` (`invert = true` flips `100 - v` for **Blast radius** and **Risk** where lower scores are healthier):
- **OK / Approved / Additions**: Badge `bg-green-50`; Score Ring arc `#15803d`; Diff additions `text-green-700` (`+N`).
- **Warn / Commented / Waiting / Hotspots**: Badge `bg-amber-50`; Score Ring arc `#b45309`.
- **Bad / Changes Requested / Risk / Deletions**: Badge `bg-red-50`; Score Ring arc `#b91c1c`; Diff deletions `text-red-700` (`-N`); Error block `bg-red-50 text-red-800 border-red-200`.
- **Muted, Info, Accent**: Badges `bg-neutral-50` (sidebar counts, `"none waiting"`), `bg-blue-50` and `bg-purple-50`.

Every status, count and tag is the `Badge` of [`web/src/components/data-table.tsx`](./web/src/components/data-table.tsx): `border border-neutral-700 text-neutral-700` in every tone, only the background changes.

## Typography

- **Primary Sans (`Inter`)**: `Inter, system-ui, -apple-system, "Segoe UI", sans-serif` applied globally to `body`.
- **Monospace (`ui-monospace`)**: `ui-monospace, SFMono-Regular, Menlo, Consolas, monospace` used for file paths, branch refs (`headRefName`, `baseRefName`), and CLI/env hints via `<InlineCode>` (`rounded-[5px] bg-neutral-100 px-1.5 py-px font-mono text-[12.5px]`).
- **Tabular Numerals (`tabular-nums`)**: Mandatory on all KPI stat values (`22px`), score rings (`20px`), sidebar open-PR badges (`12px`), range slider value readouts, and numeric report cells (`CellView`).

| Token | Size | Weight | Tracking / Line Height | Primary Surface Usage |
| :--- | :--- | :--- | :--- | :--- |
| `showcase-display` | `34px` (`xl:40px`) | `600` | `-0.025em` / `1.1` | Login page right-column showcase headline (`max-w-[22ch]`) |
| `login-h1` | `28px` | `600` | `-0.025em` / `1.2` | Login page left-column `"Sign in"` heading |
| `stat-value` | `22px` | `600` | `0` / `1.0` (`tnum`) | Dashboard KPI stat card numeric metric |
| `ring-score` | `18px` (`sm:20px`) | `700` | `0` / `1.0` (`tnum`) | Center number inside the circular score rings |
| `review-title` | `18px` (`1.125rem`) | `600` | `0` / `1.4` | PR title header (`h3`) on `/review` |
| `topbar-title` | `16px` (`1rem`) | `400` | `0` / `1.5` | Top breadcrumb bar inside `SidebarInset` |
| `body-md` | `15px` | `400`–`500` | `0` / `1.5` | Stat card titles, login subtitle, primary CTA |
| `section-caps` | `14px` (`0.875rem`) | `600` | `0.025em` uppercase | Dashboard section headers (`REPOSITORIES`, `RECENT REVIEWS`) & Settings section headers |
| `label-md` | `14px` (`0.875rem`) | `500` | `0` / `1.4` | Form field labels; table cells use the same size |
| `meta-sm` | `13px` | `400` | `0` / `1.4` | Finding details, file names under Changes, showcase item hints |
| `badge-xs` | `12px` (`0.75rem`) | `500` | `0` / `1.2` (`tnum`) | `Badge`, table `<th>` headers, field hints, login footer links |
| `showcase-caps` | `11px` | `600` | `0.14em` uppercase | Login showcase group headings (`COMMUNITY`) |

## Layout

1. **Split Login Layout (`/login`, [`web/src/login-page.tsx`](./web/src/login-page.tsx))**:
   - Asymmetric two-column CSS Grid (`grid min-h-svh grid-cols-1 bg-white lg:grid-cols-[minmax(420px,5fr)_7fr]`).
   - Left column (`px-5 py-6 sm:px-14 sm:py-8`) centers a `max-w-[380px]` sign-in stack between the top brand mark and bottom documentation links.
   - Right column (`hidden lg:block`) fills the remaining `7fr` viewport with the WebGL `DitherCanvas` and bottom-aligned showcase content (`p-12 xl:p-16`) with a 3-column metadata grid (`grid-cols-1 gap-8 xl:grid-cols-3`).
2. **Application Shell ([`web/src/App.tsx`](./web/src/App.tsx))**:
   - Uses `@animate-ui` `SidebarProvider` + collapsible `AppSidebar` (`collapsible="icon"`) + `SidebarInset`.
   - **Top Bar**: Full-width header (`flex items-center justify-between border-b border-border px-4 py-3 text-base sm:px-6`) with `<SidebarTrigger />` + breadcrumb path on the left, and `Open pull request` (review page) and a Documentation icon button on the right.
   - **Workspace Container**: `w-full px-4 py-4 sm:px-6 sm:py-6 lg:px-10 lg:py-7`.
3. **Dashboard & Report Rhythm ([`web/src/components/json-report.tsx`](./web/src/components/json-report.tsx))**:
   - Vertical sections stack with `space-y-8` (`32px`).
   - KPI stat cards and Quick Links use a 3-column responsive grid (`grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3`).
4. **Settings Form Rhythm ([`web/src/settings-page.tsx`](./web/src/settings-page.tsx) & [`web/src/components/json-form.tsx`](./web/src/components/json-form.tsx))**:
   - Full width (`w-full`).
   - Each section wraps its fields in a `divide-y divide-border rounded-[10px] border border-border` container.
   - Individual field rows use a 2-column asymmetric grid: `grid-cols-1 gap-1.5 px-4 py-3 sm:grid-cols-[200px_1fr] sm:gap-4` (`gap-1` and `[160px_1fr]` inside modal dialogs), with controls capped at `max-w-[520px]`.

## Elevation & Depth

Code Otter eschews heavy drop shadows in favor of **structural 1px borders** (`#e6e6e6`) and **two-layer nested surface framing**:
- **Nested KPI Stat Card Depth**: Each dashboard stat card ([`web/src/components/json-report.tsx`](./web/src/components/json-report.tsx)) uses an off-white outer shell (`bg-neutral-50 border-neutral-200/90 shadow-[0_1px_2px_rgba(0,0,0,0.03)]`) with the metric label in the top rail (`px-5 pt-3.5 pb-3`), and an inset white card (`mx-1.5 mb-1.5 rounded-lg border border-neutral-200 bg-white px-4 py-4`) holding the value, hint, and CTA button.
- **Button Micro-Shadows**:
  - Primary dark CTA (`Continue with <provider>`): `shadow-[0_1px_2px_rgba(0,0,0,0.12)]`.
  - Secondary card action button: `shadow-[0_1px_1px_rgba(0,0,0,0.03)]`.
- **Shader & Scrim Layering (`/login`)**: The WebGL `<DitherCanvas />` sits at `z-0`, overlaid by an atmospheric gradient scrim (`bg-gradient-to-t from-[#0a0a0b] via-[#0a0a0b]/70 to-transparent`) so foreground typography (`text-white`, `text-white/70`, `text-white/50`) maintains effortless legibility.

## Shapes

- **Outer Nested Stat Card (`rounded-xl` / `12px`)**: Soft outer frame wrapping the `rounded-lg` (`10px`) inner white panel (`mx-1.5 mb-1.5` offset).
- **Primary Containers (`rounded-[10px]` / `--radius-lg`)**: All data tables (`DataTable`), settings field groups (`JsonForm`), and quick-link cards.
- **Controls & Sub-Cards (`rounded-lg` / `10px` / `--radius-lg`)**: Login primary CTA button, error blocks, sidebar avatars (`size-8 rounded-lg`), and dropdown menus.
- **Inputs (`rounded-md` / `8px` / `--radius-md`)**: Buttons, form `<Input>` and `<select>` elements.
- **Badges (`rounded-[4px]`)**: `Badge`.
- **Inline Code (`rounded-[5px]`)**: `<InlineCode>` spans (`px-1.5 py-px`).
- **Circular Elements (`rounded-full` / `9999px`)**: Conic-gradient `<Ring>` score gauges (`size-[78px] sm:size-[88px]`, white cutout `inset-[6px] sm:inset-[7px]`) and `h-1.5` model download progress bars.

## Components

### 1. Split Login & Ordered-Dither Shader ([`web/src/login-page.tsx`](./web/src/login-page.tsx), [`web/src/components/dither-canvas.tsx`](./web/src/components/dither-canvas.tsx))
- **OAuth Buttons**: One per configured sign-in provider, `h-12 w-full rounded-lg bg-neutral-900 px-4 text-[15px] font-medium text-white hover:bg-neutral-800 disabled:opacity-50` with the provider's mark (`ProviderMark`).
- **`DitherCanvas`**: WebGL fragment shader rendering animated 5-octave `fbm` noise + radial glow quantized through an 8×8 Bayer threshold matrix (`bayer8`) at `3px` cells. Respects `prefers-reduced-motion: reduce` by locking `u_time = 40`.
- **Showcase Content**: Hydrated from [`core/showcase.json`](./core/showcase.json) (`/api/login`), rendering the headline, subhead, and link groups (`Community`).

### 2. App Sidebar & Organization Switcher ([`web/src/app-sidebar.tsx`](./web/src/app-sidebar.tsx))
- **`OrgSwitcher` (Header)**: Team-switcher dropdown displaying the active organization's avatar (GitHub's `https://github.com/<org>.png?size=64`, initials on other git servers), name, and onboarded repository count (`Organization · N repositories`), plus an `"Add repository"` item for accounts that can manage repositories.
- **`NavGroup` (each repository, Workspace, System)**: Collapsible `@animate-ui` menu items with an optional right-aligned open-PR counter (a muted `Badge`) and animated 90° `ChevronRight`.
- **Active Submenu Indicator (`SUB_ACTIVE`)**: Active sub-links (`Reviews`, `Open pull requests`, `Repository settings`, individual Settings pages) never fill with a background box that competes with the group header. Instead, `data-[active=true]` sets `text-brand font-medium` and reveals a `2px` (`w-0.5`) vertical `bg-brand` indicator bar directly over the left submenu guide line (`before:absolute before:-left-2.5 before:top-1 before:bottom-1 before:w-0.5 before:rounded-full before:bg-brand`).
- **`NavUser` (Footer)**: Displays `"Not signed in / Sign in"` when anonymous, or the user's avatar, name, `role · email`, and `Log out` action when signed in.

### 3. Home Dashboard & `JsonReport` ([`web/src/home-page.tsx`](./web/src/home-page.tsx), [`web/src/components/json-report.tsx`](./web/src/components/json-report.tsx))
- **Stat Cards (`kind: "stats"`)**: Three cards (*Waiting for review*, *Reviewed*, *Average quality*) in a 3-column grid. Each card uses the two-layer nested shell (`bg-neutral-50` outer + `bg-white` inner) and always reserves `min-h-5` for the subtitle and `mt-4` for the action button (`invisible` when omitted) so all cards have identical geometry.
- **Report Tables (`kind: "table"`)**: Used for *Review next*, *Reviewer workload*, *Repositories* and *Recent reviews*. `DataTable`: `rounded-[10px] border border-border` with a `bg-neutral-50` header row and `CellView` cells supporting numbers (`tabular-nums`), badges (`tone`), internal SPA links (`path`), and external links (`href`).
- **Quick Links (`kind: "links"`)**: 3-column grid of `rounded-[10px] border border-border px-4 py-3 hover:bg-neutral-50` cards linking to *Manage repositories*, *Git providers*, *Auth providers* (admins and owners), and *Documentation*.

### 4. PR Review Report (`ReviewPage`, [`web/src/review-page.tsx`](./web/src/review-page.tsx))
- **Order**: Title and badges, description, Changes, Summary, findings, then a `lg:grid-cols-[3fr_7fr]` grid with scores and merge gates on the left and the review agent's transcript on the right, the blast-radius diagram, and the Tools card. Cards have a `bg-[#efefef] px-4 py-2.5 text-sm` header.
- **Score Gauges (`<Ring>`)**: Six circular gauges (**Quality**, **Blast radius** [inverted], **Risk** [inverted], **Tests**, **Readability**, **PR hygiene**) rendered with `conic-gradient(<color> <value>%, #e9e9e9 0)` and a `rounded-full bg-white` mask.
- **Merge Gates**: `DataTable` rows for `Tests touched` and the gates the decision model answered (`S1_GATES`), with a `Passed`, `Warning` or `Failed` badge and `(N% yes)`.
- **Findings**: List rows with a severity `Badge` (`HIGH`, `MEDIUM`, `LOW`, `NIT`), file and line, title, explanation, and the row's buttons.

### 5. Schema-Driven Settings (`JsonForm`, [`web/src/components/json-form.tsx`](./web/src/components/json-form.tsx))
- **Table Control (`type: "table"`)**: `DataTable` rows with badges, live `bg-brand` download progress bars (`section.poll`), row buttons (`Download N MB`, `Use`, `Delete`), an optional `Switch`, and a gear that opens `ItemSettingsDialog` in an `@animate-ui` `Dialog`. `type: "list"` is the same table with an `X` per row.
- **Dirty-State Action Gating**: Section buttons are disabled while an action runs, while nothing has changed, and when the server sends `disabled`.

### 6. Layout-Mirroring Skeletons ([`web/src/components/skeletons.tsx`](./web/src/components/skeletons.tsx))
- `ReportSkeleton` (home), `AnalyticsSkeleton`, `FormSkeleton` (field counts per settings page), `TableSkeleton`, and `ReviewSkeleton` (title, description, Changes, and the scores and transcript cards).

## Do's and Don'ts

### Do's
- **Do** route every new dashboard section through [`JsonReport`](./web/src/components/json-report.tsx) and every new settings/admin page through [`SETTINGS_PAGES`](./core/settings-pages.ts) + [`JsonForm`](./web/src/components/json-form.tsx).
- **Do** preserve card geometry across every grid: always render the subtitle (`min-h-5`) and button row (`invisible` when unused) in stat cards.
- **Do** use `@animate-ui` primitives (`pnpx shadcn@latest add @animate-ui/<item> -y` inside `web/`) for any collapsible, dialog, dropdown, tooltip, or sidebar widget.
- **Do** scope every data request and page view to the active organization (`?org=`) selected in `OrgSwitcher`.
- **Do** apply `tabular-nums` to all scores, counts, badges, and range readouts, and invert `tone(v, true)` for metrics where higher numbers mean higher risk (**Blast radius** and **Risk**).
- **Do** provide a matching skeleton in [`web/src/components/skeletons.tsx`](./web/src/components/skeletons.tsx) for every loading state.

### Don'ts
- **Don't** create custom JSX pages or bespoke controls for individual settings when a schema entry in `SETTINGS_PAGES` and a plain `<select>`, `<input type="range">`, or `list` field will do the job.
- **Don't** write marketing or explanatory copy for concepts software engineers already know—stick to a concise label and control.
- **Don't** render `"Loading..."` text or generic spinners that cause layout jumps when data arrives.
- **Don't** use heavy background fills on active sidebar submenu items (`SidebarMenuSubButton`); always use `SUB_ACTIVE` (`text-brand` + `2px` `bg-brand` left indicator bar).
- **Don't** render raw, unvalidated model output; all scores, verdicts, findings, and walkthroughs must pass through `judge()` normalization first.
