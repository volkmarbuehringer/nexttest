export function ListsSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-live="polite"
      className="grid gap-5 min-[769px]:grid-cols-[clamp(220px,24vw,300px)_minmax(0,1fr)] min-[769px]:items-start"
    >
      <span className="sr-only">Loading lists…</span>
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-3 shadow-sm"
      >
        <div className="h-10 rounded-lg bg-surface-muted motion-safe:animate-pulse" />
        <div className="flex gap-2">
          <div className="h-9 flex-1 rounded-lg bg-surface-muted motion-safe:animate-pulse" />
          <div className="h-9 flex-1 rounded-lg bg-surface-muted motion-safe:animate-pulse" />
        </div>
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <div
            key={row}
            className="h-11 rounded-lg bg-surface-muted motion-safe:animate-pulse"
          />
        ))}
      </div>
      <div
        aria-hidden="true"
        className="flex min-h-72 flex-col gap-4 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6"
      >
        <div className="h-4 w-24 rounded-full bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-9 w-2/3 rounded-lg bg-surface-muted motion-safe:animate-pulse" />
        <div className="h-10 w-full rounded-lg bg-surface-muted motion-safe:animate-pulse" />
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="h-12 rounded-lg bg-surface-muted motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}
