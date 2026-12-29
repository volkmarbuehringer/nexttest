import type { Metadata } from "next";
import { Suspense } from "react";
import { ListsPageContent } from "@/components/lists/lists-page-content";
import { ListsSkeleton } from "@/components/lists/lists-skeleton";

export const metadata: Metadata = {
  title: "Lists · Todos",
};

export default function ListsPage({ searchParams }: PageProps<"/lists">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">
          Organize
        </p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Lists</h1>
        <p className="text-sm text-muted sm:text-base">
          Create, edit, and organize lists. Changes save automatically as you type.
        </p>
      </header>

      <Suspense fallback={<ListsSkeleton />}>
        <ListsPageContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
