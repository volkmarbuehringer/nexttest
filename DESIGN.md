# Todos Design System

Version 1.1.0 · Generated 2026-12-31 · Source of truth: `app/globals.css` + Tailwind utility recipes in `app/` and `components/`.

> v1.1 applies the v1.0 audit fixes: semantic control borders, danger foreground, overlay/elevation/z tokens, micro-typography normalization, warning contrast, and 24px list checkbox targets. Remaining follow-ups are low-severity and listed in §11.

Todos is a focused task, list, and admin application. Its design system is intentionally quiet: a cool-neutral canvas, white/charcoal raised surfaces, one indigo accent, and system-legible Geist typography. The goal is fast scanning and low-friction keyboard/mouse work across todos, lists, and admin tables — not visual spectacle.

Companion files:

- `design-tokens.json` — machine-readable tokens, component recipes, contrast measurements, and known gaps.
- `design-preview.html` — self-contained interactive preview (open directly in a browser; no build step or dependencies).

---

## 1. Design principles

1. **Surface hierarchy before decoration.** Canvas (`background`) → raised card (`surface`) → recessed fill (`surface-muted`) does the grouping. Borders are 1px hairlines; shadows are subtle (`shadow-sm` on cards).
2. **One accent, used sparingly.** `accent` is reserved for primary actions, links, focus borders, the brand dot, and page eyebrows. Status colors carry meaning, never ornament.
3. **Density with a clear ladder.** Primary/touch controls are 44px minimum (`min-h-11`), toolbar/dialog controls 40px (`min-h-10`), and dense desktop-only editor controls 32–36px (`min-h-8`/`min-h-9`). Touch/narrow layouts upgrade icon and menu targets to 44px.
4. **Theme by construction.** All colors are semantic CSS variables built on `light-dark()`. Components never hardcode light/dark hex values. `data-theme` pins an explicit choice; without it the OS decides.
5. **Keyboard-first feedback.** A single global `:focus-visible` ring, native `<dialog>` for modals, real menus with roving focus, and polite/alert status regions. Hover is never the only way to reach an action.
6. **Motion explains state, then stops.** Transitions are 120–160ms for fades/rows, `transition-colors` elsewhere. Skeletons, WAAPI rows, View Transitions, and CSS animations all honor `prefers-reduced-motion`.

---

## 2. Token architecture

```
:root { color-scheme: light dark; --token: light-dark(lightValue, darkValue); }
:root[data-theme="light"] { color-scheme: light; }
:root[data-theme="dark"]  { color-scheme: dark; }
@theme inline { --color-*: var(--token); }   /* Tailwind 4 utilities */
@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));
```

- Tokens live in `app/globals.css:5-31`; Tailwind mappings in `app/globals.css:33-51`.
- `app/layout.tsx:31-32` runs a synchronous inline script before body content so a stored theme applies before first paint.
- `components/theme-toggle.tsx:10-35` flips `document.documentElement.dataset.theme` and writes `localStorage["todo-theme"]`; icons switch with CSS `dark:` only.
- Components use Tailwind semantic utilities (`bg-surface`, `text-muted`, `border-border`, `border-control`, `bg-danger-surface`, `text-danger-foreground`, `backdrop:bg-overlay`, …), never raw palette or hex values. No hex/rgb literals exist outside `app/globals.css`.
- Custom shadows and local z-index values are CSS variables in `:root` (`--shadow-*`, `--z-row-*`, `--z-tooltip`); Tailwind's `shadow-*` / `z-*` utilities cover component layers.

When adding a color, add the CSS variable, the `@theme inline` mapping, the light/dark values, and the contrast check in the same change.

---

## 3. Color

### Semantic colors

