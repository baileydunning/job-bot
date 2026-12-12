import { useEffect, useState } from 'react';
import type { Ctx } from '../App';
import { MiniMarkdown } from '../ui';

export function Reports({ ctx }: { ctx: Ctx }) {
  const reports = ctx.data.summary?.reports ?? [];
  const [name, setName] = useState<string | null>(reports[0] ?? null);
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (!name) return;
    setText(null);
    void ctx.gh.readText(`reports/${name}`).then(setText);
  }, [ctx.gh, name]);
  if (!reports.length) return <div className="empty">Reports appear after the first daily run.</div>;
  return (
    <div className="split">
      <aside className="list">
        {reports.map((r) => <button key={r} className={`item ${r === name ? 'selected' : ''}`} onClick={() => setName(r)}>{r.replace('.md', '')}</button>)}
      </aside>
      <article className="editor">{text == null ? <p className="muted">Loading…</p> : <MiniMarkdown text={text} />}</article>
    </div>
  );
}
