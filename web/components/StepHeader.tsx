import type { ReactNode } from "react";

interface Props {
  stepNumber: number;
  totalSteps?: number;
  title: string;
  subtitle?: string;
  done: boolean;
  doneLabel?: string;
  /** Right-aligned action area (Run/Generate/Save buttons). */
  actions?: ReactNode;
}

export function StepHeader({
  stepNumber,
  totalSteps = 8,
  title,
  subtitle,
  done,
  doneLabel = "Generated",
  actions,
}: Props) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-4 border-b border-ink-700 pb-4">
      <div>
        <div className="text-[10px] uppercase tracking-[0.18em] text-zinc-500">
          Step {stepNumber} of {totalSteps} ·{" "}
          {done ? (
            <span className="text-emerald-400">{doneLabel}</span>
          ) : (
            <span className="text-zinc-400">Pending</span>
          )}
        </div>
        <h1 className="mt-1 text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && (
          <p className="mt-1 max-w-2xl text-sm text-zinc-400">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  );
}
