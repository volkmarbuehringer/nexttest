import { prefersReducedMotion } from "@/lib/lists-motion";

/**
 * Same-document View Transition for in-place list reorders.
 *
 * Only row positions change, so naming the keyed rows lets the browser animate
 * old→new positions instead of swapping them instantly. Names are applied
 * before `startViewTransition()` (old snapshot), re-applied inside the update
 * callback (the new snapshot may contain re-created nodes), and removed when
 * the transition settles — `view-transition-name` must be unique per document,
 * so it must not linger on unrelated renders.
 */
type ViewTransitionLike = {
  ready?: Promise<unknown>;
  finished: Promise<void>;
};

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void | Promise<void>) => ViewTransitionLike;
};

const NAME_PREFIX = "list-item-";

/** Sanitize an item id into a valid custom-ident for `view-transition-name`. */
export function listTransitionName(id: string): string {
  return `${NAME_PREFIX}${id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}

function rowsOf(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-item-id]"));
}

function applyNames(container: HTMLElement): void {
  for (const row of rowsOf(container)) {
    const id = row.dataset.itemId;
    if (id) row.style.setProperty("view-transition-name", listTransitionName(id));
  }
}

function clearNames(container: HTMLElement): void {
  for (const row of rowsOf(container)) {
    row.style.removeProperty("view-transition-name");
  }
}

// The latest transition owns the names for a container. A rapid second reorder
// skips the previous transition; the stale `finished` handler must not clear
// names that the newer transition set and still needs for its snapshots.
const currentTransition = new WeakMap<HTMLElement, object>();

export function applyListReorder(
  container: HTMLElement | null,
  apply: () => void | Promise<void>,
): void {
  if (typeof document === "undefined" || !container) {
    void apply();
    return;
  }

  const viewTransitionDocument = document as ViewTransitionDocument;
  if (
    typeof viewTransitionDocument.startViewTransition !== "function" ||
    prefersReducedMotion()
  ) {
    void apply();
    return;
  }

  applyNames(container);
  let applied = false;
  const update = async () => {
    applied = true;
    await apply();
    // Keyed reconciliation moves the existing nodes, but a re-created row has
    // no inline name yet; the new snapshot is taken after this callback settles.
    applyNames(container);
  };

  let transition: ViewTransitionLike;
  try {
    transition = viewTransitionDocument.startViewTransition(update);
  } catch {
    // The platform refused to start before running the callback.
    if (!applied) void apply();
    if (!currentTransition.get(container)) clearNames(container);
    return;
  }

  // A skipped (superseded) transition rejects `ready`; no caller awaits it, so
  // absorb the rejection while `finished` still drives name cleanup.
  void transition.ready?.catch(() => {});
  const token = {};
  currentTransition.set(container, token);
  const cleanup = () => {
    if (currentTransition.get(container) !== token) return;
    currentTransition.delete(container);
    clearNames(container);
  };
  void transition.finished.then(cleanup, cleanup);
}
