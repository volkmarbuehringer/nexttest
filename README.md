# Todos

A full-stack Todo CRUD app with password authentication, built with **Next.js 16** (App Router), **TypeScript 7**, **Tailwind CSS 4**, and **PostgreSQL** (`pg`). Server Components render the list, Server Actions handle login/logout and todo mutations, and a session-protected JSON REST API exposes the same data layer.

## Features

- Password-based login/logout with server-side sessions stored in PostgreSQL
- Exactly two seeded accounts: one **user** and one **admin** (no sign-up)
- Per-user todos: lists, counts, toggles, edits, deletes, and "Clear completed" are scoped to the signed-in account
- Navbar with navigation, signed-in email + role badge, role-gated **Admin** link, **Log out**, and a light/dark theme toggle
- `/admin` for admins only: lists both accounts with per-user todo counts
- `/clients` for admins only: PostgreSQL-backed client directory copied from the `newapp` database, with server-side pagination, sorting, search, status tabs, inline create/edit panels, soft delete with undo/restore, and activate/deactivate actions
- `/clients-service` for admins only: copy of `/clients` backed by the Go clients webservice (same service contract as remix3test's `/admin/clients-service`), with the same grid, search, sorting, status tabs, inline create/edit panels, hard delete, and activate/deactivate actions
- Unauthenticated page visits redirect to `/login`; API requests without a valid session return `401`
- Server-rendered todo list with total / active / completed counts and filter tabs via `?filter=all|active|completed`
- Add form (`useActionState`), checkbox toggle, inline edit (Enter saves, Escape cancels), delete, and "Clear completed" (`useTransition`)
- REST API: `GET`/`POST /api/todos` and `GET`/`PATCH`/`DELETE /api/todos/[id]`
- Server-side validation: titles are trimmed, non-empty, at most 200 characters; invalid or missing ids are handled gracefully
- Parameterized SQL only; todo queries live in `lib/todos.ts` (`import "server-only"`)
- Responsive, keyboard-friendly UI with labels, focus styles, empty/loading states, and a light/dark theme toggle that persists across visits

## Requirements

- Node.js 22+ (developed and verified on Node 26.15.1)
- PostgreSQL (verified on PostgreSQL 18.3)
- Go clients webservice for `/clients-service` (`CLIENT_SERVICE_URL`, default `http://localhost:8080`)

## Setup

```bash
npm install
```

Create the databases and environment file:

```bash
psql "postgresql://postgres:postgres@localhost:5432/postgres" \
  -c "CREATE DATABASE todo_app" \
  -c "CREATE DATABASE todo_app_test"

cp .env.example .env.local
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

On first database access the app creates the schema and, if `users` is empty, seeds the two accounts from the `SEED_*` variables. Passwords are stored as salted scrypt hashes. Check `.env.local` for the actual local dev passwords. Seeding only happens once — changing `SEED_*` later does not update existing accounts.

Schema created automatically:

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
```

The local `todo_app` database was populated once from `newapp.clients` (614,300 rows). Fresh databases only get the empty table and indexes.

Databases created before auth existed are upgraded in place: `todos.user_id` is added and any legacy rows are assigned to the admin account.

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
- **Page gate:** `proxy.ts` redirects requests to `/`, `/admin`, `/clients`, and `/clients-service` to `/login` when the session cookie is absent (fast check only). Real validation happens on the server via `getCurrentUser` / `requireUser` / `requireAdmin`.
- **Authorization:** every todo query in `lib/todos.ts` requires `userId` and filters by `user_id`, so one account cannot read or mutate another's todos (API returns `404` for another user's todo id). `/admin`, `/clients`, and `/clients-service` require the `admin` role (`requireAdmin`); regular users are redirected to `/`.
- **Login errors:** generic `Invalid email or password.` for both unknown email and wrong password; unknown emails still pay one scrypt hash to reduce timing differences.
- **API:** every `/api/todos` endpoint requires the session cookie and returns `401 { "error": "Authentication required." }` otherwise.

There is no registration, password reset, or login rate limiting in this demo app.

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
| `npm run lint` | ESLint (`eslint-config-next`, core-web-vitals + TypeScript rules) |
| `npm run typecheck` | `tsc --noEmit` using TypeScript 7 (same as `npx tsc --noEmit`) |
| `npm test` | `vitest run` against the PostgreSQL test database |

