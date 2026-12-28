const PLACEHOLDER_ROWS = [0, 1, 2];

export function TodoSkeleton() {
  return (
    <section
      aria-busy="true"
      aria-live="polite"
      className="flex flex-col gap-5 rounded-2xl border border-border bg-surface p-4 shadow-sm sm:p-6"
    >
      <span className="sr-only">Loading todos…</span>
      <div aria-hidden="true" className="grid grid-cols-3 gap-2 sm:gap-3">
        {PLACEHOLDER_ROWS.map((item) => (
          <div
            key={item}
            className="rounded-xl border border-border bg-background px-3 py-2.5 sm:px-4"
          >
            <div className="h-3 w-12 rounded-full bg-surface-muted motion-safe:animate-pulse" />
            <div className="mt-2.5 h-7 w-8 rounded-md bg-surface-muted motion-safe:animate-pulse" />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="h-12 rounded-xl bg-surface-muted motion-safe:animate-pulse" />
      <div aria-hidden="true" className="flex flex-col gap-2">
        {PLACEHOLDER_ROWS.map((item) => (
          <div
            key={item}
            className="h-16 rounded-xl border border-border bg-background motion-safe:animate-pulse"
          />
        ))}
      </div>
    </section>
  );
}
