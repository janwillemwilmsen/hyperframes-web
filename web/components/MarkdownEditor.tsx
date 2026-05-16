import { useEffect, useState } from "react";
import { marked } from "marked";

marked.setOptions({ breaks: false, gfm: true });

interface Props {
  value: string;
  onChange: (next: string) => void;
  readOnly?: boolean;
  rows?: number;
  /** When the user hits Cmd/Ctrl+S, fire this. */
  onSave?: () => void;
}

type ViewMode = "edit" | "preview";

export function MarkdownEditor({
  value,
  onChange,
  readOnly,
  rows = 18,
  onSave,
}: Props) {
  const [mode, setMode] = useState<ViewMode>(value.trim() ? "preview" : "edit");
  const [renderedHtml, setRenderedHtml] = useState<string>("");

  useEffect(() => {
    if (mode !== "preview") return;
    let cancelled = false;
    Promise.resolve(marked.parse(value || "")).then((html) => {
      if (!cancelled) setRenderedHtml(typeof html === "string" ? html : "");
    });
    return () => {
      cancelled = true;
    };
  }, [value, mode]);

  return (
    <div className="rounded-lg border border-ink-700 bg-ink-800">
      <div className="flex items-center justify-between border-b border-ink-700 px-3 py-1.5 text-xs">
        <div className="flex gap-1">
          <button
            onClick={() => setMode("edit")}
            className={`rounded px-2 py-1 ${
              mode === "edit"
                ? "bg-ink-700 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Markdown
          </button>
          <button
            onClick={() => setMode("preview")}
            className={`rounded px-2 py-1 ${
              mode === "preview"
                ? "bg-ink-700 text-zinc-100"
                : "text-zinc-400 hover:text-zinc-200"
            }`}
          >
            Form
          </button>
        </div>
        <span className="text-[10px] text-zinc-500">
          {value.length} chars · {value.split(/\r?\n/).length} lines
        </span>
      </div>
      {mode === "edit" ? (
        <textarea
          value={value}
          readOnly={readOnly}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
              e.preventDefault();
              onSave?.();
            }
          }}
          rows={rows}
          spellCheck={false}
          className="w-full resize-y bg-ink-900 px-3 py-2 font-mono text-[12px] leading-relaxed text-zinc-100 outline-none"
        />
      ) : (
        <div
          className="prose prose-invert max-w-none px-4 py-3 text-sm prose-headings:font-semibold prose-headings:tracking-tight prose-h1:text-xl prose-h2:text-base prose-h3:text-sm prose-p:leading-relaxed prose-li:my-0.5"
          dangerouslySetInnerHTML={{ __html: renderedHtml }}
        />
      )}
    </div>
  );
}
