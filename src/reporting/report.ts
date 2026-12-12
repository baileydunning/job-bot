import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import type { DB } from '../database/db.js';
import { json } from '../database/db.js';

export interface RunSummary {
  startedAt: string;
  kind: string;
  discovered?: { fetched: number; newJobs: number; closed: number; companies: number };
  matched?: { scored: number; excellent: number; strong: number; possible: number; excluded: number; archived: number };
  prepared?: number;
  submitted?: { attempted: number; submitted: number; uncertain: number; needsReview: number; failed: number; dryRunFilled: number };
  errors: string[];
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function buildReport(db: DB, run: RunSummary) {
  const day = run.startedAt.slice(0, 10);
  const since = run.startedAt;
  const q = <T>(sql: string, ...a: unknown[]) => db.prepare(sql).all(...(a as never[])) as T[];

  const submittedToday = q<{ id: number; company_name: string; title: string; application_url: string; submitted_at: string; confirmation_text: string | null }>(
    `SELECT a.id, j.company_name, j.title, j.application_url, a.submitted_at, a.confirmation_text FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.state = 'Submitted' AND a.submitted_at >= ? ORDER BY a.submitted_at`, since);
  const awaiting = q<{ id: number; company_name: string; title: string; application_url: string; missing_fields: string; last_error: string | null }>(
    `SELECT a.id, j.company_name, j.title, j.application_url, a.missing_fields, a.last_error FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.state IN ('Needs Review','Approved') ORDER BY a.updated_at DESC`);
  const blocked = q<{ id: number; company_name: string; title: string; state: string; last_error: string | null; application_url: string }>(
    `SELECT a.id, j.company_name, j.title, a.state, a.last_error, j.application_url FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.state IN ('Failed','Submission Uncertain') ORDER BY a.updated_at DESC`);
  const questions = q<{ label: string; n: number }>(
    `SELECT p.label, COUNT(*) n FROM pending_questions p JOIN applications a ON a.id = p.application_id
     WHERE a.state = 'Needs Review' AND p.status = 'open' GROUP BY p.question_key ORDER BY n DESC`);
  const best = q<{ id: number; company_name: string; title: string; application_url: string; total: number; comp_max: number | null; uncertainties: string }>(
    `SELECT j.id, j.company_name, j.title, j.application_url, s.total, j.comp_max, s.uncertainties FROM jobs j JOIN job_scores s ON s.job_id = j.id
     WHERE s.excluded = 0 AND j.open_status != 'closed' AND j.status IN ('Queued','Matched','Needs Review','Approved')
     ORDER BY s.total DESC LIMIT 10`);

  const md: string[] = [];
  md.push(`# Job search report, ${day}`, '');
  md.push(`- Jobs fetched: ${run.discovered?.fetched ?? 0} (${run.discovered?.newJobs ?? 0} new, ${run.discovered?.closed ?? 0} closed)`);
  md.push(`- Qualified matches this run: ${(run.matched?.excellent ?? 0) + (run.matched?.strong ?? 0) + (run.matched?.possible ?? 0)} (excellent ${run.matched?.excellent ?? 0}, strong ${run.matched?.strong ?? 0}, possible ${run.matched?.possible ?? 0}); excluded ${run.matched?.excluded ?? 0}`);
  md.push(`- Applications prepared: ${run.prepared ?? 0}`);
  md.push(`- **Confirmed submissions: ${submittedToday.length}**`);
  md.push(`- Prepared, not submitted (waiting on you): ${awaiting.length}`);
  if (run.submitted?.dryRunFilled) md.push(`- Dry-run fills (nothing sent): ${run.submitted.dryRunFilled}`);
  md.push('');

  md.push('## Submitted (confirmed by the employer page)', '');
  md.push(...(submittedToday.length ? submittedToday.map((s) => `- ${s.company_name}: ${s.title} ([link](${s.application_url})). "${s.confirmation_text ?? ''}"`) : ['- None']), '');
  md.push('## Prepared, waiting on you (not submitted)', '');
  md.push(...(awaiting.length ? awaiting.map((a) => {
    const missing = json<string[]>(a.missing_fields, []);
    return `- #${a.id} ${a.company_name}: ${a.title} ([link](${a.application_url}))${missing.length ? `. Missing: ${missing.join(', ')}` : ''}${a.last_error ? `. ${a.last_error}` : ''}`;
  }) : ['- None']), '');
  md.push('## Outstanding screening questions', '');
  md.push(...(questions.length ? questions.map((x) => `- ${x.label} (${x.n} application${x.n > 1 ? 's' : ''})`) : ['- None']), '');
  md.push('## Failed, blocked or uncertain', '');
  md.push(...(blocked.length ? blocked.map((b) => `- #${b.id} ${b.company_name}: ${b.title}, **${b.state}**${b.last_error ? `: ${b.last_error}` : ''} ([link](${b.application_url}))`) : ['- None']), '');
  md.push('## Best open opportunities', '');
  md.push(...(best.length ? best.map((b) => {
    const unc = json<string[]>(b.uncertainties, []);
    return `- ${Math.round(b.total)}: ${b.company_name}, ${b.title}${b.comp_max ? ` (up to $${Math.round(b.comp_max / 1000)}k)` : ''} ([apply](${b.application_url}))${unc.length ? `. Note: ${unc.slice(0, 2).join('; ')}` : ''}`;
  }) : ['- None']), '');
  md.push('## Automation errors', '');
  md.push(...(run.errors.length ? run.errors.map((e) => `- ${e}`) : ['- None']), '');

  const markdown = md.join('\n');
  const html = `<!doctype html><meta charset="utf-8"><title>Job report ${esc(day)}</title>
<style>body{font:15px/1.5 system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;color:#1d1d1f}h1{font-size:1.5rem}h2{font-size:1.1rem;margin-top:1.6rem}a{color:#2456c7}</style>
${markdownToHtml(markdown)}`;
  const mdFile = dataPath('reports', `${day}.md`);
  fs.writeFileSync(mdFile, markdown);
  fs.writeFileSync(dataPath('reports', `${day}.html`), html);
  return { markdown, mdFile, htmlFile: path.join(path.dirname(mdFile), `${day}.html`) };
}

/** Just enough Markdown for our own reports: headings, bullets, bold, links. */
function markdownToHtml(md: string): string {
  const inline = (s: string) => esc(s)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, (_m, t, u) => `<a href="${u}" rel="noopener noreferrer">${t}</a>`);
  const out: string[] = [];
  let inList = false;
  for (const line of md.split('\n')) {
    if (line.startsWith('- ')) {
      if (!inList) { out.push('<ul>'); inList = true; }
      out.push(`<li>${inline(line.slice(2))}</li>`);
      continue;
    }
    if (inList) { out.push('</ul>'); inList = false; }
    if (line.startsWith('## ')) out.push(`<h2>${inline(line.slice(3))}</h2>`);
    else if (line.startsWith('# ')) out.push(`<h1>${inline(line.slice(2))}</h1>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (inList) out.push('</ul>');
  return out.join('\n');
}
