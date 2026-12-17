"use client";

import { useState } from "react";

/** The weekly wins draft: editable here, copied with one click. Nothing is posted anywhere. */
export function CopyDraft({ draft }: { draft: string }) {
  const [text, setText] = useState(draft);
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-2">
      <label htmlFor="wins" className="sr-only">Weekly wins draft</label>
      <textarea id="wins" className="input min-h-72 resize-y font-mono text-[13px] leading-relaxed" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="btn btn-primary"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : "Copy draft"}
        </button>
        {text !== draft && (
          <button type="button" className="btn" onClick={() => setText(draft)}>Reset</button>
        )}
        <span className="muted" aria-live="polite">{copied ? "On your clipboard. Paste it into LinkedIn or X and edit." : "Draft only. Nothing is posted from here."}</span>
      </div>
    </div>
  );
}
