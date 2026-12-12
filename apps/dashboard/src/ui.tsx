import { useState, type ReactElement } from 'react';
import type { Ctx } from './App';

export const fmtDate = (s: string | null | undefined) => (s ? new Date(s).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'n/a');
export const fmtDateTime = (s: string | null | undefined) => (s ? new Date(s).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'n/a');
export const money = (min: number | null, max: number | null) =>
  min == null && max == null ? 'Not listed' : `$${Math.round((min ?? max!) / 1000)}k${max && max !== min ? `–$${Math.round(max / 1000)}k` : ''}`;
export const ageDays = (s: string | null) => (s ? Math.max(0, Math.floor((Date.now() - Date.parse(s)) / 86_400_000)) : null);

export function Evidence({ ctx, path }: { ctx: Ctx; path: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState('');
  if (url) return <figure className="evidence"><img src={url} alt="Screenshot of the application form" /><button onClick={() => setUrl(null)}>Hide screenshot</button></figure>;
  return (
    <p>
      <button onClick={() => ctx.gh.readBlobUrl(path).then(setUrl).catch((e: Error) => setErr(e.message))}>Show form screenshot</button>
      {err && <span className="error"> {err}</span>}
    </p>
  );
}

export function Bars({ rows }: { rows: { k: string; n: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  if (!rows.length) return <p className="muted">Nothing yet</p>;
  return (
    <div className="bars">
      {rows.map((r) => (
        <div key={r.k} className="bar-row">
          <span className="bar-label">{r.k}</span>
          <span className="bar"><span style={{ width: `${(r.n / max) * 100}%` }} /></span>
          <span className="bar-n">{r.n}</span>
        </div>
      ))}
    </div>
  );
}

/** Renders our own report Markdown (headings, bullets, bold, links) without injecting HTML. */
export function MiniMarkdown({ text }: { text: string }) {
  const blocks: ReactElement[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
    list = [];
  };
  for (const line of text.split('\n')) {
    if (line.startsWith('- ')) { list.push(line.slice(2)); continue; }
    flush();
    if (line.startsWith('## ')) blocks.push(<h3 key={blocks.length}>{inline(line.slice(3))}</h3>);
    else if (line.startsWith('# ')) blocks.push(<h2 key={blocks.length}>{inline(line.slice(2))}</h2>);
    else if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  }
  flush();
  return <div className="markdown">{blocks}</div>;
}

function inline(s: string) {
  const parts: (string | ReactElement)[] = [];
  const re = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:[^)\s]+)\)/g;
  let last = 0;
  for (const m of s.matchAll(re)) {
    parts.push(s.slice(last, m.index));
    if (m[1]) parts.push(<strong key={m.index}>{m[1]}</strong>);
    else parts.push(<a key={m.index} href={m[3]} target="_blank" rel="noopener noreferrer">{m[2]}</a>);
    last = (m.index ?? 0) + m[0].length;
  }
  parts.push(s.slice(last));
  return parts;
}