| Token | CSS variable | Light | Dark | Role |
| --- | --- | --- | --- | --- |
| background | `--background` | `#f5f6f8` | `#09090b` | Page canvas |
| foreground | `--foreground` | `#18181b` | `#fafafa` | Primary text; tooltip surface |
| surface | `--surface` | `#ffffff` | `#141417` | Raised panels, cards, dialogs, header |
| surface-muted | `--surface-muted` | `#eceef2` | `#232327` | Table headers, tab rails, badges, skeletons, hover fills |
| muted | `--muted` | `#52525b` | `#a1a1aa` | Secondary text, metadata, hints, icons, placeholders |
| border | `--border` | `#e2e4e9` | `#2c2c33` | Decorative hairlines, dividers, card edges |
| control-border | `--control-border` | `#80818f` | `#70707f` | Interactive control boundaries (inputs, selects, checkboxes, outline buttons) |
| overlay | `--overlay` | `rgb(0 0 0 / 0.4)` | `rgb(0 0 0 / 0.4)` | Native dialog backdrop scrim |
| accent | `--accent` | `#4f46e5` | `#818cf8` | Primary action, links, focus borders, eyebrow |
| accent-hover | `--accent-hover` | `#4338ca` | `#a5b4fc` | Hover for accent fills/links |
| accent-foreground | `--accent-foreground` | `#ffffff` | `#0b0b12` | Text/icons on accent fills |
| success | `--success` | `#15803d` | `#4ade80` | Completed/active status, done checkboxes |
| warning | `--warning` | `#92400e` | `#fbbf24` | Offline banner, medium priority |
| warning-surface | `--warning-surface` | `#fef3c7` | `#3a2710` | Warning banner/badge background |
| danger | `--danger` | `#b91c1c` | `#fca5a5` | Errors, destructive actions, high priority, overdue |
| danger-surface | `--danger-surface` | `#fee2e2` | `#3b1518` | Error banners, danger hover, high-priority badges |
| danger-foreground | `--danger-foreground` | `#ffffff` | `#0b0b12` | Text on filled danger buttons |
| ring | `--ring` | `#6366f1` | `#a5b4fc` | Focus outline, grab state |

### Measured contrast (WCAG 2.x)

| Pair | Light | Dark | Result |
| --- | --- | --- | --- |
| `foreground` on `background` | 16.38 | 19.06 | AAA |
| `foreground` on `surface` | 17.72 | 17.61 | AAA |
| `muted` on `background` | 7.15 | 7.76 | AAA |
| `muted` on `surface` | 7.73 | 7.17 | AAA |
| `muted` on `surface-muted` | 6.65 | 6.11 | AA+ |
| `accent` on `background` | 5.81 | 6.67 | AA |
| `accent` on `surface` | 6.29 | 6.16 | AA |
| `accent-foreground` on `accent` | 6.29 | 6.57 | AA |
| `danger` on `danger-surface` | 5.30 | 8.47 | AA |
| `danger-foreground` on `danger` | 6.47 | 10.33 | AA |
| `warning` on `warning-surface` | 6.37 | 8.51 | AA |
| `success` on `surface` | 5.02 | 10.55 | AA |
| `ring` on `background` | 4.13 | 9.98 | ≥3:1 non-text |
| `control-border` on `surface` | 3.85 | 3.78 | ≥3:1 non-text |
| `control-border` on `background` | 3.56 | 4.09 | ≥3:1 non-text |
| `border` on `surface` | 1.27 | 1.33 | Decorative only |

**Rule:** use `border-border` for card/divider lines and `border-control` for interactive control boundaries. Focus states keep `focus:border-accent` plus the global `:focus-visible` ring.

### Usage rules

- **Primary action / focus / link:** `accent`, hover `accent-hover`, text on fill `accent-foreground`.
- **Errors:** `bg-danger-surface text-danger` for banners/badges; `bg-danger text-danger-foreground` for destructive filled buttons.
- **Completed/success:** `text-success` and `accent-color: var(--success)` on done checkboxes; never a green filled banner without a paired surface.
- **Neutrals:** default text `foreground`; supporting text `muted`; quiet fills `surface-muted`; recessed inputs sit on `background`.
- **Overlays:** native dialogs use the top layer with `backdrop:bg-overlay`; never hardcode `bg-black/40` in components.
- **No raw colors in components.** Opacity variants (`bg-surface/60`, `surface-muted/70`) are allowed for transient hover/editing rows.

---

