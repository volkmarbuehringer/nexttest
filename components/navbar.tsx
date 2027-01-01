import Link from "next/link";
import { logoutAction } from "@/app/actions";
import { SubmitButton } from "@/components/form/submit-button";
import { ThemeToggle } from "@/components/theme-toggle";
import { getCurrentUser } from "@/lib/auth";

const NAV_LINK_CLASS =
  "inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-lg px-2.5 text-sm font-medium text-muted transition-colors hover:bg-surface-muted hover:text-foreground";

export function NavbarFallback() {
  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex min-h-[3.25rem] w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-4 sm:px-6">
        <span className="text-lg font-semibold tracking-tight">
          Todos<span className="text-accent">.</span>
        </span>
        <span aria-hidden="true" className="flex items-center gap-1 sm:gap-2">
          <span className="h-5 w-24 rounded-full bg-surface-muted motion-safe:animate-pulse" />
          <span className="size-11 rounded-lg bg-surface-muted motion-safe:animate-pulse" />
        </span>
      </div>
    </header>
  );
}

export async function Navbar() {
  const user = await getCurrentUser();

  return (
    <header className="border-b border-border bg-surface">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:gap-4 sm:px-6">
        <Link
          href={user ? "/" : "/login"}
          className="shrink-0 rounded-lg text-lg font-semibold tracking-tight"
        >
          Todos<span className="text-accent">.</span>
        </Link>

        <div className="flex min-w-0 items-center gap-1 sm:gap-2">
          {user ? (
            <nav
              aria-label="Main"
              className="flex min-w-0 items-center gap-0.5 overflow-x-auto sm:gap-1"
            >
              <Link href="/" className={NAV_LINK_CLASS}>
                Todos
              </Link>
              <Link href="/lists" className={NAV_LINK_CLASS}>
                Lists
              </Link>
              {user.role === "admin" ? (
                <>
                  <Link href="/clients" className={NAV_LINK_CLASS}>
                    Clients
                  </Link>
                  <Link href="/clients-service" className={NAV_LINK_CLASS}>
                    Clients (Service)
                  </Link>
                  <Link href="/admin" className={NAV_LINK_CLASS}>
                    Admin
                  </Link>
                  <Link href="/admin/upload" className={NAV_LINK_CLASS}>
                    Uploads
                  </Link>
                </>
              ) : null}
              <span
                aria-hidden="true"
                className="mx-1 hidden h-5 w-px shrink-0 bg-border sm:inline-block"
              />
              <span className="flex min-w-0 shrink-0 items-center gap-2 px-1 text-sm text-muted sm:px-2">
                <span className="hidden max-w-40 truncate lg:inline" title={user.email}>
                  {user.email}
                </span>
                <span
                  className={`rounded-full border border-border bg-surface-muted px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${
                    user.role === "admin" ? "text-accent" : "text-muted"
                  }`}
                >
                  {user.role}
                </span>
              </span>
              <form action={logoutAction}>
                <SubmitButton className="inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-lg border border-control bg-background px-3 text-sm font-medium transition-colors hover:bg-surface-muted">
                  Log out
                </SubmitButton>
              </form>
            </nav>
          ) : (
            <nav aria-label="Main">
              <Link href="/login" className={NAV_LINK_CLASS}>
                Log in
              </Link>
            </nav>
          )}
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}
