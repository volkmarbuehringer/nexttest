# ADR-0001: Keep separate PostgreSQL and Go-service client directories

**Date**: 2026-12-30
**Status**: accepted
**Deciders**: Architecture review

## Context

The app exposes two admin-only client directories with nearly identical presentation:
`/clients` reads and writes the `todo_app.clients` PostgreSQL table (614,300 rows
copied from `newapp.clients`, soft-deleted via `deleted_at`), while
`/clients-service` delegates to the Go clients webservice that owns `newapp`
(`CLIENT_SERVICE_URL`, hard deletes). Sharing the grid/form components hides
the fact that the two routes have different owners and delete semantics, which
can confuse operators about which directory is authoritative.

## Decision

Keep the two client directories as independent feature surfaces and backends.
`/clients` remains the PostgreSQL-backed directory with soft delete, undo and
restore. `/clients-service` remains the typed HTTP client for the Go service
with hard deletes and no undo, and is authoritative for service-owned records.
Shared code stays limited to presentation and validation helpers; neither route
pretends to be a live mirror of the other. Document ownership and deletion
semantics in the UI/docs, and avoid adding new divergent behavior between them.

## Alternatives Considered

### Alternative 1: Consolidate on the Go clients webservice
- **Pros**: One source of truth, one delete semantics, fewer schemas and routes.
- **Cons**: Requires moving or proxying 600k+ rows, changing existing
  `/clients` contracts/tests, and coupling the app to the external service's
  availability and contract.
- **Why not**: High migration risk with no current product need; the service
  contract belongs to another codebase.

### Alternative 2: Consolidate on the PostgreSQL mirror
- **Pros**: Keeps all admin client work in one database and one code path.
- **Cons**: Duplicates or replaces the Go service's ownership and would require
  writing back to `newapp` (explicitly out of scope; direct writes to `newapp`
  are forbidden).
- **Why not**: The service owns its domain and its API is the supported boundary.

### Alternative 3: Make `/clients` a read-only cache of the webservice
- **Pros**: Reduces divergent write paths and keeps 600k-row reads fast.
- **Cons**: Adds synchronization/refresh machinery, invalidates existing
  soft-delete/undo behavior, and still needs an owner for the cached copy.
- **Why not**: Not justified until a real synchronization requirement exists.

## Consequences

### Positive
- Existing `/clients` and `/clients-service` contracts, tests, and parity work
  stay intact.
- Clear boundary: PostgreSQL route owns its table; service route owns HTTP.

### Negative
- Two routes look similar but differ on delete/undo behavior.
- Operators must know which directory is authoritative for a given record.

### Risks
- **Ownership confusion**: Mitigate with UI copy and these docs; revisit if the
  Go service is retired or if operators need a single merged directory.
- **Data drift**: The PostgreSQL copy is not continuously synchronized with
  `newapp.clients`; treat it as its own dataset unless a sync feature is
  explicitly requested.