## 4. Typography

Fonts are loaded by `next/font/google` in `app/layout.tsx:8-16`:

- **Sans:** Geist → `ui-sans-serif, system-ui, sans-serif` (`--font-geist-sans`)
- **Mono:** Geist Mono → `ui-monospace, SFMono-Regular, Menlo, monospace` (`--font-geist-mono`)

| Role | Recipe | Size / line-height | Weight | Tracking |
| --- | --- | --- | --- | --- |
| Display (page h1) | `text-3xl font-semibold tracking-tight sm:text-4xl` | 30/36 → 36/40 | 600 | -0.025em |
| Title (editable list title) | `text-2xl font-semibold tracking-tight sm:text-3xl` | 24/32 → 30/36 | 600 | -0.025em |
| Heading (card/brand) | `text-lg font-semibold tracking-tight` | 18/28 | 600 | -0.025em |
| Subheading (dialog) | `text-base font-semibold` | 16/24 | 600 | 0 |
| Body lead | `text-sm text-muted sm:text-base` | 14/20 → 16/24 | 400 | 0 |
| Body / input media | `text-base sm:text-sm` | 16/24 → 14/20 | 400 | 0 |
| Body compact / UI | `text-sm` | 14/20 | 400/500/600 | 0 |
| Meta / hint | `text-xs text-muted` | 12/16 | 400 | 0 |
| Eyebrow | `eyebrow text-accent` (`.eyebrow` shared class) | 12/16 | 600 | 0.2em |
| Mono / IDs / kbd | `font-mono text-xs` | 12/16 | 400/600 | 0 |

Principles:

- Page headers always follow **eyebrow → h1 → one-sentence muted lead** (`app/page.tsx:9-13`, `app/clients/page.tsx:15-19`, `app/login/page.tsx:37-42`).
- Headings use `text-balance`? Not currently; keep normal wrapping to avoid layout shifts.
- Numeric stats use `tabular-nums` (`components/admin-panel.tsx:11`, `components/todo-board.tsx:34`).
- Inputs use 16px on mobile (`text-base sm:text-sm`) to prevent iOS zoom, then 14px on larger screens.
- `.eyebrow` lives in `@layer components` (`app/globals.css:82-89`) and sets 12px/16px, 600, uppercase, 0.2em tracking. Color comes from the utility (`text-accent` for page kickers, `text-muted` for lists section headings).
- **No arbitrary type sizes remain:** all former `text-[0.95rem]`/`text-[0.68rem]`/`text-[0.65rem]`/`text-[10px]` and 0.14/0.18em tracking exceptions were replaced with `text-base`, `text-xs`, and `.eyebrow`.

---

## 5. Spacing, layout, and responsive behavior

- **Base unit:** 4px (Tailwind spacing scale). Common rhythm: 6/8px inside labels/groups, 12/16px between fields/controls, 24px between page sections.
- **Page gutters:** `px-4 sm:px-6` (16 → 24px).
- **Vertical rhythm:** `py-8 sm:py-10` (lists), `py-10 sm:py-14` (clients/service), `py-10 sm:py-16` (todos/admin), `py-12 sm:py-20` (login). These are intentional per-page focus levels.
- **Content widths:** directories/nav `max-w-6xl` (1152px); todo/admin `max-w-2xl` (672px); login `max-w-md` (448px); empty-state copy `max-w-sm` (384px). The lists editor card caps at 1000px and its sidebar at `clamp(220px, 24vw, 300px)` (`app/globals.css:231-234`, `499-511`).
- **Cards/panels:** `p-4 sm:p-5` for directory panels and cards; `p-5 sm:p-6` for login/todo board cards; compact list rows `p-3 sm:p-4`.
- **Control height ladder:**
  - `min-h-11` (44px): primary forms, login, add-todo, client form, prominent actions.
  - `min-h-10` (40px): toolbar buttons, nav links, dialog actions, menu rows, compact editor controls.
  - `min-h-9`/`min-h-8` (36/32px): dense lists editor and nested-row actions only.
  - Touch/narrow overrides upgrade row menus/checkboxes to 44px in `app/globals.css:613-629`, `747-772`, `797-812`, `899-904`.

