---
name: next16-postgres
description: "Use when building, fixing, or extending this Next.js 16 + TypeScript 7 + PostgreSQL todo app with password auth. Covers App Router under cacheComponents/Partial Prerendering (async searchParams/params, Suspense, proxy.ts), session auth (scrypt, hashed session cookies, requireUser/requireAdmin, per-user scoping, admin-only page), Server Actions vs client components, REST route handlers, the pg data layer, validation/error contracts, Vitest + PostgreSQL test DB setup, Tailwind v4 tokens, and the TypeScript 7 side-by-side aliases."
user-invocable: false
metadata:
  origin: project
---

# Next.js 16 + TypeScript 7 + PostgreSQL Todo App (with Auth)

Project-specific deltas and traps learned while building this app. Framework behavior changes between versions: **read `node_modules/next/dist/docs/` before relying on memory**, especially `app/api-reference/config/next-config-js/cacheComponents.md`, `app/guides/authentication-with-cache-components.md`, `app/api-reference/file-conventions/proxy.md`, `app/getting-started/mutating-data.md`, `app/getting-started/route-handlers.md`, and `app/guides/forms.md`. `README.md` documents the public contract (accounts, API, scripts, schema).

## Stack and layout

- Next.js 16.5.3 App Router, React 19.3, Tailwind CSS 4 (`@tailwindcss/turbopack`), `pg` 8, Vitest 5, Node 26. No `src/` dir; `@/*` maps to the repo root.
- `next.config.ts` keeps the scaffold's `cacheComponents: true` and `partialPrefetching: true`. Do not remove them; code is written for them.
- **Auth backend:** `lib/password.ts` (scrypt), `lib/auth-constants.ts` (cookie name/TTL, proxy-safe), `lib/schema.ts` (lazy DDL + seed + legacy migration), `lib/auth.ts` (login, sessions, cookies, `requireUser`/`requireAdmin`, admin summaries). All four are `server-only` except `auth-constants.ts`.
- **Todo backend:** `lib/todos.ts` (all todo SQL, scoped by `userId`, `server-only`), `lib/db.ts` (Pool singleton), `lib/validation.ts` (pure), `lib/http.ts` (JSON helpers), `app/actions.ts` (`"use server"`), `app/api/todos/**` (REST).
- **Clients backend:** `lib/clients.ts` (all client SQL: paginated list/sort/filter, CRUD, soft delete/restore, status updates, `server-only`), `lib/client-constants.ts` + `lib/client-validation.ts` + `lib/client-params.ts` (pure shared), `app/clients/actions.ts` (`"use server"`), `app/clients/page.tsx` + `components/clients-directory.tsx` (async server component) + `clients-grid.tsx` + `client-form-panel.tsx` (client `useActionState`) + `client-undo-notice.tsx` (client). Admin-only; `todo_app.clients` holds the 614,300 rows copied from `newapp.clients`.
- Shared types/constants for client + server live in `lib/types.ts`, `lib/action-state.ts`, `lib/auth-constants.ts`, `lib/validation.ts`, `lib/client-constants.ts`, `lib/client-validation.ts`, `lib/client-params.ts`. Client components must never import values from `lib/todos.ts`, `lib/clients.ts`, `lib/db.ts`, `lib/auth.ts`, `lib/schema.ts`, or `lib/password.ts`.
- **Routing/UI:** `proxy.ts` (cookie-presence gate for `/`, `/admin`, `/clients`), `app/layout.tsx` (inline theme-init script + Suspense-wrapped `Navbar`), `app/page.tsx` (static shell + add form + Suspense board), `app/login/page.tsx` + `components/login-form.tsx`, `app/admin/page.tsx` + `components/admin-panel.tsx`, `app/clients/page.tsx` (admin-only clients grid/panel/undo), `components/todo-board.tsx` (async Server Component), `add-todo-form.tsx` (client, `useActionState`), `todo-item.tsx` + `clear-completed-button.tsx` (client, `useTransition`), `filter-tabs.tsx`, `todo-skeleton.tsx`, `navbar.tsx`, `theme-toggle.tsx` (client, no React state), `icons.tsx`, plus `lib/theme.ts` (storage key + init script, safe for client/server).

## Rendering model (cacheComponents)

