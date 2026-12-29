<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:project-notes -->

## Project notes (this repo, not managed by Next.js)

- **Stack:** Next.js 16.5.3 App Router (cacheComponents + Partial Prerendering), TypeScript 7.1.2, Tailwind CSS 4, PostgreSQL via `pg`, Vitest 5. No SQLite.
- **Read first when changing this app:** `.opencode/skills/learned/next16-postgres/SKILL.md` (project skill: rendering/Suspense rules, auth/session/proxy rules, per-user data scoping, API contract, TS 7 side-by-side aliases, test DB setup, Tailwind tokens, verification gate).
- **Authoritative framework docs:** `node_modules/next/dist/docs/` — this Next version differs from older releases (`params`/`searchParams` are Promises, `cacheComponents` replaces segment configs, `proxy.ts` replaces middleware).
- **Auth:** password login with scrypt hashes and DB-backed sessions (`todo_session` cookie). One user and one admin are seeded once from `SEED_*` in `.env.local` when `users` is empty. `/login` is public; `/` needs any session; `/admin`, `/clients`, and `/clients-service` need the `admin` role; every `/api/todos` endpoint needs a session and only touches the caller's todos. `proxy.ts` only checks cookie presence for pages. Local dev credentials are in `.env.local` (gitignored) — do not commit real secrets.
- **Database:** `.env.local` points at `todo_app` and `todo_app_test` on `localhost:5432`; never write to the unrelated `newapp` database directly (it was only the read-only source for `clients`; `/clients-service` intentionally talks to the Go webservice that owns it). Tables (`users`, `sessions`, `todos`, `clients`) are created lazily; legacy pre-auth todos are assigned to the admin. `todo_app.clients` holds the 614,300 rows copied from `newapp.clients` (soft-deleted via `deleted_at`). Do not truncate `users` outside tests' global setup.
- **Clients (`/clients`):** admin-only mirror of remix3test's `/admin/clients`: server-side paginated grid (`offset`, `sort`/`order`, `filter`, `status`, `editing`, `creating`, `flash`, `undo`), inline create/edit panel, soft delete + undo/restore, status toggle. Client SQL lives in `lib/clients.ts` (server-only); shared constants/validation/URL helpers in `lib/client-*.ts`; server actions in `app/clients/actions.ts`.
- **Clients service (`/clients-service`):** admin-only copy of `/clients` backed by the same Go clients webservice as remix3test's `/admin/clients-service` (`CLIENT_SERVICE_URL`, default `http://localhost:8080`; env in `.env.example`). Typed HTTP adapter in `lib/clients-service.ts` (server-only, 5s timeout, `GET/POST/PUT/DELETE /clients`); actions in `app/clients-service/actions.ts`; page + `components/clients-service-directory.tsx`. Grid offset converts to service page/page_size; `DELETE` is permanent (no undo/restore). Shared `ClientsGrid`/`ClientFormPanel`/`ClientRowActions` accept `basePath` and server-action props; `proxy.ts` gate and navbar link include `/clients-service`. The service adapter rethrows Next's `HANGING_PROMISE_REJECTION` prerender digest so cacheComponents can defer the fetch instead of showing an error.
- **Theme:** light/dark toggle in the navbar (`components/theme-toggle.tsx`), stored in `localStorage["todo-theme"]`, applied as `data-theme` on `<html>` by a synchronous inline script at the top of `<body>` (not `next/script`). Tokens in `app/globals.css` use `light-dark()` + `color-scheme`; Tailwind `dark:` is customized to `[data-theme="dark"]`. Without a stored choice the OS theme decides.
- **Checks:** `npm run lint`, `npx tsc --noEmit`, `npm test` (112 tests, 7 files), `npm run build`. The app build uses Turbopack; Vite is only used by Vitest.
- **Do not** replace the `typescript` alias with TS 7 directly — `typescript-eslint` needs the TS 6 API; `@typescript/native` supplies the TS 7 `tsc` binary.

<!-- END:project-notes -->