### Breakpoints

| Name | Value | Contract |
| --- | --- | --- |
| `xs` | 480px | Lists status tabs scroll horizontally (`globals.css:631-638`) |
| `sm` | 640px | Page gutters/type step up; lists add-item button full width below this |
| `md` | 768px | Clients table becomes labelled cards below 768px; lists phone drawer max 768px |
| `lg` | 1024px | Clients panel becomes sticky side column (`components/clients-directory.tsx:129`) |
| `xl`/`2xl` | 1280/1536px | Tailwind defaults, available but not actively used |

Custom lists contracts (`app/globals.css:216-222`; that comment names the source contract file `lists-compact-layout.test.e2e.ts`, which is not present in this repo — treat `tests/e2e/lists.spec.ts` + the CSS comment as the current guardrails):

- **≤768px:** sidebar collapses into the `Listen` toggle drawer; one overlaid menu.
- **≤900px or `hover: none`:** list rows use inline touch menus; desktop action clusters hidden; grip hidden on touch.
- **≥901px and `hover: hover`:** hover/focus reveals row action clusters and sidebar icon overlay; gutter reserved on rows.

Keep these numbers synchronized with tests whenever touching lists CSS.

---

## 6. Shape, elevation, and motion

### Radius

| Token | Value | Use |
| --- | --- | --- |
| `rounded-md` | 6px | kbd, compact chips, menu items |
| `rounded-lg` | 8px | buttons, nav links, compact inputs, menus, table-card pieces |
| `rounded-xl` | 12px | inputs, nested cards, alerts, buttons, table wrapper, tab rail |
| `rounded-2xl` | 16px | page cards, forms, dialogs, sidebar/search panel |
| `rounded-full` | 9999px | badges, status pills, progress rings, skeleton blobs |

### Elevation

- **Cards/panels:** `border border-border bg-surface shadow-sm`.
- **Menus/autocomplete:** `shadow-md`; top-level more menu `shadow-lg`; dialog `shadow-xl`.
- **Custom CSS shadows** are CSS variables in `app/globals.css:26-30` (`--shadow-tooltip`, `--shadow-menu`, `--shadow-menu-desktop`, `--shadow-card`, `--shadow-nested-menu`) and consumed by `.lists-*` rules. They are subtle black-alpha shadows; in dark mode they are intentionally low-visibility and borders carry the separation.
- **Overlay:** dialogs use the native top layer with `backdrop:bg-overlay` (`--overlay: rgb(0 0 0 / 0.4)`, `app/globals.css:15`).
- **Z-index:** local row highlight/overlay use `--z-row-highlight` / `--z-row-overlay`; portal tooltips use `--z-tooltip: 1200`; Tailwind `z-10/z-20/z-30` cover component dropdowns/menus; native dialogs sit in the top layer.

### Motion

| Interaction | Duration / easing |
| --- | --- |
| Color/background transitions | `transition-colors` (150ms standard) |
| Tooltip fade/translate | 120ms ease; 250ms open delay, 400ms warm-group timeout |
| Row entrance / exit | 140ms ease-out / 160ms ease-in (`lib/lists-motion.ts:7-8`) |
| Skeleton pulse | `motion-safe:animate-pulse` |
| Undo countdown | 5s linear (`app/globals.css:69-87`) |
| Reorder View Transition | same-document only; skipped under reduced motion (`lib/lists-view-transition.ts`) |

Reduced motion: CSS blocks disable tooltip transition and undo animation; JS helpers check `matchMedia("(prefers-reduced-motion: reduce)")` at call time; skeletons use `motion-safe:`. No infinite decorative animation exists.

---

## 7. Component & interaction recipes

### Buttons

