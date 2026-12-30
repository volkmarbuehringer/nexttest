# Code Deletion Log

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
