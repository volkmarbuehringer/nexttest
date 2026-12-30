# Code Deletion Log

## [2026-12-30] Refactor Session 2

### Unused Exports Removed (unexported internal-only symbols)
- `lib/http.ts`: `ParsedJsonBody`
- `lib/validation.ts`: none (added shared `isPlausibleEmail`)
- `lib/client-validation.ts`: `ClientCreateData`, `ClientUpdateData`, `ClientValidationResult`
- `lib/client-params.ts`: `GridStateFormEntry`
- `lib/client-constants.ts`: `isClientSortColumn` (now module-local; consumers use `normalizeClientSort`)
- `lib/clients.ts`: `ListClientsOptions`, `RestoreClientResult`; removed dead re-exports of `Client`, `ClientListResult`, `ClientFormInput`
- `lib/clients-service.ts`: `ServiceClientListOptions`
- `lib/list-validation.ts`: `ParseResult`
- `lib/list-http.ts`: `AuthResult`, `ParsedIfMatch`
- `lib/lists-state.ts`: `StatusCounts`; removed dead re-exports of `ItemPriority` and `ListItem` (test imports `ListItem` from `@/lib/list-types`)
- `lib/lists-store.ts`: `ListsItemUndo`, `TargetPickerPurpose`, `ListsStoreOptions`
- `lib/lists-menu.ts`: `MenuSearchValue`
- `lib/lists-motion.ts`: `AnimatableElement`
- `lib/lists.ts`: `PatchListResult`, `SoftDeletedList`, `RestoreListResult`
- `lib/list-transfers.ts`: `MergeResult`, `CopyItemsResult`, `InsertListResult`, `MoveResult`, `MoveItemsResult`
- `components/lists/lists-item-row.tsx`: `ListsItemRowProps`
- `components/lists/lists-nested-list.tsx`: `ListsNestedListProps`
- `lib/todos.ts`: removed dead re-exports of `Todo`, `TodoCounts`, `TodoFilter`, `UpdateTodoPatch`, and `ValidationError`; route imports `UpdateTodoPatch` from `@/lib/types` and test imports `ValidationError` from `@/lib/validation`

### Unused Declarations Removed
- `lib/lists-store.ts`: `retrySidebar()` method (no references in app, components, or tests)

### Duplicate Code Consolidated
- `lib/date-format.ts` (new): shared `formatShortDate()` replacing three identical `Intl.DateTimeFormat` instances in `components/todo-item.tsx`, `components/admin-panel.tsx`, and `components/clients-grid.tsx`.
- `lib/action-state.ts`: added `GENERIC_ACTION_ERROR`; removed `GENERIC_CLIENT_ACTION_ERROR` (`lib/client-action-helpers.ts`) and local `GENERIC_ERROR` (`app/actions.ts`); `components/todo-item.tsx` and `components/clear-completed-button.tsx` reuse it.
- `lib/http.ts`: shared `AUTH_REQUIRED_ERROR` reused by `lib/list-http.ts` and both todo API routes.
- `lib/validation.ts`: shared `isPlausibleEmail()` reused by `normalizeEmail()` and `lib/client-validation.ts`.
- `lib/client-constants.ts`: added `normalizeClientSort()` / `normalizeClientOrder()`; reused by `lib/client-params.ts` and `lib/clients.ts`.
- `lib/list-types.ts`: added `listLabel()` and reused across `lib/lists-store.ts`, `lib/list-transfers.ts`, `lib/lists.ts`, `lib/lists-autocomplete.ts`, `components/lists/lists-sidebar.tsx`, `components/lists/lists-target-picker.tsx`, and `components/lists/lists-undo-notice.tsx`.
- `lib/list-types.ts`: shared `ListItemFields` base for `ListItem` / `ListItemInput`; `ListStateInput` is now an alias of `ListPatchInput`.
- `lib/client-validation.ts`: removed duplicate `NormalizedClientFields`; `parseClientFields()` returns `ClientUpdateData`.
- `lib/clients-service.ts`: `ServiceClient` extends `ServiceClientInput` instead of repeating fields.
- `lib/list-validation.ts`: shared `readListInputFields()` for create/patch validation.
- `lib/list-row.ts`: added `listOwnerScope()` and `lockListRow()`; reused by `lockListRows()` and `lib/lists.ts` (`getListById`, `patchList`, `getDeletedListInfoById`, `softDeleteList`, `restoreList`, `copyList`). Added `toSoftDeletedList()` in `lib/lists.ts`.
- `lib/list-json.ts`: shared `textItemWithId()` for `cloneItemWithFreshId()` and `normalizeListItems()`.
- `lib/lists-api.ts`: shared `readTransferStatus()` for insert/copy/move/move-items/merge response handling.
- `lib/schema.ts`: `migrateSchema()` now uses `withTransaction()` instead of duplicating BEGIN/COMMIT/ROLLBACK/release handling.
- `lib/list-http.ts`: shared `listStateJson()` for `listStateResponse()` and `listConflictResponse()`.
- `lib/lists-store.ts` / `components/lists/lists-editor.tsx`: pass `snapshot.view` directly to `buildVisibleItems()` instead of copying all six fields.