| Variant | Recipe | Notes |
| --- | --- | --- |
| Primary (form/page) | `min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-foreground hover:bg-accent-hover disabled:opacity-60` | Login, add todo, client form |
| Primary (compact) | `min-h-10 rounded-lg bg-accent px-4 text-sm font-semibold …` | Toolbar, list editor, dialogs |
| Small primary | `min-h-9 rounded-lg bg-accent px-2.5 text-xs font-semibold …` | Dense lists editor only |
| Secondary | `min-h-11 rounded-xl border border-control bg-background px-4 text-sm font-medium hover:bg-surface-muted` | Cancel/reset/secondary actions |
| Compact secondary | `min-h-10 rounded-lg border border-control bg-background px-3 text-sm font-medium …` | Nav logout, dialog cancel |
| Ghost icon | `size-11 rounded-xl text-muted hover:bg-surface-muted hover:text-foreground` | Todo edit/delete, icon controls |
| Ghost danger | `size-11 rounded-xl text-muted hover:bg-danger-surface hover:text-danger` | Destructive icon actions |
| Danger filled | `min-h-10 rounded-lg bg-danger px-3 text-sm font-semibold text-danger-foreground hover:opacity-90` | Confirm dialogs, overwrite actions |
| Link-style | `min-h-9 rounded-lg px-2 text-sm font-semibold text-accent underline underline-offset-2 hover:text-accent-hover` | Undo/restore actions |

All icon-only buttons must have an accessible name (`aria-label` or `sr-only`), and disabled states use `disabled:opacity-50/60` + `disabled:cursor-not-allowed`.

### Inputs & fields

- Standard field stack: `flex flex-col gap-1.5` → `<label class="text-sm font-medium">` → input → error (`text-xs font-medium text-danger`) or hint (`text-xs text-muted`).
- Standard input: `min-h-11 w-full rounded-xl border border-control bg-background px-3.5 text-base transition-colors placeholder:text-muted focus:border-accent sm:text-sm`.
- Search/filter input: `min-h-10 rounded-xl border border-control bg-background px-3 text-sm`.
- Compact list editor input: `min-h-9 rounded-lg border border-control bg-background px-3 text-sm` or `text-xs` for metadata fields.
- Checkboxes: native controls use `accent-color`; all standalone checkboxes have a ≥24px hit area (`lists-select-checkbox-label`, select-all label wrapper, labels on hide-done/complete controls).
- `aria-invalid` + `aria-describedby` connect errors to fields (`components/login-form.tsx:29-30`, `components/client-form-panel.tsx:134-138`).
- Checkboxes use `accent-color: var(--accent)` globally (`app/globals.css:63-65`); done checkboxes override with `var(--success)` (`app/globals.css:741-745`).
- Runtime errors use `role="alert"`; form-level errors are inline, not toasts.

### Cards, tabs, badges, alerts

- **Panel:** `rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5`.
- **Form card:** `p-5 sm:p-6` with `gap-4` stack; header has optional mono `#id` chip + `text-lg` title.
- **Nested item:** `rounded-xl border border-border bg-background p-3 sm:p-4`; completed items use `text-muted line-through`.
- **Tab rail:** `rounded-xl bg-surface-muted p-1` wrapping items; active `bg-surface text-foreground shadow-sm`, inactive `text-muted hover:bg-surface/60`. Used by filter tabs and status tabs.
- **Badges:** pill `rounded-full border border-border px-2 py-0.5 text-xs font-medium`; priority high = danger pair, medium = warning pair, neutral = `bg-surface-muted text-muted`; tags are clickable pills with `hover:bg-surface`; client status uses `bg-surface-muted text-success`/`text-muted`.
- **Alerts/banners:** danger `rounded-xl border border-border bg-danger-surface px-4 py-3 text-sm font-medium text-danger`; offline warning `bg-warning-surface text-warning`; inline field errors are unboxed text. Banners with actions use the compact secondary/small button recipes.

### Lists workspace (dense tool surface)

- Shell: one column below 769px, two columns at ≥769px; sidebar sticky at desktop; editor card rounded 16px with muted header strip.
- Phone drawer: toggle min-height 44px, sidebar hidden until open, closes on navigation and resets at breakpoint.
- Rows: readable title (2-line clamp), metadata badges, kebab button; hover/focus reveals desktop action cluster; touch/narrow uses inline action menu; keyboard roving focus/typeahead/grab-move supported.
- Lists UI copy is currently German while the rest of the app is English. That is a content consistency issue, not a token issue, but keep new list strings aligned with the existing locale until localization is decided.

