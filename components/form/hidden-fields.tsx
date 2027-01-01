interface HiddenFieldEntry {
  name: string;
  value: string | number;
}

export function HiddenFields({ entries }: { entries: readonly HiddenFieldEntry[] }) {
  return (
    <>
      {entries.map((entry, index) => (
        <input key={`${entry.name}-${index}`} type="hidden" name={entry.name} value={entry.value} />
      ))}
    </>
  );
}
