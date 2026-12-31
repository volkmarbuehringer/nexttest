# Todos

A full-stack Todo CRUD app with password authentication, built with **Next.js 16** (App Router), **TypeScript 7**, **Tailwind CSS 4**, and **PostgreSQL** (`pg`). Server Components render the list, Server Actions handle login/logout and todo mutations, and a session-protected JSON REST API exposes the same data layer.

## Features

- Password-based login/logout with server-side sessions stored in PostgreSQL
- Exactly two seeded accounts: one **user** and one **admin** (no sign-up)
- Per-user todos: lists, counts, toggles, edits, deletes, and "Clear completed" are scoped to the signed-in account
- Navbar with navigation, signed-in email + role badge, role-gated **Admin** link, **Log out**, and a light/dark theme toggle
- `/admin` for admins only: lists both accounts with per-user todo counts
- `/admin/upload` for admins only: upload multiple files (stored as PostgreSQL `BYTEA`), search/sort/filter/paginate the newest-first list (type tabs with counts, page size 15), download as an attachment, and delete; same file-type/size/count limits as remix3test's `/admin/uploads`
- `/clients` for admins only: PostgreSQL-backed client directory copied from the `newapp` database, with server-side pagination, sorting, search, status tabs, inline create/edit panels, soft delete with undo/restore, and activate/deactivate actions
- `/clients-service` for admins only: copy of `/clients` backed by the Go clients webservice (same service contract as remix3test's `/admin/clients-service`), with the same grid, search, sorting, status tabs, inline create/edit panels, hard delete, and activate/deactivate actions
- Unauthenticated page visits redirect to `/login`; API requests without a valid session return `401`
- Server-rendered todo list with total / active / completed counts and filter tabs via `?filter=all|active|completed`
- Add form (`useActionState`), checkbox toggle, inline edit (Enter saves, Escape cancels), delete, and "Clear completed" (`useTransition`)
- REST API: `GET`/`POST /api/todos` and `GET`/`PATCH`/`DELETE /api/todos/[id]`
- `/lists` for any signed-in user: list sidebar (search, sort/page-size, pagination, new list, inline rename, duplicate, copy open items here, drag a list onto another to merge, delete with undo/restore notice) and editor (title/description, item add/edit/toggle/delete with priority/due-date/tag metadata, nested list snapshots with composer/edit/move/delete, insert/copy/move target picker, bulk selection/done/open/delete/clear-done/clear-all with undo, drag reorder, cross-list item drag, keyboard grab/move/typeahead and keyboard help dialog, Ctrl/Cmd+Z undo, item-delete undo, view-only in-list search/tag filter/status tabs/hide-done/sort/reverse/shuffle, autosave with save status, offline/error banners, 409 conflict reload/overwrite, session-stored new-list draft, keepalive flush). URL state (`load`, `new`, `filter`, `sort`, `offset`, `size`, `ids`, `undo`) drives deep links and browser history
- Lists API and data layer: lazy PostgreSQL `lists` table with JSONB items, soft delete/restore, optimistic concurrency (`If-Match`/409), ownership scoping, and session-cookie JSON endpoints under `/api/lists`
- Lists editor Phases A, B1–B5 and C are complete: compact phone drawer, desktop hover/focus row action overlays, narrow/touch kebab menus for sidebar rows, editor items and nested snapshots, visible-order ↑/↓ stepping, and touch-only toolbar actions folded into the "…" menu. PDF export is explicitly deferred (no PDF dependency, no `/lists/:id/pdf` route, sidebar PDF links intentionally omitted)
- Server-side validation: titles are trimmed, non-empty, at most 200 characters; invalid or missing ids are handled gracefully
- Parameterized SQL only; todo queries live in `lib/todos.ts` (`import "server-only"`)
- Responsive, keyboard-friendly UI with labels, focus styles, empty/loading states, and a light/dark theme toggle that persists across visits

## Requirements

- Node.js 22.18+ (migration/seed scripts execute TypeScript natively; CI uses Node 24, developed and verified on Node 26.15.1)
- PostgreSQL (verified on PostgreSQL 18.3)
- Go clients webservice for `/clients-service` (`CLIENT_SERVICE_URL`, default `http://localhost:8080`)

## Setup

```bash
npm install
```

Create the databases and environment file, then apply migrations and seed the initial accounts:

```bash
psql "postgresql://postgres:postgres@localhost:5432/postgres" \
  -c "CREATE DATABASE todo_app" \
  -c "CREATE DATABASE todo_app_test"

cp .env.example .env.local
npm run db:migrate
npm run db:seed
```

`.env.local` (git-ignored; already present on this machine):

```dotenv
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/todo_app
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/todo_app_test

# Initial accounts, seeded once while the users table is empty (passwords >= 8 chars)
SEED_USER_EMAIL=user@example.com
SEED_USER_PASSWORD=change-me-user-password
SEED_ADMIN_EMAIL=admin@example.com
SEED_ADMIN_PASSWORD=change-me-admin-password

# true = Secure cookie, false = not Secure. Unset defaults to true in production.
AUTH_COOKIE_SECURE=false

# Base URL of the Go clients webservice used by /clients-service.
CLIENT_SERVICE_URL=http://localhost:8080
```

Schema changes live in numbered SQL files in `db/migrations/` and are applied explicitly with `npm run db:migrate` (tracked in `schema_migrations`). `npm run db:seed` creates the two accounts from the `SEED_*` variables only while `users` is empty; passwords are stored as salted scrypt hashes. Check `.env.local` for the actual local dev passwords. Seeding only happens once — changing `SEED_*` later does not update existing accounts. Both commands default to `DATABASE_URL` and can use a separate privileged `MIGRATION_DATABASE_URL` so the app role only needs DML rights.

The app itself does not run DDL. On first data access it verifies that the required migration version is present in `schema_migrations` and fails with a clear error if `npm run db:migrate` has not been run.

Schema (migration `0001_initial_schema`):

```sql
CREATE TABLE IF NOT EXISTS users (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS todos (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  completed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS clients (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL DEFAULT 'Viewer',
  status TEXT NOT NULL DEFAULT 'Active',
  registered BIGINT NOT NULL,
  deleted_at BIGINT
);

CREATE TABLE IF NOT EXISTS lists (
  id SERIAL PRIMARY KEY,
  list JSONB NOT NULL DEFAULT '[]',
  title TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);
```

The local `todo_app` database was populated once from `newapp.clients` (614,300 rows). Fresh databases only get the empty table and indexes. `lists` mirrors remix3test's schema (soft-delete tombstone, optional owner); `newapp.lists` rows have not been copied into `todo_app`.

Databases created before auth existed are upgraded in place: migration `0001` adds `todos.user_id` nullable, then `npm run db:seed` assigns any legacy rows to the admin account and restores `NOT NULL`. Migration `0002` adds the `sessions(expires_at)` cleanup index. Migration `0003` adds the `uploads` table (`id`, `filename`, `mime_type`, `size`, `data BYTEA`, `uploaded_by`, `created_at`) with created-at and owner indexes for `/admin/upload`; migration `0004` adds `pg_trgm` GIN indexes on `uploads.filename` and `uploads.mime_type` for grid search.

`POST /api/admin/uploads` requires an admin session, same-origin request, multipart body, and a valid `Content-Length` (missing/invalid returns `411`; reverse proxies must preserve it). Next's `FormData` parser buffers the whole request before validation, so the declared request cap is `20 × 50 MB + 1 MB` (~1 GB) and a maximum batch can use roughly twice that in memory; use a streaming parser or lower caps for internet-facing deployments.

## Run

```bash
npm run dev        # http://localhost:3000 → redirects to /login
```

Production:

```bash
npm run build
npm start
```

## Authentication

- **Passwords:** `node:crypto` scrypt (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte key), stored as `scrypt$N$r$p$saltHex$hashHex`; verified with `timingSafeEqual`.
- **Sessions:** 256-bit random token in an `HttpOnly`, `SameSite=Lax`, `Path=/` cookie named `todo_session`, valid for 7 days. Only the SHA-256 hash of the token is stored in `sessions`. Logout deletes the database session and clears the cookie.
- **Cookie security:** `AUTH_COOKIE_SECURE=true|false` overrides; otherwise Secure is on in production and off in development. Use `true` behind HTTPS.
- **Page gate:** `proxy.ts` redirects requests to `/`, `/admin` (including `/admin/upload`), `/clients`, `/clients-service`, and `/lists` to `/login` when the session cookie is absent (fast check only). Real validation happens on the server via `getCurrentUser` / `requireUser` / `requireAdmin`.
- **Authorization:** every todo query in `lib/todos.ts` requires `userId` and filters by `user_id`, so one account cannot read or mutate another's todos (API returns `404` for another user's todo id). `/admin`, `/admin/upload`, `/clients`, and `/clients-service` require the `admin` role (`requireAdmin`); regular users are redirected to `/`. Upload route handlers (`POST /api/admin/uploads`, `GET /api/admin/uploads/:id/download`) also require an admin session and return `401`/`403` otherwise, and the upload `POST` rejects cross-origin requests.
- **Login errors:** generic `Invalid email or password.` for both unknown email and wrong password; unknown emails still pay one scrypt hash to reduce timing differences.
- **API:** every `/api/todos` endpoint requires the session cookie and returns `401 { "error": "Authentication required." }` otherwise.