### Tables (clients)

- Wrapper `overflow-x-auto rounded-xl border border-border`; table `w-full min-w-[760px] text-left text-sm`; header `bg-surface-muted`; `th` `px-3 py-2.5 text-xs font-semibold uppercase tracking-wide text-muted`; body `divide-y divide-border`; cells `px-3 py-2.5`.
- Below 768px, CSS (`app/globals.css:126-214`) converts rows to stacked cards with `td::before { content: attr(data-label) }` labels. Actions stay visible inline on mobile; desktop uses kebab/hover cluster with focus trap handling and Escape dismissal (`components/client-row-actions.tsx:55-96`).

### Dialogs, menus, tooltips

- Native `<dialog>` with `showModal()`, backdrop click cancel, `onCancel` prevention, `aria-labelledby`/`aria-describedby`, focus restoration (`components/lists/lists-help-dialog.tsx:19-41`, `lists-confirm-dialog.tsx`).
- Standard dialog: `w-[min(28–34rem,calc(100vw-2rem))] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-overlay`; body `flex flex-col gap-3 p-4`. Help/target-picker close buttons are `size-11`; confirm-dialog actions are `min-h-10`.
- Menus: `rounded-lg border border-border bg-surface p-1 shadow-md/lg`; items `min-h-10 rounded-md px-2 text-sm hover:bg-surface-muted`; destructive `text-danger hover:bg-danger-surface`; keyboard arrow/Home/End/typeahead and Escape focus restore.
- Tooltip: portaled `.lists-tooltip`, inverted `bg-foreground text-surface`, 12px medium, max 18rem, 120ms, instant swap inside warm groups.

### States

- **Loading:** skeletons use `bg-surface-muted motion-safe:animate-pulse`, `aria-hidden` on visuals, `aria-busy="true"` and a screen-reader status on the container (`app/login/page.tsx:20-31`, `components/todo-skeleton.tsx`, `components/clients-skeleton.tsx`, `components/lists/lists-skeleton.tsx`).
- **Empty:** dashed container `rounded-xl border border-dashed border-border px-6 py-10 text-center` with medium label + muted max-w-sm copy.
- **Errors/conflicts:** inline alert banner with retry/dismiss/overwrite buttons; no silent failure UI.
- **Undo:** client and lists undo notices keep destructive actions reversible for 5s; native form fallback remains progressive-enhancement compatible.

---

## 8. Accessibility foundation

- Global focus ring 2px `--ring` with 2px offset (`app/globals.css:54-57`); dense rows use inset `-2px` variant.
- Semantic landmarks (`header`, `nav[aria-label]`, `main`, `section[aria-label]`), skip-free single h1 per page, table `caption`/`th scope`.
- Native controls: `<dialog>`, `<table>`, `<kbd>`, real buttons/links/forms; the custom more-menu uses ARIA `role="menu"`/`menuitem` and keyboard focus management.
- Keyboard parity: roving tabindex/typeahead in lists sidebar and rows, Ctrl/Cmd+Z undo outside fields, `?` help dialog, Escape closes menus/dialogs and restores focus.
- Status announcements: `role="alert"` for errors, `role="status"`/`aria-live="polite"` for offline/save/undo, `aria-busy` on pending actions.
- Reduced motion honored in CSS and JS (see §6).
- Contrast: all text/status pairs pass AA (light warning is now 6.37:1); `control-border` provides ≥3:1 non-text contrast for interactive control boundaries; decorative `border` stays a hairline.
- Hit areas: standalone list checkboxes are wrapped in 24px labels; done checkboxes are 24px (30px touch); select-all and hide-done labels have ≥24px height; theme toggle and dialog close buttons are 44px.

---

## 9. Visual audit scorecard

Scored against the shipped UI code (the app is a brownfield Next.js app; no separate design artifact existed before this pass).