- Build output should be `◐ /`, `◐ /login`, `◐ /admin`, `◐ /clients`, `ƒ /api/todos`, `ƒ /api/todos/[id]`, plus `ƒ Proxy (Middleware)`. All four pages are Partial Prerenders: static shell + streamed dynamic content.
- Anything reading runtime data (`searchParams`, `cookies()`, DB, `new Date()` at render) on a page must sit **inside `<Suspense>`** or the build fails/blocks. Boundaries already in place: `Navbar` (layout), `TodoBoard` (home), `LoginGate` (login), `AdminPanel` (admin).
- `AddTodoForm` stays in `app/page.tsx` **outside** Suspense so filter navigation/revalidation does not unmount it. With a stale/invalid cookie, the home shell streams first and `TodoBoard`'s `requireUser()` triggers a streamed redirect; no todo data is fetched before auth. With no cookie at all, `proxy.ts` returns a real 307 to `/login`.
- Do not add `export const dynamic`, `revalidate`, or `runtime` segment configs; they error with cacheComponents.
- API GET handlers are dynamic via `request.url` (list) or awaited `params` (`[id]`). Do not call `connection()` in handlers: tests invoke them directly outside a Next request store.
- Next 16 keeps recently visited routes mounted but hidden via React `<Activity>`. In Playwright, target `main:visible` (hidden previous routes remain in the DOM). This is expected, not duplicate rendering.

## Authentication & authorization

