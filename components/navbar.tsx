import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { getCurrentUser } from "@/lib/auth";

const NAV_LINK_CLASS =
  "inline-flex min-h-10 items-center rounded-lg px-3 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

export function NavbarFallback() {
  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex min-h-[3.25rem] w-full max-w-2xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <span className="text-lg font-semibold tracking-tight">
          Todos<span className="text-accent">.</span>
        </span>
        <span
          aria-hidden="true"
          className="h-5 w-28 rounded-full bg-surface-muted motion-safe:animate-pulse"
        />
      </div>
    </header>
  );
}

export async function Navbar() {
  const user = await getCurrentUser();

  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
        <Link
          href={user ? "/" : "/login"}
          className="rounded-lg text-lg font-semibold tracking-tight"
        >
          Todos<span className="text-accent">.</span>
        </Link>

        {user ? (
          <nav aria-label="Main" className="flex flex-wrap items-center gap-1 sm:gap-2">
            <Link href="/" className={NAV_LINK_CLASS}>
              Todos
            </Link>
            {user.role === "admin" ? (
              <Link href="/admin" className={NAV_LINK_CLASS}>
                Admin
              </Link>
            ) : null}
            <span
              aria-hidden="true"
              className="mx-1 hidden h-5 w-px bg-border sm:inline-block"
            />
            <span className="flex min-w-0 items-center gap-2 px-1 text-sm text-muted sm:px-2">
              <span className="hidden max-w-48 truncate sm:inline" title={user.email}>
                {user.email}
              </span>
              <span
                className={`rounded-full border border-border bg-surface-muted px-2 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wide ${
                  user.role === "admin" ? "text-accent" : "text-muted"
                }`}
              >
                {user.role}
              </span>
            </span>
            <form action={logoutAction}>
              <button
                type="submit"
                className="inline-flex min-h-10 items-center rounded-lg border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted"
              >
                Log out
              </button>
            </form>
          </nav>
        ) : (
          <nav aria-label="Main">
            <Link href="/login" className={NAV_LINK_CLASS}>
              Log in
            </Link>
          </nav>
        )}
      </div>
    </header>
  );
}