| # | Dimension | Score | Evidence | Main improvement |
| --- | --- | --- | --- | --- |
| 1 | Color consistency | 10/10 | All component colors use semantic tokens; zero raw hex outside `globals.css`; dark/light mirrored via `light-dark()`; overlay, control border, and danger foreground are semantic tokens. | None blocking. |
| 2 | Typography hierarchy | 9/10 | Clear page h1 (`text-3xl sm:text-4xl`), card headings (`text-lg`), body (`text-sm`/`text-base`), meta (`text-xs`); all micro-size and tracking one-offs replaced by `text-xs`/`text-base` and shared `.eyebrow`. | Optional: componentize the eyebrow helper if it gains more variants. |
| 3 | Spacing rhythm | 9/10 | Tailwind 4px grid; consistent `px-4 sm:px-6`, `gap-6` sections, `p-4 sm:p-5` cards; deliberate page-width tiers (6xl/2xl/md). | Document compact editor ladder; no arbitrary spacing found outside intentional 1–2px custom CSS nudges. |
| 4 | Component consistency | 8/10 | Canonical button/input/card/badge/table/dialog recipes are consistent; `rounded-lg/xl/2xl` scale well understood. | Extract shared recipes for duplicated inputs/buttons when variants grow; reconcile card padding (`p-4 sm:p-5` vs `p-5 sm:p-6`). |
| 5 | Responsive behavior | 9/10 | Clients table→cards <768px; lists drawer ≤768px and touch menus ≤900px/hover:none; nav scrolls; breakpoints locked by e2e tests. | Keep contracts documented; consider testing 320px width for nav overflow. |
| 6 | Dark mode | 9/10 | Complete token parity, no-flash init script, OS default + persisted toggle, all surfaces/text pair tested; dark control borders are 3.78:1+. | Dark shadows remain intentionally low-visibility; borders carry separation. |
| 7 | Animation | 9/10 | Purposeful 120–160ms transitions, motion-safe skeletons, reduced-motion checks in CSS/JS, warm tooltip groups, same-document view transitions. | Tokenize durations/easings if motion grows; centralize 150ms default. |
| 8 | Accessibility | 9/10 | Strong focus ring, labels/roles/live regions, native dialogs, keyboard parity; controls use ≥3:1 control borders; warning is 6.37:1; standalone checkboxes have 24px hit areas; theme toggle/help close are 44px. | Some toolbar/nav/dialog controls remain 40px (pass AA 24px, below 44px best practice); see §11. |
| 9 | Information density | 9/10 | Spacious page headers, max-width focus tiers, card grouping, compact tool density only inside lists editor. | Slightly dense lists toolbar on mid-widths; touch menu folds actions well. |
| 10 | Polish | 9/10 | Hover/focus/active/disabled states, skeletons, empty states, inline errors, undo notices, tooltips, keyboard help, no layout jump; elevation/overlay/z-index tokenized. | Optional shared button/input primitives; locale consistency in lists. |

**Overall: 90/100 (9.0 average).** v1.1 closed the contrast, token hygiene, typography, and checkbox-target gaps in §11. Remaining items are low-severity polish.

---

## 10. AI slop check

**Verdict: PASS — no AI-slop patterns detected.**

- No gratuitous gradients: only functional `conic-gradient` for the lists completion ring (`components/lists/lists-sidebar.tsx:370`).
- No purple-to-blue decorative gradients, glassmorphism (`backdrop-blur` absent), glowing cards, floating blobs, or oversized rounded-everything.
- No centered marketing hero over stock gradients; layouts are functional app surfaces (toolbar, cards, tables, lists).
- No scroll-triggered animation; motion is limited to state feedback (tooltips, row enter/exit, view transitions, skeleton pulses).
- Indigo accent is restrained to primary action/focus/eyebrow/brand dot; the neutral zinc palette keeps it from reading as a default purple theme.
- Icons are consistent 24×24 inline stroke SVGs with `strokeWidth=2`, `aria-hidden`, `focusable="false"` (`components/icons.tsx`).

Watch-outs for future work: don't add gradient buttons, rounded-3xl cards, blur backdrops, animated counters, or more than one accent hue.

