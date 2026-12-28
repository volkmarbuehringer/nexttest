import { ClearCompletedButton } from "@/components/clear-completed-button";
import { FilterTabs } from "@/components/filter-tabs";
import { TodoItem } from "@/components/todo-item";
import { requireUser } from "@/lib/auth";
import { getTodoCounts, listTodos } from "@/lib/todos";
import type { TodoFilter } from "@/lib/types";
import { isTodoFilter } from "@/lib/validation";

interface TodoBoardProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

interface EmptyState {
  title: string;
  description: string;
}

const SUMMARY_ITEMS = [
  { key: "total", label: "Total", dotClassName: "bg-muted" },
  { key: "active", label: "Active", dotClassName: "bg-accent" },
  { key: "completed", label: "Completed", dotClassName: "bg-success" },
] as const;

function getEmptyState(filter: TodoFilter, total: number): EmptyState {
  if (total === 0) {
    return {
      title: "No todos yet",
      description: "Add your first todo above to get started.",
    };
  }
  if (filter === "active") {
    return {
      title: "No active todos",
      description: "Everything on your list is done. Add a new todo to keep going.",
    };
  }
  if (filter === "completed") {
    return {
      title: "Nothing completed yet",
      description: "Check off a todo and it will show up here.",
    };
  }
  return {
    title: "No todos to show",
    description: "Try a different filter.",
  };
}

export async function TodoBoard({ searchParams }: TodoBoardProps) {
  const user = await requireUser();
  const params = await searchParams;
  const rawFilter = params.filter;
  const filter: TodoFilter = isTodoFilter(rawFilter) ? rawFilter : "all";
  const [todos, counts] = await Promise.all([
    listTodos(user.id, filter),
    getTodoCounts(user.id),
  ]);
  const emptyState = getEmptyState(filter, counts.total);

  return (
    <section
      aria-label="Your todos"
      className="flex flex-col gap-5 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6"
    >
      <dl className="grid grid-cols-3 gap-2 sm:gap-3">
        {SUMMARY_ITEMS.map((item) => (
          <div
            key={item.key}
            className="rounded-xl border border-border bg-background px-3 py-2.5 sm:px-4"
          >
            <dt className="flex items-center gap-1.5 text-xs font-medium text-muted">
              <span aria-hidden="true" className={`size-1.5 rounded-full ${item.dotClassName}`} />
              {item.label}
            </dt>
            <dd className="mt-1 text-2xl font-semibold tabular-nums tracking-tight">
              {counts[item.key]}
            </dd>
          </div>
        ))}
      </dl>

      <FilterTabs filter={filter} />

      {todos.length === 0 ? (
        <div className="flex flex-col items-center gap-1.5 rounded-xl border border-dashed border-border px-6 py-10 text-center">
          <p className="font-medium">{emptyState.title}</p>
          <p className="max-w-sm text-sm text-muted">{emptyState.description}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {todos.map((todo) => (
            <TodoItem key={todo.id} todo={todo} />
          ))}
        </ul>
      )}

      <div className="flex justify-end border-t border-border pt-4">
        <ClearCompletedButton completedCount={counts.completed} />
      </div>
    </section>
  );
}