- **Schema** (`lib/schema.ts`, inside one transaction with `pg_advisory_xact_lock`): `users(id identity, email unique, password_hash, role CHECK ('user','admin'), created_at)`, `sessions(token_hash PK, user_id FK CASCADE, expires_at, created_at)`, `todos(..., user_id NOT NULL FK users CASCADE, ...)`, `clients(id serial PK, name, email unique, role, status, registered bigint, deleted_at bigint)` plus indexes on `sessions(user_id)`, `todos(user_id, created_at DESC, id DESC)`, and partial active-client indexes. `ensureSchema()` is a single process-wide promise that resets on failure.
- **Legacy migration:** after creating tables, `ALTER TABLE todos ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE`, seed users, `UPDATE todos SET user_id = <admin id> WHERE user_id IS NULL`, then `ALTER COLUMN user_id SET NOT NULL`. Fresh DBs include the final shape; old DBs get legacy todos assigned to the admin. Do not drop/recreate tables in app code.
- **Seed accounts:** exactly one user + one admin, created only when `users` is empty, from `SEED_USER_EMAIL`, `SEED_USER_PASSWORD`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` (passwords ≥ 8 chars, emails differ). If users already exist, env is not needed. No registration route. Local dev values live in `.env.local` (gitignored); `.env.example` has placeholders. Never commit real seed passwords.
- **Passwords** (`lib/password.ts`): Node `crypto.scrypt` (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte key), stored as `scrypt$N$r$p$saltHex$hashHex`; verify parses params and uses `timingSafeEqual`; malformed hashes return `false`. `authenticateUser` lowercases/trims email via `normalizeEmail`, rejects empty or >200-char passwords, and for unknown emails still runs one `hashPassword` call to reduce timing leakage. Generic error for bad credentials: `Invalid email or password.`
- **Sessions** (`lib/auth.ts`): raw token = 32 random bytes base64url; only SHA-256 hex is stored in `sessions.token_hash`; 7-day expiry (`SESSION_TTL_MS`); expired rows are cleaned on `createSession`; `getSessionUser` joins `users` and checks `expires_at > now()`. `destroySession` deletes by token hash.
- **Cookie:** name `todo_session` (`lib/auth-constants.ts`), `httpOnly`, `sameSite: "lax"`, `path: "/"`, `expires` = session expiry. `secure` comes from `AUTH_COOKIE_SECURE` (`"true"`/`"false"`) or defaults to `NODE_ENV === "production"`. `.env.local` sets `AUTH_COOKIE_SECURE=false` so local `npm start` smoke over http (curl/Playwright) keeps the cookie. `startSession` / `endSession` use `cookies()` and may only run in Server Actions/Route Handlers. `endSession` clears the cookie in `finally` even if DB deletion fails.
- **Page auth:** `getCurrentUser` = `React.cache()` wrapper around `cookies()` + `getSessionUser` (memoized per request, never `use cache`). `requireUser()` redirects to `/login`; `requireAdmin()` calls `requireUser()` and redirects non-admins to `/`. Use `requireUser()` at the top of `TodoBoard`, inside every todo Server Action, and `requireAdmin()` inside `AdminPanel` **before** any data fetch.
- **API auth:** handlers call `getUserFromRequest(request)` which parses the `Cookie` header itself (`getSessionTokenFromRequest`) instead of `cookies()` — this keeps handlers testable in-process. Auth check is first inside `try`, returns `401 { error: "Authentication required." }` for missing/invalid/expired cookies, even before body or filter validation. DB errors map to JSON 500 via `apiErrorResponse`.
- **Per-user scoping:** every function in `lib/todos.ts` takes `userId` as its first argument and filters `WHERE user_id = $n` (get/update/delete use `WHERE id = $x AND user_id = $y`). Another user's todo id behaves as missing: `null`/`false` in the data layer, `404 Todo not found.` in the API, friendly error in actions. Admin has no special todo access; `/admin` only summarizes accounts.
- **Proxy** (`proxy.ts`): exports `proxy(request: NextRequest)` + `config.matcher = ["/", "/admin", "/admin/:path*", "/clients", "/clients/:path*"]`. Only checks presence of `todo_session` cookie; missing → `NextResponse.redirect(new URL("/login", request.url))` (307). It does NOT protect `/api/**` (API returns 401 JSON) and does not validate sessions. Do not import DB/server-only modules into `proxy.ts`; only `lib/auth-constants.ts`.
- **Login/logout actions:** `loginAction` (in `app/actions.ts`) validates non-empty fields, calls `authenticateUser` + `startSession` inside `try`, then **outside** `try` calls `revalidatePath("/", "layout")` and `redirect("/")` (never swallow `NEXT_REDIRECT`). Failure state preserves email (`defaultValue={state.email}`), password clears. `logoutAction` calls `endSession()` (errors logged), `revalidatePath("/", "layout")`, `redirect("/login")`; Navbar uses a plain `<form action={logoutAction}>` button (works without JS).
- `app/login/page.tsx` wraps `LoginGate` in Suspense; `LoginGate` calls `getCurrentUser()` and redirects signed-in visitors to `/`. Navbar shows: brand, `Todos`, `Admin` (admin only), email (hidden under `sm`), role badge, `Log out`; logged-out shows brand + `Log in`. Navbar is inside `<Suspense fallback={<NavbarFallback />}>` in `app/layout.tsx` because it reads cookies.
- **Not implemented:** sign-up, password reset/change, login rate limiting, "remember me". Mention before claiming they exist.

## Next 16 conventions

- `params` and `searchParams` are **Promises**. Page: `PageProps<"/">`; layout: `LayoutProps<"/">`. Route handlers use a local `interface RouteContext { params: Promise<{ id: string }> }` so tests can pass `{ params: Promise.resolve({ id }) }`.
- After adding/changing routes run `npx next typegen` (or build/dev) to regenerate global `PageProps`/`Routes` types. `npx tsc --noEmit` needs those generated types (they live in `.next/types`).
- `"use server"` files may export **only async functions**. Put state types/constants (`INITIAL_CREATE_STATE`, `INITIAL_LOGIN_STATE`, `ActionResult`, `LoginState`) in `lib/action-state.ts`.
- `revalidateTodoViews()` in `app/actions.ts` calls `revalidatePath("/")` and `revalidatePath("/admin")`; todo actions call it on every valid-id outcome (including missing-record results) so stale rows disappear. Login/logout call `revalidatePath("/", "layout")`.
- `useActionState` forms (add todo, login): uncontrolled inputs with `defaultValue={state.title}` / `defaultValue={state.email}`; React 19 resets the form after the action, clearing on success and restoring raw submitted values on error.
- Filter tabs use `<Link scroll={false}>`; page treats unknown/array filters as `all`, API returns `400`. Counts are totals for the signed-in user, not just visible rows.

## Data layer and API contract

- `lib/todos.ts` exports `listTodos(userId, filter)`, `getTodoCounts(userId)`, `getTodo(userId, id)`, `createTodo(userId, title)`, `updateTodo(userId, id, patch)`, `deleteTodo(userId, id)`, `clearCompleted(userId)`. Add new todo SQL here only; keep it parameterized.
- Dynamic SQL is built only from fixed literals (`FILTER_CLAUSES`, `UpdateField.column`, assignment placeholders); values always via `$n`. `created_at` arrives as JS `Date`; map to ISO in `toTodo`. Counts cast `COUNT(*)::int` (pg returns numbers, not bigint strings). Use `type` aliases (not `interface`) for pg row generic arguments so they satisfy `QueryResultRow`.
- Title validation (`normalizeTitle`): trim → non-empty → ≤200 chars. Exact messages asserted in tests: `Title is required.` (non-string), `Title cannot be empty.`, `Title must be 200 characters or fewer.`
- `parseTodoId` accepts positive int32 (`1..2147483647`) as number or strict decimal string (no leading zeros/exponent). `normalizeEmail` trims/lowercases, max 254 chars, simple `x@y.z` shape, returns `null` when invalid.
- API shapes: `GET /api/todos?filter=` → `200 { todos, counts }`; `POST` `{ title }` → `201 { todo }`; `GET [id]` → `200 { todo }`; `PATCH [id]` `{ title?, completed? }` → `200 { todo }`; `DELETE [id]` → `204` empty; errors → `{ error: string }`. Ordering is `created_at DESC, id DESC`. All endpoints: `401` without a valid session.
- `PATCH` checks `Object.hasOwn` for `title`/`completed`, requires at least one, type-checks (`Title must be a string.`, `Completed must be true or false.`), builds `patch` immutably; `updateTodo` re-validates (blank/long title → 400). Unknown fields are ignored. `POST` missing/non-string title → `Title is required.` `PATCH` checks id before parsing the body.
- `lib/http.ts`: `readJsonObject` returns 400 for malformed JSON or non-object/array bodies; `apiErrorResponse` maps `ValidationError` → 400 and logs other errors (`console.error`), returning generic 500. The UI never calls the REST API; UI and API share `lib/todos.ts`.

## TypeScript 7 tooling

- `npx tsc --version` must report **7.x** (currently 7.1.2). `package.json` uses official side-by-side aliases:
  - `"@typescript/native": "npm:typescript@^7.1.2"` → provides the native `tsc` binary.
  - `"typescript": "npm:@typescript/typescript6@^6.0.2"` → provides the compiler API + `tsc6` for typescript-eslint and Next's type checker.
- Do not replace `typescript` with 7.x directly: `npm run lint` fails with `typescript-eslint does not support TS 7.0`. Keep both aliases.
- No `any`; use `unknown` + guards. `ValidationError` is shared from `lib/validation.ts`.

## Tests and database

- `npm test` = Vitest node environment, **server-side only** (no committed browser/E2E suite): 6 files, 101 tests — `tests/validation.test.ts`, `tests/auth.test.ts`, `tests/todos.test.ts`, `tests/api-todos.test.ts`, `tests/client-validation.test.ts`, `tests/clients.test.ts`.
- `vitest.config.ts`: `@` alias, `server-only` → `tests/stubs/server-only.ts`, `fileParallelism: false`, `globalSetup: ["./tests/global-setup.ts"]`, `test.env = { DATABASE_URL: getTestDatabaseUrl(), ...getSeedEnv() }`. Seed env must be passed explicitly because schema seeding runs inside test workers.
- `tests/db-utils.ts` loads `.env.local` via `process.loadEnvFile`; resolves `TEST_DATABASE_URL` or `<DATABASE_URL db>_test`; `assertSafeTestDatabaseName` requires "test" in the name. `getSeedEnv()` demands the four `SEED_*` vars.
- `tests/global-setup.ts` connects to maintenance DB `postgres` with the same credentials to create the test DB if missing, then runs `DROP TABLE IF EXISTS clients, todos, sessions, users CASCADE` so schema creation, seeding, and migration paths run fresh each test run.
- `tests/helpers/database.ts`: `resetTodosTable()` calls `ensureSchema()` then `TRUNCATE todos, sessions RESTART IDENTITY` (**keeps the two seed users** — never truncate `users`, because the cached `schemaPromise` will not reseed). `resetClientsTable()` truncates `clients` and restarts its sequence. `getSeededUser("user"|"admin")`, `createSessionCookie(userId)` (returns `todo_session=<raw token>`), `closeTestPool()` (call in `afterAll` or Vitest may hang).
- API tests send `Cookie: <session cookie>` headers; helpers `jsonRequest/rawRequest/getRequest/deleteRequest(url, ..., cookie)` build `Request`s. Unauthenticated tests expect 401; isolation tests use both user and admin actors and expect 404 across accounts.
- Local env: `.env.local` (gitignored) has `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/todo_app`, `TEST_DATABASE_URL=.../todo_app_test`, four `SEED_*` vars, `AUTH_COOKIE_SECURE=false`. `.env.example` is committed. **Never write to database `newapp`** (belongs to `~/remix3test`; it was only the read-only source for `todo_app.clients`).
- Vite prints a non-failing warning that `vitest.config.ts`/`tests/db-utils.ts` use ESM in a CJS-loaded file; tests still pass. Don't add `"type": "module"` just for this.
- Browser/curl smoke tests are manual (ad-hoc Playwright from npx cache + `curl` against `PORT=xxxx npm start`), not committed. For curl API smoke, create a session by inserting `sha256(raw token)` into `sessions` for the seeded user (token hashing is plain SHA-256 hex) or reuse a cookie from Playwright.

## Styling, theme toggle and accessibility (Tailwind v4)

- Tokens live in `app/globals.css` using `light-dark(lightValue, darkValue)` under `:root { color-scheme: light dark; }`, mapped by `@theme inline` to `--color-*` (`bg-surface`, `bg-surface-muted`, `text-muted`, `text-accent`, `border-border`, `text-danger`, `bg-danger-surface`, `text-success`, `outline-ring`). Add new colors as `light-dark(light, dark)`; do not reintroduce `@media (prefers-color-scheme: dark)` token blocks.
- **Theme switching:** `:root[data-theme="light"] { color-scheme: light; }` and `:root[data-theme="dark"] { color-scheme: dark; }` pin an explicit choice; with no `data-theme` and no JS, `color-scheme: light dark` + `light-dark()` still follow the OS.
- **No-flash init:** `THEME_INIT_SCRIPT` in `lib/theme.ts` is rendered as a plain inline `<script dangerouslySetInnerHTML>` at the top of `<body>` in `app/layout.tsx`, before Navbar/content; `<html suppressHydrationWarning>` is set. It reads `localStorage["todo-theme"]` (only `"light"`/`"dark"` are valid), otherwise resolves `prefers-color-scheme`, then sets `document.documentElement.dataset.theme`. Do **not** use `next/script` `beforeInteractive` for this: it emits a `self.__next_s.push(...)` queue entry in the body instead of a synchronous inline script and can run after first paint. If the inline script is missing, check the built HTML has the synchronous `<script>(function(){var t=null...` before `<header`.
- **Toggle:** `components/theme-toggle.tsx` (client, rendered in Navbar for both logged-in and logged-out states) has no React state. On click it reads `document.documentElement.dataset.theme` (defaults to light), flips it, and writes `localStorage["todo-theme"]` in a try/catch. Icon + accessible name swap purely via CSS using `@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));`: Moon = `dark:hidden` ("Switch to dark mode"), Sun = `hidden dark:block` ("Switch to light mode"), wrapped in nested spans inside an outer `sr-only` span (hidden spans are excluded from the accessible name). Don't switch to `aria-label` in JS state — it would mismatch during hydration.
- Theme transitions use `transition-colors`; in Playwright screenshots wait ~250–350ms after toggling before asserting computed colors/screenshot, otherwise colors are captured mid-transition (page background flips instantly while cards/inputs animate).
- Global `:focus-visible` outline lives in `@layer base`; don't remove it.
- Keep hit targets ≥44px (`size-11`, `min-h-11`), labels tied to inputs (`htmlFor`/`id`), `aria-label` on icon-only buttons and checkboxes (checkbox label flips `Mark "X" as completed|active`), `aria-current="page"` on active filter, `role="alert"` on errors, `aria-invalid`/`aria-describedby` on invalid inputs, `sr-only` labels for edit input/skeletons, motion-safe animations, `tabular-nums` counts.
- Navbar: brand link (accessible name "Todos."), `nav aria-label="Main"`, email hidden below `sm` (role badge remains), role-gated Admin link, logout `<form>` button, and `ThemeToggle` as the last item in the right-hand group (nav + toggle). NavbarFallback mirrors the toggle with a `size-10` skeleton square. Login/Admin pages use the same card/token styles and max-w-md/2xl layouts.
- Format dates deterministically in UTC (`Intl.DateTimeFormat(..., { timeZone: "UTC" })`) to avoid SSR/client hydration mismatches.

## Verification gate

Run before calling work done:

```bash
npm run lint          # eslint-config-next + TS rules
npx tsc --noEmit      # TypeScript 7 native compiler
npm test              # 101 tests, 6 files (Postgres test DB + SEED_* env required)
npm run build         # Turbopack build; not Vite (Vite is only Vitest's runner)
```

Production smoke: `PORT=4322 npm start` (loads `.env.local`), verify unauthenticated `GET /` → 307 `/login`, `GET /api/todos` → 401, login/logout/admin flows via Playwright or manual browser, and API create→list→patch→delete with `Cookie: todo_session=...`. After smoke, remove test todos (`title IN (...)`) and `DELETE FROM sessions`; preserve seeded users and real data.