---

## 11. Applied fixes (v1.1) & remaining follow-ups

### Applied in v1.1

1. **Control border contrast (WCAG 1.4.11).** Added `--control-border: light-dark(#80818f, #70707f)` and `border-control` mapping (`app/globals.css:14,51`). Applied across form inputs, selects, textareas, checkboxes, outline buttons, pagination, list toolbar actions, and custom lists controls. Measured 3.85:1 light / 3.78:1 dark on `surface`, and 3.56:1 / 4.09:1 on `background`. Decorative cards/dividers remain on `border-border`.
2. **Semantic danger foreground.** Added `--danger-foreground: light-dark(#ffffff, #0b0b12)` (`app/globals.css:24,61`) and replaced `text-background` on filled danger buttons (`components/lists/lists-confirm-dialog.tsx:66`, `components/lists/lists-editor.tsx:766`). Contrast: 6.47:1 light / 10.33:1 dark.
3. **Overlay token.** Added `--overlay: rgb(0 0 0 / 0.4)` (`app/globals.css:15,52`) and replaced `backdrop:bg-black/40` with `backdrop:bg-overlay` in confirm/help/target-picker dialogs.
4. **Elevation & z-index tokens.** Custom shadows and local z-index values moved to `--shadow-*` and `--z-*` variables (`app/globals.css:26-33`) and consumed by `.lists-*` custom CSS.
5. **Micro-typography normalized.** Replaced `text-[0.68rem]`, `text-[0.65rem]`, `text-[10px]`, and `text-[0.95rem]` with `text-xs`/`text-base`. Added shared `.eyebrow` (`app/globals.css:82-89`) and applied it to page kickers (`text-accent`) and lists section headings (`text-muted`), unifying tracking on 0.2em.
6. **Light warning contrast.** `--warning` light changed `#b45309` → `#92400e` (`app/globals.css:20`), raising contrast on `warning-surface` from 4.51:1 to 6.37:1.
7. **Checkbox hit areas (WCAG 2.5.8).** Wrapped the desktop lists selection checkbox in a 24px `.lists-select-checkbox-label` (`app/globals.css:760-774`, `components/lists/lists-item-row.tsx:363-378`); set done and nested-done checkboxes to 24px; wrapped select-all in a 24px label; added min-height to the hide-done label.
8. **44px target upgrades.** Theme toggle and navbar fallback skeleton now `size-11`; help/target-picker dialog close buttons now `size-11`.

### Remaining low-severity follow-ups

- **40px controls:** some toolbar/nav/dialog controls remain `min-h-10`/`size-10` (40px) and compact lists controls 32–36px. They pass WCAG 2.2 AA (24px) and are documented in `design-tokens.json`; upgrade on coarse pointers if density allows.
- **Shared button/input recipes (optional):** duplicated utility strings remain across forms/buttons; extract constants or tiny UI primitives if a fourth variant appears. Do not add CSS-in-JS.
- **Locale consistency:** lists UI is German while todo/clients/login are English; decide on localization before scaling copy.

---

## 12. Maintaining & previewing

- **Source of truth:** `app/globals.css` tokens + Tailwind recipes in components. Update `design-tokens.json` and `DESIGN.md` whenever a token or canonical recipe changes.
- **Preview:** open `design-preview.html` in any browser. It embeds the tokens (no network), follows OS theme by default, and includes a light/dark toggle plus interactive component states (copy token, tabs, dialog, motion replay). Use it for design review, not as production code.
- **Contrast checks:** whenever changing color tokens, re-run WCAG contrast on text/background and UI boundary pairs; keep ratios in `design-tokens.json`.
- **Verification gate for app changes:** `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run build` (and `npm run test:e2e` for lists breakpoint/layout changes).
- **Do not:** add raw hex values to components, use `--border` as the sole input boundary (use `border-control`), introduce a second accent hue, hardcode dialog backdrop colors (`backdrop:bg-overlay`), add arbitrary micro type sizes (use `text-xs`/`.eyebrow`), or bypass reduced-motion handling for new animation.
