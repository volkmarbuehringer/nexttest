import { listUsersWithTodoCounts, requireAdmin } from "@/lib/auth";

const dateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

interface AdminStatProps {
  label: string;
  value: number;
}

function AdminStat({ label, value }: AdminStatProps) {
  return (
    <div className="rounded-lg border border-border bg-background px-3 py-2">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-0.5 text-xl font-semibold tabular-nums tracking-tight">{value}</dd>
    </div>
  );
}

export async function AdminPanel() {
  const admin = await requireAdmin();
  const users = await listUsersWithTodoCounts();
  const totalTodos = users.reduce((sum, user) => sum + user.counts.total, 0);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-accent">Admin</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Accounts</h1>
        <p className="text-sm text-muted sm:text-base">
          Signed in as {admin.email}. {users.length} accounts and {totalTodos} todos across the
          app.
        </p>
      </header>

      <ul className="flex flex-col gap-3">
        {users.map((user) => (
          <li
            key={user.id}
            className="rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="break-all font-medium">{user.email}</p>
                <p className="mt-0.5 text-xs text-muted">
                  Joined{" "}
                  <time dateTime={user.createdAt}>
                    {dateFormatter.format(new Date(user.createdAt))}
                  </time>
                </p>
              </div>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[0.68rem] font-semibold uppercase tracking-wide ${
                  user.role === "admin"
                    ? "bg-accent text-accent-foreground"
                    : "bg-surface-muted text-muted"
                }`}
              >
                {user.role}
              </span>
            </div>

            <dl className="mt-4 grid grid-cols-3 gap-2">
              <AdminStat label="Total" value={user.counts.total} />
              <AdminStat label="Active" value={user.counts.active} />
              <AdminStat label="Completed" value={user.counts.completed} />
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