### Impact
- Files modified: 41
- Files added: 1 (`lib/date-format.ts`)
- Net lines removed: ~116 (318 insertions / 449 deletions in modified files plus the new formatter module)
- Duplicated type declarations, SQL scoping/locking helpers, date formatters, label fallbacks, error constants, and API response handling consolidated

### Testing
- `npm run lint` — passes
- `npx tsc --noEmit` — passes
- `npm test` — 348 tests passed (17 files)
- `npm run build` — succeeds (12 static pages generated)
- `npx knip@6.59.0` — only `tests/stubs/server-only.ts` remains reported as an unused file (false positive for the Vitest `server-only` alias)
- `npx ts-prune` — no remaining "used in module" exports

### Remaining (manual review needed)
- `tests/stubs/server-only.ts` — retain (Vitest `server-only` alias).
- `lib/lists.ts:getAllLists`, `lib/lists-state.ts:toggleDoneAt`, and `lib/lists-url.ts:buildListsHrefAfterDelete`/`buildListsHrefAfterRestore` are referenced only by tests; retained conservatively because they are tested public helpers.
- `lib/lists-store.ts:setSidebarSort`/`setSidebarSize`/`clearSidebarFilter` are exercised by tests while the UI calls `applySidebarQuery`; retained conservatively as store API surface.
- `@tailwindcss/turbopack`, `tailwindcss`, and `typescript` devDependencies — retain (config/CSS/toolchain references not detected by `depcheck`).

## [2026-12-30] Refactor Session

### Unused Dependencies Removed
- None. `depcheck` flagged `@tailwindcss/turbopack`, `tailwindcss`, and `typescript`, but all three are required: the first is referenced by `next.config.ts`, Tailwind is imported by `app/globals.css`, and TypeScript is the compiler alias used by Next/tsc.

### Unused Files Deleted
- `public/file.svg`, `public/globe.svg`, `public/next.svg`, `public/vercel.svg`, `public/window.svg` — unused create-next-app scaffold assets with no references; removed 3,314 bytes of static files.

### Duplicate Code Consolidated
- `escapeLikePattern()` in `lib/clients.ts` + `lib/list-params.ts` -> `lib/sql.ts` (single shared SQL LIKE escaping helper; updated test import).
- `parseTodoId()`, `parseClientId()`, and `parsePositiveListId()` duplicated positive PostgreSQL id parsing -> shared `parsePositiveIntegerId()` in `lib/validation.ts`; existing exported helper names remain as thin wrappers.
- Literal checks in `isItemPriority()` / `isSidebarSort()` -> reuse `ITEM_PRIORITIES` / `SIDEBAR_SORTS` arrays; `SidebarSort` now derives from `SIDEBAR_SORTS`.
- Identical `ClientsSkeleton` component in `app/clients/page.tsx` and `app/clients-service/page.tsx` -> `components/clients-skeleton.tsx`.
- Duplicated `GENERIC_ERROR`, `parseDesiredStatus()`, and `validationState()` helpers in `app/clients/actions.ts` and `app/clients-service/actions.ts` -> `lib/client-action-helpers.ts`.

