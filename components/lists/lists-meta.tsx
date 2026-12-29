"use client";

import type { ItemPriority, ListItem } from "@/lib/list-types";
import { dueBadge, priorityLabel } from "@/lib/lists-state";

export const META_BADGE_CLASS =
  "inline-flex items-center rounded-full border px-2 py-0.5 text-xs leading-normal whitespace-nowrap";

export function priorityBadgeClass(priority: ItemPriority): string {
  if (priority === "high") return "border-danger bg-danger-surface text-danger";
  if (priority === "medium") return "border-warning bg-warning-surface text-warning";
  return "border-border bg-surface-muted text-muted";
}

export function ListsItemMeta({
  item,
  onTagClick,
}: {
  item: ListItem;
  onTagClick?: (tag: string) => void;
}) {
  const done = item.done === true;
  const dueInfo = item.due != null ? dueBadge(item.due, done) : null;
  const tags = Array.from(new Set(item.tags ?? []));
  if (item.priority == null && item.due == null && tags.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1" data-item-meta="">
      {item.priority != null ? (
        <span
          data-priority-badge={item.priority}
          className={`${META_BADGE_CLASS} ${priorityBadgeClass(item.priority)}`}
        >
          {priorityLabel(item.priority)}
        </span>
      ) : null}
      {item.due != null && dueInfo ? (
        <span
          data-due-badge=""
          data-due-overdue={dueInfo.overdue ? "" : undefined}
          title={`Fällig: ${item.due}`}
          className={`${META_BADGE_CLASS} ${
            dueInfo.overdue
              ? "border-danger bg-danger-surface text-danger"
              : "border-border bg-surface-muted text-muted"
          }`}
        >
          📅 {dueInfo.text}
        </span>
      ) : null}
      {tags.map((tag) => (
        onTagClick ? (
          <button
            key={tag}
            type="button"
            data-tag-filter={tag}
            data-tag-badge={tag}
            onClick={() => onTagClick(tag)}
            title={`Nach Tag „${tag}" filtern`}
            aria-label={`Elemente mit Tag ${tag} anzeigen`}
            className={`${META_BADGE_CLASS} cursor-pointer border-border bg-surface-muted text-foreground transition-colors hover:bg-surface`}
          >
            #{tag}
          </button>
        ) : (
          <span
            key={tag}
            data-tag-badge={tag}
            className={`${META_BADGE_CLASS} border-border bg-surface-muted text-foreground`}
          >
            #{tag}
          </span>
        )
      ))}
    </div>
  );
}
