import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/components/login-form";
import { getCurrentUser } from "@/lib/auth";

export const metadata: Metadata = {
  title: "Log in · Todos",
};

async function LoginGate() {
  const user = await getCurrentUser();
  if (user) {
    redirect("/");
  }
  return <LoginForm />;
}

function LoginFormFallback() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-4 rounded-2xl border border-border bg-surface p-5 shadow-sm sm:p-6"
    >
      <span className="sr-only">Loading sign-in form…</span>
      <div aria-hidden="true" className="h-11 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-11 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
      <div aria-hidden="true" className="h-11 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
    </div>
  );
}

export default function LoginPage() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-4 py-12 sm:px-6 sm:py-20">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Welcome back</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Log in</h1>
        <p className="text-sm text-muted sm:text-base">
          Sign in to view and manage your todos.
        </p>
      </header>

      <Suspense fallback={<LoginFormFallback />}>
        <LoginGate />
      </Suspense>
    </main>
  );
}
