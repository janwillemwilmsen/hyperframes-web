export function Stub({ label }: { label: string }) {
  return (
    <div className="mx-auto max-w-3xl p-10">
      <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
        {label}
      </div>
      <h1 className="mt-1 text-2xl font-semibold tracking-tight">{label}</h1>
      <p className="mt-6 rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-zinc-500">
        This step is wired up in an upcoming task.
      </p>
    </div>
  );
}
