import type { Metadata } from "next";
import { Suspense } from "react";
import { ClientsServiceDirectory } from "@/components/clients-service-directory";
import { ClientsSkeleton } from "@/components/clients-skeleton";
import { VIEWPORT_BOOTSTRAP_SCRIPT } from "@/lib/viewport";

export const metadata: Metadata = {
  title: "Clients (Service) · Todos",
};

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
