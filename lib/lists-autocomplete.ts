import { listLabel, type ListSummary } from "@/lib/list-types";

export const SIDEBAR_SUGGESTION_LIMIT = 20;

/** Derive the sidebar autocomplete suggestions from the current page entries. */
export function deriveSidebarSuggestions(
  entries: ReadonlyArray<Pick<ListSummary, "title" | "description">>,
): string[] {
  const seen = new Set<string>();
  const suggestions: string[] = [];
  for (const entry of entries) {
    const label = listLabel(entry.title, entry.description, "");
    if (!label || seen.has(label)) continue;
    seen.add(label);
    suggestions.push(label);
    if (suggestions.length >= SIDEBAR_SUGGESTION_LIMIT) break;
  }
  return suggestions;
}

/** Case-insensitive `de-DE` local filter over the suggestion list. */
export function filterSidebarSuggestions(
  suggestions: ReadonlyArray<string>,
  query: string,
): string[] {
  const normalized = query.trim().toLocaleLowerCase("de-DE");
  return suggestions
    .filter(
      (suggestion) =>
        normalized === "" ||
        suggestion.toLocaleLowerCase("de-DE").includes(normalized),
    )
    .slice(0, SIDEBAR_SUGGESTION_LIMIT);
}
