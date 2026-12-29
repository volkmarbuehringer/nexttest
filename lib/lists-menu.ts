import { nextFocusIndex } from "@/lib/lists-keyboard";

/**
 * Strip a leading decorative glyph (↺, ⇄, ?, ✔, ✕, …) so menu typeahead
 * matches the spoken label rather than the symbol.
 */
export function menuItemSearchText(text: string): string {
  return text.trim().replace(/^[^\p{L}\p{N}]+/u, "");
}

/** Focus index for menu arrow/Home/End keys, including focus on the menu list. */
export function nextMenuFocusIndex(
  length: number,
  current: number,
  key: string,
): number {
  if (length <= 0) return -1;
  if (current < 0) {
    if (key === "ArrowDown" || key === "Home") return 0;
    if (key === "ArrowUp" || key === "End") return length - 1;
    return -1;
  }
  return nextFocusIndex(length, current, key);
}

export type MenuSearchValue = string | ReadonlyArray<string>;

function searchValuesMatch(value: MenuSearchValue, lower: string): boolean {
  const values = typeof value === "string" ? [value] : value;
  return values.some((entry) =>
    menuItemSearchText(entry).toLocaleLowerCase("de-DE").startsWith(lower),
  );
}

/** Typeahead over normalized menu search values, searching forward and wrapping. */
export function findMenuTypeaheadTarget(
  values: ReadonlyArray<MenuSearchValue>,
  fromIndex: number,
  char: string,
): number {
  if (values.length === 0) return -1;
  const lower = char.toLocaleLowerCase("de-DE");
  for (let offset = 1; offset <= values.length; offset++) {
    const index = (fromIndex + offset + values.length) % values.length;
    if (searchValuesMatch(values[index]!, lower)) return index;
  }
  return -1;
}
