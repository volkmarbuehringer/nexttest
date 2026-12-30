# ADR-0002: Store each list as a single JSONB document with whole-document concurrency

**Date**: 2026-12-30
**Status**: accepted
**Deciders**: Architecture review

## Context

The `/lists` workspace mirrors remix3test's `lists` table: one row per list,
with items in a JSONB `list` document (nested list snapshots up to depth 5,
item metadata such as priority/due/tags). Edits autosave with an `If-Match`
precondition against `updated_at`; multi-list transfers run in one transaction
with deterministic row locks. This makes reads and writes simple, but lists
grow as whole-document payloads, any overlapping edit produces a `409`, and
search/summary counts evaluate `jsonb_array_elements` (trigram indexes cover
only `title` and `description`).

## Decision

Keep one JSONB `list` document per row and keep whole-document optimistic
concurrency (`If-Match`/409) for now. Multi-list transfers continue to use the
existing transactional row-lock helpers. Do not normalize items until concrete
evidence (measured conflicts, payload latency, search cost, or item-level
multi-user editing) justifies the migration. Keep pure list helpers and tests
(`lib/list-json.ts`, `lib/list-validation.ts`, `lib/lists-state.ts`) separate
from SQL so a future storage change stays contained.

## Alternatives Considered

### Alternative 1: Normalized `list_items` table with per-item versions
- **Pros**: Smaller per-edit payloads, item-level concurrency, indexed item
  search, easier per-item audit/query.
- **Cons**: Joins on every read, migrations and backfill, more complex nested
  ordering/depth invariants, changes to API payloads/store assumptions.
- **Why not**: Current list sizes and single-user/small-team editing do not
  justify the migration cost yet.

### Alternative 2: Operation log / CRDT for item-level collaboration
- **Pros**: Merges concurrent edits without whole-list conflicts.
- **Cons**: Large implementation and test surface, harder conflict semantics
  for reorder/nested lists, offline sync requirements not yet present.
- **Why not**: Explicit non-goal for the current workspace.

## Consequences

### Positive
- Atomic whole-list reads/writes and straightforward ETag semantics.
- Flexible nested item shape and metadata without join complexity.
- Existing wire contract and fake-driven store tests remain valid.

### Negative
- Whole-document saves can conflict on any overlapping edit; payloads grow
  with list size.
- Sidebar search/counts scan JSONB arrays; only title/description use trigram
  indexes.
- Per-item concurrent editing is not supported.

### Risks
- **Large documents**: Mitigate with server-side item-count/payload caps when
  measured payloads or latency become a concern.
- **Search cost**: Add an expression index for item-label search if list volume
  warrants it.
- **Migration trigger**: Revisit this ADR if conflict rates, payload latency,
  or a multi-user item-level editing requirement crosses an agreed threshold.