There is no registration or password reset. Failed logins are limited in-process to 20 attempts per 15 minutes per email/IP; for multi-instance deployments add rate limiting at the reverse proxy as well.

## Theme (light / dark)

- The navbar includes a theme toggle on every page (logged in or out). It shows a moon in light mode ("Switch to dark mode") and a sun in dark mode ("Switch to light mode").
- The choice is stored in `localStorage` under `todo-theme` and applied as `data-theme="light" | "dark"` on `<html>`. On a first visit (no stored value) the OS `prefers-color-scheme` decides, and nothing is stored until you toggle.
- A small inline script at the top of `<body>` sets `data-theme` before the rest of the page is parsed, so there is no flash of the wrong theme. It is a plain synchronous `<script>`, not `next/script` (which queues scripts and may run later).
- Colors come from CSS `light-dark()` tokens in `app/globals.css`, switched by `color-scheme`; `:root[data-theme="..."]` pins an explicit choice. Without JavaScript the page still follows the OS theme.
- `components/theme-toggle.tsx` has no React state: it flips `data-theme` and writes `localStorage`, while the icon and screen-reader label swap via the Tailwind `dark:` variant (`@custom-variant dark` keyed on `[data-theme="dark"]`).

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Next.js dev server |
| `npm run build` | Production build (Turbopack) |
| `npm start` | Serve the production build |
| `npm run lint` | Oxlint (`--max-warnings=0`, type-aware; config adapted from remix3test with custom rules in `scripts/oxlint-plugins/`) |
| `npm run lint:fix` | Auto-fix Oxlint findings |
| `npm run typecheck` | `tsc --noEmit` using TypeScript 7 (same as `npx tsc --noEmit`) |
| `npm run db:migrate` | Apply pending SQL migrations from `db/migrations/` |
| `npm run db:seed` | Seed the user/admin accounts when `users` is empty; repair legacy todos |
| `npm test` | `vitest run` against the PostgreSQL test database |
| `npm run test:e2e` | Build the app and run the Playwright Chromium smoke suite (`tests/e2e/`) |

