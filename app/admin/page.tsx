import type { Metadata } from "next";
import { Suspense } from "react";
import { AdminPanel } from "@/components/admin-panel";

export const metadata: Metadata = {
  title: "Admin · Todos",
};

const PLACEHOLDER_CARDS = [0, 1];

function AdminSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-6">
      <span className="sr-only">Loading accounts…</span>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <div className="h-3 w-16 rounded-full bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-9 w-44 rounded-lg bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-4 w-full max-w-md rounded-full bg-surface-muted motion-safe:animate-pulse" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-3">
        {PLACEHOLDER_CARDS.map((card) => (
          <div
            key={card}
            className="h-44 rounded-2xl border border-border bg-surface motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 sm:py-16">
      <Suspense fallback={<AdminSkeleton />}>
        <AdminPanel />
      </Suspense>
    </main>
  );
}
