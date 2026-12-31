import type { Metadata } from "next";
import { Suspense } from "react";
import { UploadManager } from "@/components/uploads/upload-manager";
import { UploadSkeleton } from "@/components/uploads/upload-skeleton";

export const metadata: Metadata = {
  title: "Uploads · Todos",
};

interface UploadPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default function UploadPage({ searchParams }: UploadPageProps) {
  return (
    <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-10 sm:px-6 sm:py-14">
      <header className="flex flex-col gap-2">
        <p className="eyebrow text-accent">Admin</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Uploads</h1>
        <p className="text-sm text-muted sm:text-base">
          Upload and manage files stored in the database.
        </p>
      </header>

      <Suspense fallback={<UploadSkeleton />}>
        <UploadManager searchParams={searchParams} />
      </Suspense>
    </main>
  );
}
