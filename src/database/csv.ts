import type { DB } from './db.js';
import { now, tx } from './db.js';
import { jobFingerprint, normalizeUrl } from '../discovery/normalize.js';
import { JOB_STATES, type JobState } from './repo.js';

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  // Guard against spreadsheet formula injection from scraped text.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function exportApplicationsCsv(db: DB): string {
  const rows = db.prepare(
    `SELECT j.company_name company, j.title, j.application_url url, a.state status, a.submitted_at applied_at,
            j.comp_min, j.comp_max, j.industry, s.total score, a.source, a.notes
     FROM applications a JOIN jobs j ON j.id = a.job_id LEFT JOIN job_scores s ON s.job_id = j.id ORDER BY a.created_at`,
  ).all() as Record<string, unknown>[];
  const cols = ['company', 'title', 'url', 'status', 'applied_at', 'comp_min', 'comp_max', 'industry', 'score', 'source', 'notes'];
  return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n') + '\n';
}

/**
 * Import your existing history. Columns (header row, any order): company, title, url,
 * status, applied_at, notes. Imported rows also block the bot from applying to the same URL again.
 */
export function importApplicationsCsv(db: DB, text: string): { imported: number; skipped: string[] } {
  const [header, ...rows] = parseCsv(text);
  if (!header) return { imported: 0, skipped: ['empty file'] };
  const idx = (name: string) => header.findIndex((h) => h.trim().toLowerCase().replace(/\s+/g, '_') === name);
  const col = { company: idx('company'), title: idx('title'), url: idx('url'), status: idx('status'), applied: idx('applied_at'), notes: idx('notes') };
  if (col.company < 0 || col.title < 0) throw new Error('CSV needs at least "company" and "title" columns');
  const skipped: string[] = [];
  let imported = 0;
  tx(db, () => {
    for (const [i, r] of rows.entries()) {
      const company = r[col.company]?.trim();
      const title = r[col.title]?.trim();
      if (!company || !title) { skipped.push(`row ${i + 2}: missing company or title`); continue; }
      const url = (col.url >= 0 && r[col.url]?.trim()) || `import:${company}:${title}`;
      const statusRaw = (col.status >= 0 && r[col.status]?.trim()) || 'Submitted';
      const state = (JOB_STATES.find((s) => s.toLowerCase() === statusRaw.toLowerCase()) ?? 'Submitted') as JobState;
      const appliedAt = (col.applied >= 0 && r[col.applied]?.trim()) || null;
      const nurl = normalizeUrl(url);
      const fp = jobFingerprint(company, title, null);
      const t = now();
      let job = db.prepare('SELECT id FROM jobs WHERE normalized_url = ? OR fingerprint = ?').get(nurl, fp) as { id: number } | undefined;
      if (!job) {
        db.prepare(
          `INSERT INTO jobs (fingerprint, company_name, title, discovered_at, last_seen_at, application_url, normalized_url, provider, external_id, status, open_status)
           VALUES (?,?,?,?,?,?,?,'import',?,?,'unknown')`,
        ).run(fp, company, title, t, t, url, nurl, nurl, state);
        job = db.prepare('SELECT id FROM jobs WHERE fingerprint = ?').get(fp) as { id: number };
      }
      if (db.prepare('SELECT 1 FROM applications WHERE job_id = ?').get(job.id)) { skipped.push(`row ${i + 2}: already tracked`); continue; }
      const submittedAt = appliedAt && !Number.isNaN(Date.parse(appliedAt)) ? new Date(appliedAt).toISOString() : null;
      db.prepare(
        `INSERT INTO applications (job_id, normalized_url, state, source, submitted_at, notes, created_at, updated_at)
         VALUES (?,?,?,'import',?,?,?,?)`,
      ).run(job.id, nurl, state, submittedAt, (col.notes >= 0 && r[col.notes]) || null, t, t);
      db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(state, job.id);
      imported++;
    }
  });
  return { imported, skipped };
}
