export function ClientsSkeleton() {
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
