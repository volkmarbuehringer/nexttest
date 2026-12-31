# Server layering: transport → service → repository

The app keeps request handling thin and predictable. New features should follow
these layers; existing files can move incrementally, one feature at a time.

## Layers

1. **Transport** — `app/api/**/route.ts`, `app/**/actions.ts`, and shared
   transport helpers (`lib/http.ts`, `lib/list-http.ts`, `lib/list-route.ts`).
   - Authenticate the request (`getUserFromRequest`, `requireListRequestAuth`).
   - Enforce same-origin checks on mutations (`isSameOriginRequest`).
   - Parse route ids, JSON bodies, and `If-Match` preconditions.
   - Translate service results to HTTP statuses, JSON shapes, `ETag`, and
     `Location` headers; map errors with `apiErrorResponse` (which rethrows
     Next's `NEXT_PRERENDER_INTERRUPTED` so cacheComponents can bail out).
   - All `/api/lists/**` mutations go through `handleListMutation`
     (`lib/list-route.ts`); reads use `listSummariesGet` / `handleListRead`.
     No SQL or transaction logic lives in route files.

2. **Service** — `lib/lists.ts`, `lib/list-transfers.ts`, `lib/todos.ts`,
   `lib/clients.ts`, `lib/clients-service.ts`, `lib/auth.ts`, and feature
   modules as they are extracted.
   - Apply authorization scope (`scopeUserIdFor`), business invariants, and
     ownership rules.
   - Orchestrate optimistic concurrency (`expectedUpdatedAt`, conflicts),
     transactional multi-row operations, and external service calls.
   - Return typed result unions/rows; never construct HTTP responses.

3. **Repository** — `lib/db.ts` (pool/`withTransaction`) and SQL-focused
   helpers such as `lib/list-row.ts` (row mapping, owner predicates,
   deterministic `FOR UPDATE` locking).
   - Parameterized SQL only; dynamic clauses use fixed literal fragments.
   - Keep row parsing/locking helpers close to the SQL they serve.

4. **Shared pure helpers** — `lib/list-types.ts`, `lib/list-json.ts`,
   `lib/list-validation.ts`, `lib/list-params.ts`, `lib/lists-state.ts`,
   `lib/client-*.ts`, `lib/validation.ts`, etc.
   - No database/network imports; safe for server components, client
     components, and tests.

## Boundaries and conventions

- Server-only modules import `"server-only"`; client components only import
  pure modules (never `lib/db.ts`, `lib/auth.ts`, `lib/lists.ts`, etc.).
- List API mutations preserve response contracts and validation order:
  auth → origin → route id → JSON body → domain field validation → `If-Match`
  → service call. `handleListMutation` centralizes the first four and supplies
  `If-Match` readers so handlers keep field-validation order.
- New feature work should add transport adapters only to `app/api/**` or
  `actions.ts`; move business rules into the service layer and SQL into
  repository helpers rather than growing route handlers.
- Feature directories (`features/<name>/service.ts`, `repository.ts`,
  `validation.ts`) are the target shape when a module grows; migrate existing
  files opportunistically without a big-bang rewrite.

## Current map

| Feature | Transport | Service | Repository / data helpers |
| --- | --- | --- | --- |
| Todos | `app/api/todos/**`, `app/actions.ts` | `lib/todos.ts` | `lib/db.ts` |
| Lists | `app/api/lists/**`, `app/lists/actions.ts` | `lib/lists.ts`, `lib/list-transfers.ts` | `lib/list-row.ts`, `lib/db.ts` |
| Clients (DB) | `app/clients/actions.ts`, `app/clients/page.tsx` | `lib/clients.ts` | `lib/db.ts` |
| Clients (service) | `app/clients-service/actions.ts`, `app/clients-service/page.tsx` | `lib/clients-service.ts` | external HTTP |
| Uploads | `app/admin/upload/page.tsx`, `app/admin/upload/actions.ts`, `app/api/admin/uploads/**` | `lib/uploads.ts`, `lib/upload-http.ts` | `lib/db.ts`, `lib/upload-validation.ts`, `lib/upload-params.ts`, `db/migrations/0003_uploads.sql` + `0004_upload_search_indexes.sql` |
| Auth | `app/login/page.tsx`, `app/actions.ts`, `proxy.ts` | `lib/auth.ts` | `lib/db.ts` |
