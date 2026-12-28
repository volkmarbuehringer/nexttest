import Link from "next/link";
import { TODO_FILTERS, type TodoFilter } from "@/lib/types";

interface FilterTabsProps {
  filter: TodoFilter;
}

const FILTER_LABELS: Record<TodoFilter, string> = {
  all: "All",
  active: "Active",
  completed: "Completed",
};

export function FilterTabs({ filter }: FilterTabsProps) {
  return (
    <nav aria-label="Filter todos" className="rounded-xl bg-surface-muted p-1">
      <ul className="grid grid-cols-3 gap-1">
        {TODO_FILTERS.map((value) => {
          const isActive = value === filter;
          return (
            <li key={value}>
              <Link
                href={value === "all" ? "/" : `/?filter=${value}`}
                aria-current={isActive ? "page" : undefined}
                scroll={false}
                className={`flex min-h-10 items-center justify-center rounded-lg px-3 text-sm font-medium transition-colors ${
                  isActive
                    ? "bg-surface text-foreground shadow-sm"
                    : "text-muted hover:bg-surface/60 hover:text-foreground"
                }`}
              >
                {FILTER_LABELS[value]}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
