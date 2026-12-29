export type KeyboardListItem = { id: string; label: string; done?: boolean };

/**
 * Pure reorder of an array element from `from` to `to`. Returns the same
 * reference when the move is a no-op (out of bounds or from === to).
 */
export function moveItemInArray<T>(items: T[], from: number, to: number): T[] {
  if (from < 0 || from >= items.length) return items;
  if (to < 0 || to >= items.length) return items;
  if (from === to) return items;
  const next = items.slice();
  const [removed] = next.splice(from, 1);
  next.splice(to, 0, removed!);
  return next;
}

/** First item whose label starts with `char`, searching forward and wrapping. */
export function findTypeaheadTarget(
  items: Array<{ label: string }>,
  fromIndex: number,
  char: string,
): number {
  const lower = char.toLowerCase();
  let target = items.findIndex(
    (it, i) => i > fromIndex && it.label.toLowerCase().startsWith(lower),
  );
  if (target === -1) {
    target = items.findIndex((it) => it.label.toLowerCase().startsWith(lower));
  }
  return target;
}

/** Next roving-focus index for arrow / Home / End navigation, clamped. */
export function nextFocusIndex(length: number, current: number, key: string): number {
  if (length <= 0) return -1;
  switch (key) {
    case "ArrowDown":
      return Math.min(length - 1, current + 1);
    case "ArrowUp":
      return Math.max(0, current - 1);
    case "Home":
      return 0;
    case "End":
      return length - 1;
    default:
      return current;
  }
}
