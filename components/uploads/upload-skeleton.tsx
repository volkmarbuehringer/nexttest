const PLACEHOLDER_ROWS = [0, 1, 2];

export function UploadSkeleton() {
  return (
    <div aria-busy="true" aria-live="polite" className="flex flex-col gap-6">
      <span className="sr-only">Loading uploads…</span>
      <div
        aria-hidden="true"
        className="h-44 rounded-2xl border border-border bg-surface motion-safe:animate-pulse"
      />
      <div
        aria-hidden="true"
        className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4 sm:p-5"
      >
        <div className="h-5 w-24 rounded-full bg-surface-muted motion-safe:animate-pulse" />
        {PLACEHOLDER_ROWS.map((row) => (
          <div
            key={row}
            className="h-10 rounded-xl bg-surface-muted motion-safe:animate-pulse"
          />
        ))}
      </div>
    </div>
  );
}
