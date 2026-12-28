import { Suspense } from "react";
import { AddTodoForm } from "@/components/add-todo-form";
import { TodoBoard } from "@/components/todo-board";
import { TodoSkeleton } from "@/components/todo-skeleton";

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 sm:py-16">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Tasks</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Todos</h1>
        <p className="text-sm text-muted sm:text-base">
          A focused list of what needs doing. Add a task, check it off, and keep moving.
        </p>
      </header>

      <AddTodoForm />

      <Suspense fallback={<TodoSkeleton />}>
        <TodoBoard searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