## Pages

| Route | Access | Description |
| --- | --- | --- |
| `/login` | Public (signed-in visitors redirect to `/`) | Email/password form, inline error state |
| `/` | Any signed-in user | Navbar, add form, counts, filters, the user's todos, clear completed |
| `/admin` | Admin only | Two account cards with role, join date, and per-user todo counts |
| `/admin/upload` | Admin only | Multi-file upload form and paginated list with search, sortable columns, type filter tabs with counts, download, and delete actions (PostgreSQL `BYTEA` storage) |
| `/clients` | Admin only | Paginated, sortable, searchable client grid with inline create/edit, soft delete + undo, and status toggle |
| `/clients-service` | Admin only | Same client grid and forms backed by the Go clients webservice (hard delete, no undo) |
| `/lists` | Any signed-in user | Sidebar + editor workspace (see [Lists (`/lists`)](#lists-lists)); admins see all lists, normal users only their own |

## Tests

`npm test` runs Vitest (`environment: "node"`) for the server-side data/API/store suites. `npm run test:e2e` runs the browser smoke suite through Playwright.

- `tests/validation.test.ts` — pure validators (`normalizeTitle`, `parseTodoId`, `isTodoFilter`, `normalizeEmail`)
- `tests/auth.test.ts` — seed accounts, scrypt hashing/verification, authentication, sessions, cookie parsing, user summaries
- `tests/todos.test.ts` — data layer against real PostgreSQL, including per-user isolation
- `tests/api-todos.test.ts` — route handlers invoked in-process with `Request` objects and a real session cookie, including `401` and cross-user `404` cases
- `tests/client-validation.test.ts` — client form validation, date rules, grid state parsing, and URL builders
- `tests/clients.test.ts` — client data layer against real PostgreSQL: pagination, sorting, filtering, CRUD, soft delete/restore, status updates
- `tests/clients-service.test.ts` — HTTP adapter against a local stub server: query parameters, pagination/client parsing, CRUD calls, error mapping, malformed responses, and request cancellation
- `tests/list-validation.test.ts` — pure list payload validation, item normalization, tolerant JSONB reads, If-Match parsing, and query param parsing
- `tests/lists-state.test.ts` — pure editor state helpers (nested items, status/view filters, bulk selection, tag editing, keyboard helpers)
- `tests/lists.test.ts` — list data layer against real PostgreSQL: summaries/search/sort, malformed JSONB tolerance, optimistic concurrency, soft delete/restore/copy, atomic transfers, ownership scope
- `tests/api-lists.test.ts` — `/api/lists/**` route handlers in-process: auth/origin checks, CRUD, ETag/409 conflicts, delete/restore/copy, move/merge/copy-items/insert-list, target search
- `tests/lists-url.test.ts` — pure `/lists` URL state parsing/building, default-open rule, returnTo validation, delete/restore URL transitions
- `tests/lists-format.test.ts` — pure German relative timestamp formatting
- `tests/lists-api.test.ts` — client fetch adapter against a stubbed `fetch`: response parsing, If-Match/409 conflicts, error mapping, target search, insert-list, copy/move/merge transfers, copy-list and keepalive PATCH
- `tests/lists-store.test.ts` — client workspace store with a fake API, fake timers and fake sessionStorage: autosave debounce/fast saves, single in-flight save, drift rebase, conflict reload/overwrite, metadata edit drafts, nested list operations, target picker debounce/abort, insert-list, bulk selection/actions, copy/move/merge/duplicate transfers, row menu state, visible-order stepping, single-item move, drafts, create, navigation, sidebar queries, delete/undo/restore, rename, keepalive, popstate, server-state adoption, and slice subscription isolation/clock ticks
- `tests/lists-page.test.ts` — server `/lists` loader against PostgreSQL: ownership scope, default-open, sizing/paging/filter/sort, ids selection, undo notice lookup
- `tests/upload-validation.test.ts` — upload allowlist/MIME-pair validation, size/count limits, error codes, id parsing, byte/MIME formatting, and safe attachment `Content-Disposition`
- `tests/upload-params.test.ts` — pure `/admin/upload` grid URL/form state: filter/kind/sort/order/page parsing, whitelists, href builders, and hidden form-field round-trips
- `tests/uploads.test.ts` — uploads data layer against real PostgreSQL: BYTEA round-trip, newest-first metadata listing, search/kind filters and counts, sorting, pagination/clamping, validation skips, counting, and delete
- `tests/api-admin-uploads.test.ts` — upload/download route handlers in-process: admin/origin/Content-Type checks, size cap, valid/partial/invalid batches, redirect codes, attachment headers, and `401`/`403`/`400`/`404` cases
- `tests/admin-upload-actions.test.ts` — delete server action: state-preserving redirect, invalid/missing id, already-deleted row, and data-layer failure paths
- `tests/schema.test.ts` — migration ordering/version sync, migration and seed idempotency, and legacy pre-auth todos upgrade on a scratch database
- `tests/e2e/auth.spec.ts` — unauthenticated redirects and API `401`, regular-user role gates, admin access to `/admin` and `/clients`, logout
- `tests/e2e/todos.spec.ts` — add, complete, and delete a todo through the UI
- `tests/e2e/lists.spec.ts` — list creation/autosave across reload, item delete undo, two-tab `409` conflict and reload, cross-list item move, list delete/restore undo, keyboard grab-mode reorder, and drag-and-drop reorder
- `tests/e2e/admin-upload.spec.ts` — admin uploads/downloads/deletes a text file, and searches, sorts, filters by type tab, and paginates a 16-file batch through the UI

The test database comes from `TEST_DATABASE_URL` (or `<DATABASE_URL database>_test`); its name must contain `test` or the runner refuses to use it. `tests/global-setup.ts` creates the test database through the `postgres` maintenance database if missing and drops `schema_migrations, uploads, lists, clients, todos, sessions, users` before each run, then applies all migrations and runs the seed command, so schema creation and seed-account hashing are exercised from scratch. `SEED_*` variables from `.env.local` are passed to the test workers. Each test truncates `todos` and `sessions` (`RESTART IDENTITY`) while keeping the two seed users; client tests truncate `clients`; list tests truncate `lists`; upload tests truncate `uploads`. The suite currently has 407 tests across 23 files.

The Playwright suite (`playwright.config.ts`) builds the app, runs the migration/seed CLIs against the test database, truncates `todos`, `sessions`, `clients`, `lists`, and `uploads` (keeping the seeded users; `E2E_DATABASE_URL` can override the test database, which must still contain `test`), then serves the production build on `http://127.0.0.1:3100` (`E2E_PORT` overrides the port) and runs Chromium with one worker. Install the browser once locally with `npx playwright install chromium`.

CI runs on GitHub Actions (`.github/workflows/ci.yml`) with a PostgreSQL service: `npm ci`, lint, typecheck, migration/seed CLI smoke, the Vitest suite, Playwright Chromium installation, and `npm run test:e2e` (which builds the app); Playwright reports/traces are uploaded on failure.

## REST API

All responses are JSON and every endpoint requires a valid `todo_session` cookie. Errors look like `{ "error": "message" }`.

| Method | Path | Body | Success | Errors |
| --- | --- | --- | --- | --- |
| `GET` | `/api/todos?filter=all\|active\|completed` | — | `200 { todos, counts }` | `401` no session, `400` invalid filter |
| `POST` | `/api/todos` | `{ "title": string }` | `201 { todo }` | `401`, `400` invalid JSON/body/title |
| `GET` | `/api/todos/:id` | — | `200 { todo }` | `401`, `400` invalid id, `404` not found/not yours |
| `PATCH` | `/api/todos/:id` | `{ "title"?: string, "completed"?: boolean }` | `200 { todo }` | `401`, `400` invalid id/body/fields, `404` |
| `DELETE` | `/api/todos/:id` | — | `204` (no body) | `401`, `400` invalid id, `404` |

Shapes:

```jsonc
// Todo
{ "id": 1, "title": "Buy milk", "completed": false, "createdAt": "2026-12-28T12:16:42.348Z" }

// Counts (for the signed-in user only)
{ "total": 2, "active": 1, "completed": 1 }

// GET /api/todos
{ "todos": [/* Todo[] newest first */], "counts": { "total": 2, "active": 1, "completed": 1 } }
```

A todo id must be a positive 32-bit integer; anything else returns `400`. Lists are ordered newest first (`created_at DESC, id DESC`).

Example using a session cookie copied from the browser after logging in:

```bash
COOKIE="todo_session=<token>"
curl -s -X POST http://localhost:3000/api/todos -H "Cookie: $COOKIE" \
  -H 'Content-Type: application/json' -d '{"title":"Buy milk"}'
curl -s http://localhost:3000/api/todos -H "Cookie: $COOKIE"
curl -s -X PATCH http://localhost:3000/api/todos/1 -H "Cookie: $COOKIE" \
  -H 'Content-Type: application/json' -d '{"completed":true}'
curl -s -X DELETE http://localhost:3000/api/todos/1 -H "Cookie: $COOKIE" -o /dev/null -w '%{http_code}\n'
```

### Lists (`/lists`)

`/lists` is a PPR route (`◐ /lists`) ported from remix3test's `lists-content` frame. The page shell is static; `ListsPageContent` sits inside `<Suspense>`, calls `requireUser()` (any signed-in user), parses the URL state, loads summaries/active list via `loadListsPageData` (`lib/lists-page.ts`), and renders the client `ListsWorkspace` with a serializable snapshot.

- **URL state:** `load` (active list id), `new` (new-list form), `filter` (sidebar search over title/description/item labels), `sort` (`recent`/`name`/`count`), `offset`, `size` (`5`–`100` or `all`, default 15), `ids` (comma-separated summary selection, capped at 100), and `undo` (pending soft-delete notice). A bare first page default-opens the most recently updated list; `new`, a filter, paging, or `ids` opts out. The server reads the URL for deep links/initial render; the client store syncs the URL with `history.pushState`/`replaceState` and re-syncs state on `popstate`.
- **Architecture:** `components/lists/lists-workspace.tsx` creates one `ListsStore` facade (`lib/lists-store.ts`, consumed with `useSyncExternalStore`) backed by four slices: `DocumentSession` (`lists-store-document.ts`: editor document, drafts, autosave, ETag/conflict, list navigation), `SidebarSession` (`lists-store-sidebar.ts`: sidebar paging/query, rename, delete/restore undo), `TransferSession` (`lists-store-transfer.ts`: target picker, copy/move/merge/duplicate), and `InteractionSession` (`lists-store-interaction.ts`: selection, view-only state, keyboard/drag, help/confirm). `ListsStoreCore` (`lists-store-core.ts`) owns the flat snapshot plus cached slice snapshots (`lists-store-slices.ts`); `lib/lists-store-react.ts` exposes `useListsSidebarSnapshot` / `useListsEditorSnapshot`, so `ListsSidebar` (`lists-sidebar.tsx`, memoized `ListsSidebarRow`) and `ListsEditor` (`lists-editor.tsx`, memoized `ListsItemRow`) re-render only for their own slices. `lib/lists-api.ts` wraps the JSON API; `lib/lists-url.ts` holds pure URL state; `lib/lists-format.ts` formats relative times.
- **Editor behavior:** title/description and items autosave after 1500 ms (300 ms for add/toggle/delete/edit-save/blur), with one in-flight save per list and `If-Match` from the last server `updated_at`. A stale save returns 409 and shows a conflict banner with reload-from-server (discarding local edits) or overwrite. Save failures show an error banner with retry (also retried when the browser comes back online); offline is surfaced as a banner. Unsaved new lists are stored in `sessionStorage["lists:draft:new"]` and restored on a new-list form; creating a list is explicit via "+ Liste hinzufügen". Inline item editing uses a full draft (`label`, `priority`, `due`, `tags`) in the store: the row editor offers a priority select, date input, and comma-token tag input with suggestions from the list's existing tags; read mode renders priority/due badges (overdue styling) and tag chips (clicking a chip filters the view by that tag), and clearing metadata fields removes them from the item (unknown fields are preserved client-side). Nested list snapshots (`kind: "list"`) render read-only containers with inner done/edit/add (composer)/move/delete and metadata badges up to the 5-level nesting cap; "⧉ Liste einfügen" opens a native `<dialog>` target picker backed by debounced, abortable `/api/lists/targets` search (excluding the current list) and posts `/api/lists/:id/insert-list` with `If-Match` after flushing pending edits. Selection is view-only state (never dirties the list): top-level rows have selection checkboxes, the panel header has a select-all-visible checkbox plus a "Weitere Aktionen" menu (clear done, delete selected, clear all), and the bulk bar offers mark done/open, copy/move via the same target picker (`copy-items`/`move-items` with `If-Match`), delete selected, and clear selection; bulk actions operate on all selected rows including rows hidden by the current view, and destructive actions record undo snapshots (`delete`, `deleteSelected`, `bulkDone`, `bulkOpen`, `clearDone`, `clear`). Clear-all and sidebar "Elemente hierher kopieren" ask for confirmation in a native `<dialog>`; the sidebar row menu also duplicates lists via `POST /api/lists/:id/copy` (flushing the active list first) and navigates to the copy. Rows support HTML5 drag reorder with drop indicators and edge autoscroll (disabled while a view filter/sort is active); dragging an item onto another sidebar list moves it via `/move`, and dragging a sidebar list onto another list asks for confirmation and merges via `/merge` (including active-source/target flush and stale-source conflict handling). Keyboard control follows the roving-tabindex pattern: arrows/Home/End/typeahead move focus, Enter/Space grabs and drops, arrows move a grabbed item, Ctrl/Cmd+arrows quick-moves, Escape cancels; Ctrl/Cmd+Z outside form fields undoes the last destructive action, and "?" or the ? button opens a native `<dialog>` keyboard/mouse help sheet with live-region announcements and focus restoration. View-only controls (never persisted, reset on list load): in-list search (`#lists-inner-filter`), tag-chip filtering, status tabs Alle/Offen/Erledigt/Überfällig with counts computed from the text/tag-filtered items, hide-done, sort (Manuell/A–Z/Nach Erledigt/Nach Fälligkeit/Nach Änderung), reverse, and shuffle via `buildVisibleItems`/`countItemsByStatus`; position-based reordering is locked while any filter/status/hide-done/view-sort/reverse/shuffle is active, and visible→real item mapping keeps mutations and selection correct under filters. Pending edits are flushed with keepalive PATCH on `pagehide`/`beforeunload`/hidden visibility, and saved through the normal API when Next hides the route via `<Activity>` (the workspace effect cleanup flushes before the route is hidden or unmounted).
- **Sidebar:** debounced (400 ms) GET-form search with Escape clear, sort/page-size selects, pagination, new-list link, active highlight, inline rename (PATCH `If-Match`), delete with a 5-second undo/restore notice (paused while hovered/keyboard-focused) and focus restoration. Sidebar title/count/done state updates live from editor state instead of DOM queries.
- **Compact/touch layout and menus (Phase C):** at ≤768px the sidebar panel hides behind a phone-only `Listen` toggle (`#sidebar-shell-toggle` → `#sidebar-shell-nav.is-open`, closing after choosing a link and resetting on breakpoint changes); the kebab stays visible at every width, revealing a joined icon-only action overlay beside it on desktop (`hover:hover` + ≥901px) or opening an inline menu below the row on narrow/touch. Sidebar row menus dismiss on outside pointerdown/Escape with focus restoration and one open menu at a time. Editor rows keep the desktop action cluster (edit, move-to-list, delete, ↑/↓) in a reserved right gutter, reveal it only from the kebab/actions hover or keyboard `:focus-visible` (not row hover, preventing duplicate toolbars during reorder), and use a kebab-opened inline touch menu on narrow/touch (`[data-item-actions-open]` pins the desktop overlay from the kebab). Nested snapshot rows use the same kebab menus; `↑/↓` step through the visible order while hide-done is active (still hidden/locked for text/status filters and view-only orders), and single-item "In Liste verschieben" routes through the per-item `/move` endpoint via the target picker. Reverse/shuffle/help fold into the `…` menu at ≤768px (hidden toolbar controls stay in the DOM for desktop, menu items use the `hidden` attribute so they leave keyboard rotation), and the card header/add-item/status strip follow the compact breakpoints (header stacks ≤900px, add-item buttons go full width ≤640px, status tabs stay one scrollable row ≤480px).
- **Progressive enhancement:** sidebar list/pagination/new/search controls are real `<a href>` and GET `<form>` elements; delete/restore forms are Server Action forms (`app/lists/actions.ts`) that redirect with `undo` while JS intercepts them and uses the JSON API. Note that under `cacheComponents` PPR the streamed dynamic content itself is revealed by Next's inline scripts, so the forms are mainly a fallback path when scripts are unavailable after HTML delivery (and are exercised via native `form.submit()` in smoke tests).
- **Authorization:** any signed-in user may use `/lists`; normal users only see and mutate their own lists, admins see and mutate all (same scoping as the API). `proxy.ts` gates `/lists` on cookie presence; `requireUser()` validates the session.

Not yet ported from remix3test: PDF export is explicitly deferred — no PDF dependency is added, no `/lists/:id/pdf` route exists, and no sidebar PDF link is rendered (so nothing 404s).

### Lists API (`/api/lists/**`)

Session-cookie JSON API backing the `/lists` editor and other clients. Any signed-in user may call it; normal users only see and mutate their own lists, while admins see and mutate all lists (created/copied rows are owned by the caller). State-changing requests reject cross-site `Origin`/`Sec-Fetch-Site` headers with `403`; the Origin check compares against `request.url` and the browser-visible forwarded/`Host` value (Next may normalize `request.url` to its configured hostname). Unauthenticated requests return `401 { "error": "Authentication required." }`.

| Method | Path | Body / headers | Success |
| --- | --- | --- | --- |
| `GET` | `/api/lists?offset=&limit=&filter=&sort=recent\|name\|count` | — | `200 { data: Summary[], hasMore, offset, total }` |
| `GET` | `/api/lists/targets?offset=&limit=&filter=` | — | Same summary envelope (defaults to 100 rows) |
| `POST` | `/api/lists` | `{ title?, description?, items? }` (title or description required) | `201` list state + `Location` + `ETag` |
| `GET` | `/api/lists/:id` | — | `200` list state + `ETag` |
| `PATCH` | `/api/lists/:id` | Partial `{ title?, description?, items? }`; optional `If-Match` or `_if_match` | `200` list state + `ETag`; stale precondition → `409` current state + `ETag` |
| `DELETE` | `/api/lists/:id` | — | `200 { deleted: { id, title, description } }` (soft delete) |
| `POST` | `/api/lists/:id/restore` | — | `200 { restored: true, status: "restored" \| "already_active" }` |
| `POST` | `/api/lists/:id/copy` | — | `201` copied state + `Location` + `ETag` |
| `POST` | `/api/lists/:id/move` | `{ targetId, itemId }` + required `If-Match` (source) | `200 { source, target }` |
| `POST` | `/api/lists/:id/move-items` | `{ targetId, itemIds }` + required `If-Match` (source) | `200 { source, target, moved }` |
| `POST` | `/api/lists/:id/merge` | `{ targetId }` + required `If-Match` (source) | `200` target state (source unchanged) |
| `POST` | `/api/lists/:id/copy-items` | `{ targetId, itemIds }` + required `If-Match` (source) | `200` target state + `copied` |
| `POST` | `/api/lists/:id/insert-list` | `{ sourceId }` + required `If-Match` (target) | `200` target state with nested snapshot |

```jsonc
// List state
{
  "id": 42,
  "title": "Einkauf",
  "description": "Wöchentlich",
  "items": [
    { "id": "uuid", "label": "Milch", "done": true, "priority": "high", "due": "2026-01-02", "tags": ["Haushalt"] },
    { "id": "uuid-2", "label": "Quellliste", "kind": "list", "items": [/* copied snapshot */] }
  ],
  "updated_at": 1790000000000
}

// GET /api/lists summary
{
  "data": [
    { "id": 42, "title": "Einkauf", "description": "Wöchentlich", "updated_at": 1790000000000, "count": 2, "doneCount": 1 }
  ],
  "hasMore": false,
  "offset": 0,
  "total": 1
}
```

`PATCH` bumps `updated_at` monotonically; copy/merge/insert/move assign fresh UUIDs to copied items and preserve item metadata. All multi-list operations run in one transaction with deterministic row locks; malformed JSONB reads narrow to empty/partial item arrays instead of failing requests.

## Architecture references

- [`docs/server-layering.md`](docs/server-layering.md) — transport → service → repository boundaries and conventions.
- [`docs/adr/0001-dual-client-directories.md`](docs/adr/0001-dual-client-directories.md) — why `/clients` (PostgreSQL) and `/clients-service` (Go webservice) stay separate.
- [`docs/adr/0002-jsonb-list-documents.md`](docs/adr/0002-jsonb-list-documents.md) — why each list stays one JSONB document with whole-document ETags.
- All `/api/lists/**` mutations share `handleListMutation` (`lib/list-route.ts`) for session auth, origin checks, id/body/If-Match handling, and error mapping; reads share `listSummariesGet` / `handleListRead`.

## Project structure

```text
proxy.ts                       Cookie-presence redirect for /, /admin, /clients, /clients-service, and /lists
docs/server-layering.md        Transport → service → repository guide and current feature map
docs/adr/                      Accepted architecture decision records (dual clients, JSONB lists) + template
.github/workflows/ci.yml       CI: lint, typecheck, migration/seed CLI smoke, tests, build + Playwright smoke
db/migrations/                 Numbered SQL migrations (0001 schema, 0002 sessions expiry index)
scripts/
  db-migrate.ts                `npm run db:migrate` CLI (applies pending migrations)
  db-seed.ts                   `npm run db:seed` CLI (seeds accounts, repairs legacy todos)
playwright.config.ts           Playwright config: test DB guard/setup, next start on :3100, Chromium
app/
  actions.ts                   Server Actions: login, logout, todo mutations (all revalidate)
  lists/actions.ts             Server Actions: progressive-enhancement list delete/restore forms
  lists/page.tsx               /lists static page shell + Suspense boundary
  clients/actions.ts           Server Actions: client create/update/delete/restore/toggle
  clients/page.tsx             Admin-only clients page shell + Suspense boundary
  clients-service/actions.ts   Server Actions: client writes through the Go webservice
  clients-service/page.tsx     Admin-only service-backed clients page shell + Suspense boundary
  login/page.tsx               Login page (redirects signed-in visitors to /)
  admin/page.tsx               Admin-only accounts page
  api/todos/route.ts           GET, POST /api/todos (session required)
  api/todos/[id]/route.ts      GET, PATCH, DELETE /api/todos/[id] (session required)
  api/lists/**                 Session-cookie lists JSON API (CRUD, transfers, delete/restore, targets)
  globals.css                  Tailwind import, light-dark() tokens, dark custom variant, focus styles
  layout.tsx                   Root layout, inline theme-init script, Suspense-wrapped Navbar
  page.tsx                     Static shell + Suspense boundary for the dynamic board
components/
  add-todo-form.tsx            Client form using useActionState
  admin-panel.tsx              Server component: requireAdmin + account summaries
  client-form-panel.tsx        Client create/edit form using useActionState; actions injectable
  client-row-actions.tsx       Client row actions; edit href base path + actions injectable
  client-undo-notice.tsx       Client countdown row with restore action
  clients-directory.tsx        Server component: requireAdmin, searchParams, DB list + panel
  clients-grid.tsx             Server-rendered grid, search/sort/status/pagination, row actions
  clients-service-directory.tsx Server component: requireAdmin, service list + panel
  lists/lists-workspace.tsx    Client workspace: store lifecycle, history/online/pagehide wiring
  lists/lists-page-content.tsx Server component: requireUser + loadListsPageData
  lists/lists-sidebar.tsx      Client sidebar: search/sort/size/pagination/rows/rename/delete
  lists/lists-undo-notice.tsx  Client delete-undo notice with countdown and restore form
  lists/lists-editor.tsx       Client editor: header/status/banners/description/add form/items
  lists/lists-item-row.tsx     Memoized editor item row (metadata editor, badges, tag suggestions, nested container)
  lists/lists-meta.tsx         Shared priority/due/tag badge renderer
  lists/lists-nested-list.tsx  Recursive nested list snapshot renderer + composer
  lists/lists-target-picker.tsx Accessible target-search dialog (insert/copy/move)
  lists/lists-confirm-dialog.tsx Accessible confirm dialog for clear-all and copy-into
  lists/lists-help-dialog.tsx  Accessible keyboard/mouse help dialog
  lists/lists-skeleton.tsx     Suspense fallback
  clear-completed-button.tsx   Client button using useTransition
  filter-tabs.tsx              Accessible filter links with aria-current
  icons.tsx                    Inline SVG icons
  login-form.tsx               Client login form using useActionState
  navbar.tsx                   Async server Navbar + fallback; logout form, ThemeToggle
  theme-toggle.tsx             Client light/dark toggle (writes data-theme + localStorage)
  todo-board.tsx               Server component: requireUser, searchParams, counts + todos
  todo-item.tsx                Client item: toggle, inline edit, delete
  todo-skeleton.tsx            Suspense fallback
lib/
  action-state.ts              Shared action state types/initial values
  auth.ts                      Password auth, sessions, cookies, requireUser/requireAdmin, user summaries
  auth-constants.ts            Cookie name + session TTL (safe for proxy and tests)
  client-constants.ts          Client roles, statuses, sortable fields, page size
  client-params.ts             Client grid state parsing, URL builders, offset/page conversion
  client-validation.ts         Pure client form/date validation and ClientValidationError
  clients.ts                   All client SQL (server-only): pagination, CRUD, soft delete/restore
  clients-service.ts           Typed HTTP adapter for the Go clients webservice (server-only)
  db.ts                        Lazy pg Pool singleton, withTransaction helper (server-only)
  db-url.ts                    Connection string resolution for migration/seed CLIs
  http.ts                      JSON error and body-parsing helpers (rethrows prerender interrupts)
  migrations.ts                SQL migration discovery, ordering, and transactional runner
  list-types.ts                Shared list/item types, constants, and state serializers
  list-json.ts                 Tolerant JSONB reader, item normalization, nested id cloning
  list-params.ts               List query param/filter/limit/offset parsing
  list-validation.ts           Pure list create/patch/item/If-Match validation
  list-row.ts                  pg row mapping and deterministic row-lock helpers (server-only)
  list-transfers.ts            Atomic merge/copy-items/insert-list/move transactions (server-only)
  list-http.ts                 List API auth, origin guard, If-Match and response helpers (server-only)
  list-route.ts                Shared list route wrappers: handleListMutation (auth/origin/id/body/If-Match/errors), handleListRead
  lists.ts                     List reads/writes/copy/soft-delete/restore SQL (server-only)
  lists-api.ts                 Client fetch adapter for /api/lists (CRUD, errors, keepalive PATCH)
  lists-client-types.ts        Shared initial payload/sidebar/save-status types
  lists-format.ts              Pure German relative timestamp helper
  lists-page.ts                Server /lists loader: scope, URL state, summaries, active list, undo info (server-only)
  lists-store.ts               Client workspace facade: lifecycle, snapshot/slice subscriptions, delegation
  lists-store-core.ts          Shared state container, cached slice snapshots, slice/external notifications
  lists-store-types.ts         Store types, initial snapshot, dirty/summary/sidebar helpers
  lists-store-slices.ts        Document/sidebar/transfer/interaction slice selectors + equality
  lists-store-document.ts      DocumentSession: editor content, drafts, autosave, conflicts, navigation
  lists-store-sidebar.ts       SidebarSession: sidebar data/query, rename, delete/restore undo
  lists-store-transfer.ts      TransferSession: target picker, copy/move/merge/duplicate
  lists-store-interaction.ts   InteractionSession: selection, view state, keyboard/drag, help, confirm
  lists-store-react.ts         useListsSidebarSnapshot / useListsEditorSnapshot hooks
  lists-url.ts                 Pure /lists URL state parsing/building and delete/restore URL transitions
  lists-state.ts               Pure editor state helpers (filters, nested items, tags, undo fingerprints)
  lists-keyboard.ts            Pure keyboard reorder/typeahead/roving-focus helpers
  password.ts                  scrypt hashing/verification
  schema.ts                    Runtime schema-version check (cached per process; no DDL)
  schema-version.ts            Required migration version constant
  seed.ts                      Idempotent user/admin seeding + legacy todos repair
  theme.ts                     Theme storage key, Theme type, pre-paint init script
  todos.ts                     All todo SQL, scoped by userId (server-only)
  types.ts                     Shared domain types
  validation.ts                Pure validators and ValidationError
tests/                         Vitest suites, global setup, test DB helpers, server-only stub
tests/e2e/                     Playwright smoke specs, shared helpers, e2e DB reset global setup
vitest.config.ts               Node env, aliases, seed + test DB env
```

## Clients webservice (`/clients-service`)

`/clients-service` mirrors `/clients` but delegates every read and write to the Go clients webservice used by remix3test's `/admin/clients-service`:

- `CLIENT_SERVICE_URL` sets the base URL (default `http://localhost:8080`, e.g. `http://127.0.0.1:8080`).
- The adapter in `lib/clients-service.ts` calls `GET /clients?page=&page_size=&sort=&order=&filter=&status=`, `GET /clients/{id}`, `POST /clients`, `PUT /clients/{id}`, and `DELETE /clients/{id}` with a 5-second timeout.
- The grid root URL stays offset-based; the page converts its offset to the service's 1-based page and converts the returned page/page size back into the rendered grid state. Filtering, sorting, and status tabs are owned by the webservice.
- Validation still runs locally for friendly per-field errors; duplicate emails from the service's `409` response map to the email field error. Missing rows `404` map to the not-found flash, and service/network failures render an inline error state or form error.
- `DELETE` is permanent in the webservice, so the service page has no soft-delete undo/restore flow; `/clients` keeps the PostgreSQL soft-delete + undo behavior.
- The page, forms, and actions keep the admin-only guard (`requireAdmin`) and `proxy.ts` cookie gate.

## TypeScript 7

`npx tsc` runs the native TypeScript **7.1.2** compiler. Because Next's type checker still imports the TypeScript 6 compiler API, the project follows the official side-by-side layout:

- `@typescript/native` is an npm alias for `typescript@^7.1.2` and supplies the `tsc` binary.
- `typescript` is an npm alias for `@typescript/typescript6@^6.0.2` and supplies the API plus `tsc6`.

Next.js 16.5.3 builds, lints, and type-checks cleanly with this arrangement.
