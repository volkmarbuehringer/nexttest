import type { Metadata } from "next";
import { Suspense } from "react";
import { ClientsServiceDirectory } from "@/components/clients-service-directory";
import { VIEWPORT_BOOTSTRAP_SCRIPT } from "@/lib/viewport";

export const metadata: Metadata = {
  title: "Clients (Service) · Todos",
};

function ClientsSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
    >
      <span className="sr-only">Loading clients…</span>
      <div aria-hidden="true" className="flex flex-wrap items-center gap-2">
        <div className="h-10 w-56 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-10 flex-1 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-10 w-28 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-2">
        {[0, 1, 2, 3, 4, 5, 6, 7].map((row) => (
          <div
            key={row}
            className="h-11 rounded-lg bg-surface-muted motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}

export default function ClientsServicePage({
  searchParams,
}: PageProps<"/clients-service">) {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 sm:py-14">
      <script dangerouslySetInnerHTML={{ __html: VIEWPORT_BOOTSTRAP_SCRIPT }} />
      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Admin</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Clients (Service)</h1>
        <p className="text-sm text-muted sm:text-base">
          Browse, search, and manage the client directory through the clients webservice.
        </p>
      </header>

      <Suspense fallback={<ClientsSkeleton />}>
        <ClientsServiceDirectory searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