## Pages

| Route | Access | Description |
| --- | --- | --- |
| `/login` | Public (signed-in visitors redirect to `/`) | Email/password form, inline error state |
| `/` | Any signed-in user | Navbar, add form, counts, filters, the user's todos, clear completed |
| `/admin` | Admin only | Two account cards with role, join date, and per-user todo counts |
| `/clients` | Admin only | Paginated, sortable, searchable client grid with inline create/edit, soft delete + undo, and status toggle |
| `/clients-service` | Admin only | Same client grid and forms backed by the Go clients webservice (hard delete, no undo) |

## Tests

`npm test` runs Vitest (`environment: "node"`). The test suite is server-side only — no browser or E2E suite is committed.

- `tests/validation.test.ts` — pure validators (`normalizeTitle`, `parseTodoId`, `isTodoFilter`, `normalizeEmail`)
- `tests/auth.test.ts` — seed accounts, scrypt hashing/verification, authentication, sessions, cookie parsing, user summaries
- `tests/todos.test.ts` — data layer against real PostgreSQL, including per-user isolation
- `tests/api-todos.test.ts` — route handlers invoked in-process with `Request` objects and a real session cookie, including `401` and cross-user `404` cases
- `tests/client-validation.test.ts` — client form validation, date rules, grid state parsing, and URL builders
- `tests/clients.test.ts` — client data layer against real PostgreSQL: pagination, sorting, filtering, CRUD, soft delete/restore, status updates
- `tests/clients-service.test.ts` — HTTP adapter against a local stub server: query parameters, pagination/client parsing, CRUD calls, error mapping, malformed responses, and request cancellation

The test database comes from `TEST_DATABASE_URL` (or `<DATABASE_URL database>_test`); its name must contain `test` or the runner refuses to use it. `tests/global-setup.ts` creates the test database through the `postgres` maintenance database if missing and drops `clients, todos, sessions, users` before each run, so schema creation and seed-account hashing are exercised from scratch. `SEED_*` variables from `.env.local` are passed into the test workers. Each test truncates `todos` and `sessions` (`RESTART IDENTITY`) while keeping the two seed users; client tests truncate `clients`.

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

## Project structure

```text
proxy.ts                       Cookie-presence redirect for /, /admin, /clients, and /clients-service
app/
  actions.ts                   Server Actions: login, logout, todo mutations (all revalidate)
  clients/actions.ts           Server Actions: client create/update/delete/restore/toggle
  clients/page.tsx             Admin-only clients page shell + Suspense boundary
  clients-service/actions.ts   Server Actions: client writes through the Go webservice
  clients-service/page.tsx     Admin-only service-backed clients page shell + Suspense boundary
  login/page.tsx               Login page (redirects signed-in visitors to /)
  admin/page.tsx               Admin-only accounts page
  api/todos/route.ts           GET, POST /api/todos (session required)
  api/todos/[id]/route.ts      GET, PATCH, DELETE /api/todos/[id] (session required)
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
  db.ts                        Lazy pg Pool singleton (server-only)
  http.ts                      JSON error and body-parsing helpers
  password.ts                  scrypt hashing/verification
  schema.ts                    Lazy schema creation, legacy migration, one-user/one-admin seeding
  theme.ts                     Theme storage key, Theme type, pre-paint init script
  todos.ts                     All todo SQL, scoped by userId (server-only)
  types.ts                     Shared domain types
  validation.ts                Pure validators and ValidationError
tests/                         Vitest suites, global setup, test DB helpers, server-only stub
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

`npx tsc` runs the native TypeScript **7.1.2** compiler. Because some tooling (typescript-eslint, Next's type checker) still imports the TypeScript 6 compiler API, the project follows the official side-by-side layout:

- `@typescript/native` is an npm alias for `typescript@^7.1.2` and supplies the `tsc` binary.
- `typescript` is an npm alias for `@typescript/typescript6@^6.0.2` and supplies the API plus `tsc6`.

Next.js 16.5.3 builds, lints, and type-checks cleanly with this arrangement.