### Unused Exports Removed (unexported internal-only symbols)
- `components/lists/lists-meta.tsx`: `META_BADGE_CLASS`, `priorityBadgeClass`
- `components/lists/lists-row-menu.ts`: `focusNewItem`, `focusNestedTrigger`, `focusItemAction`
- `components/lists/lists-tooltip.tsx`: `TOOLTIP_OPEN_DELAY_MS`
- `lib/client-params.ts`: `DEFAULT_CLIENTS_GRID_STATE`, `parseClientsOffset`, `parseClientsSort`, `parseClientsOrder`, `parseClientsFilter`, `parseClientsStatusFilter`
- `lib/client-validation.ts`: `CLIENT_FORM_FIELDS`
- `lib/clients.ts`: unused `ClientValidationError` re-export (import directly from `@/lib/client-validation`)
- `lib/http.ts`: `JsonObject`
- `lib/list-http.ts`: `AUTH_REQUIRED_ERROR`, `ORIGIN_REJECTED_ERROR`, `isSameOriginRequest`
- `lib/list-params.ts`: `parseIntegerParam`
- `lib/list-types.ts`: `ITEM_PRIORITIES`
- `lib/lists-motion.ts`: `RowEntranceConfig`, `RowExitConfig`, `ROW_ENTRANCE_CONFIG`, `ROW_EXIT_CONFIG`
- `lib/lists-url.ts`: `LISTS_PATH`, `LISTS_MIN_PAGE_SIZE`, `LISTS_MAX_PAGE_SIZE`, `LISTS_IDS_MAX`
- `lib/lists-store.ts`: `ListsTargetPickerState`, `ListsConfirmAction`, `ListsConfirmDialog`
- `lib/todos.ts`: `MAX_TITLE_LENGTH` re-export (consumers already import it from `@/lib/validation`)
- `lib/types.ts`: `USER_ROLES`
- `lib/viewport.ts`: `VIEWPORT_COOKIE_MAX_AGE_SECONDS`

### Unused Declarations Removed
- `lib/lists-keyboard.ts`: `KeyboardListItem` type (no references)
- `lib/lists-state.ts`: `ListInitialState`, `ListConflictState` interfaces (no references)
- `lib/todos.ts`: unused `MAX_TITLE_LENGTH` re-export
- `lib/clients.ts`: unused `ClientValidationError` re-export

### Impact
- Files deleted: 5 (all unused public SVG assets, ~3.2 KB)
- Files added: 3 shared modules (`lib/sql.ts`, `lib/client-action-helpers.ts`, `components/clients-skeleton.tsx`)
- Files modified: 24 including test import update
- Net lines removed: 71 (176 deleted lines in modified files + 5 SVG lines; 66 added lines in modified files + 44 lines in new shared modules)
- Duplicated code paths reduced in clients, lists, and action helpers

### Testing
- `npm run lint` — passes
- `npx tsc --noEmit` — passes
- `npm test` — 348 tests passed (17 files)
- `npm run build` — succeeds (12 static pages generated)
- `npx knip@6.59.0` — only `tests/stubs/server-only.ts` remains reported as an unused file; it is a false positive because `vitest.config.ts` aliases `server-only` to it via a path string. Retained intentionally.

### Remaining (manual review needed)
- `tests/stubs/server-only.ts` — retain (Vitest `server-only` alias).
- `@tailwindcss/turbopack`, `tailwindcss`, `typescript` devDependencies — retain (config/CSS/toolchain references not detected by `depcheck`).
- `docs/DELETION_LOG.md` records this cleanup.
