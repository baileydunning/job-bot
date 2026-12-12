import type { DB } from './db.js';
import { json, now, tx } from './db.js';
import type { CompanyRecord, NormalizedJob } from '../discovery/types.js';
import { jobFingerprint, normalizeUrl } from '../discovery/normalize.js';

export const JOB_STATES = [
  'Discovered', 'Matched', 'Queued', 'Preparing', 'Needs Review', 'Approved', 'Submitting', 'Submitted',
  'Submission Uncertain', 'Failed', 'Interview', 'Rejected', 'Offer', 'Withdrawn', 'Archived',
] as const;
export type JobState = (typeof JOB_STATES)[number];

export interface JobRow {
  id: number;
  fingerprint: string;
  company_id: number | null;
  company_name: string;
  title: string;
  description: string;
  location: string | null;
  remote_eligibility: string;
  remote_notes: string | null;
  comp_min: number | null;
  comp_max: number | null;
  comp_currency: string | null;
  comp_interval: string | null;
  comp_raw: string | null;
  employment_type: string | null;
  seniority: string | null;
  posted_at: string | null;
  posted_at_source: string | null;
  discovered_at: string;
  last_seen_at: string;
  application_url: string;
  normalized_url: string;
  provider: string;
  external_id: string;
  board_token: string | null;
  required_skills: string;
  preferred_skills: string;
  industry: string | null;
  status: JobState;
  open_status: string;
  last_checked_at: string | null;
}

/** Providers we trust more for core fields when the same job shows up twice. */
const PROVIDER_RANK: Record<string, number> = { greenhouse: 3, lever: 3, ashby: 3, 'career-page': 2, manual: 2, remotive: 1 };

// ---------------------------------------------------------------- companies

export function listCompanies(db: DB, opts: { activeOnly?: boolean } = {}): CompanyRecord[] {
  const where = opts.activeOnly ? 'WHERE active = 1 AND excluded = 0' : '';
  return db.prepare(`SELECT * FROM companies ${where} ORDER BY name`).all() as unknown as CompanyRecord[];
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function upsertCompany(
  db: DB,
  c: { name: string; provider: CompanyRecord['provider']; boardToken?: string | null; careersUrl?: string | null; industry?: string | null; notes?: string | null },
): number {
  const slug = slugify(c.boardToken ? `${c.name}-${c.provider}` : c.name);
  db.prepare(
    `INSERT INTO companies (name, slug, provider, board_token, careers_url, industry, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(slug) DO UPDATE SET name = excluded.name, board_token = excluded.board_token,
       careers_url = excluded.careers_url, industry = COALESCE(excluded.industry, companies.industry),
       notes = COALESCE(excluded.notes, companies.notes)`,
  ).run(c.name, slug, c.provider, c.boardToken ?? null, c.careersUrl ?? null, c.industry ?? null, c.notes ?? null);
  return (db.prepare('SELECT id FROM companies WHERE slug = ?').get(slug) as { id: number }).id;
}

export function setCompanyFlags(db: DB, id: number, flags: { active?: boolean; excluded?: boolean; notes?: string }) {
  if (flags.active !== undefined) db.prepare('UPDATE companies SET active = ? WHERE id = ?').run(flags.active ? 1 : 0, id);
  if (flags.excluded !== undefined) db.prepare('UPDATE companies SET excluded = ? WHERE id = ?').run(flags.excluded ? 1 : 0, id);
  if (flags.notes !== undefined) db.prepare('UPDATE companies SET notes = ? WHERE id = ?').run(flags.notes, id);
}

// ---------------------------------------------------------------- jobs

export function upsertJob(db: DB, job: NormalizedJob, companyId: number | null, seenAt = now()): { id: number; isNew: boolean } {
  return tx(db, () => {
    const fp = jobFingerprint(job.company, job.title, job.location);
    const nurl = normalizeUrl(job.applicationUrl);
    const byId = db.prepare('SELECT * FROM jobs WHERE provider = ? AND external_id = ?').get(job.provider, job.externalId) as JobRow | undefined;
    const existing = byId
      ?? (db.prepare('SELECT * FROM jobs WHERE fingerprint = ?').get(fp) as JobRow | undefined)
      ?? (db.prepare('SELECT * FROM jobs WHERE normalized_url = ?').get(nurl) as JobRow | undefined);

    if (existing) {
      const takeOver = !byId && (PROVIDER_RANK[job.provider] ?? 0) > (PROVIDER_RANK[existing.provider] ?? 0);
      if (byId || takeOver) {
        db.prepare(
          `UPDATE jobs SET title = ?, description = ?, location = ?, remote_eligibility = ?, remote_notes = ?,
             comp_min = ?, comp_max = ?, comp_currency = ?, comp_interval = ?, comp_raw = ?, employment_type = ?,
             seniority = ?, posted_at = COALESCE(?, posted_at), posted_at_source = COALESCE(?, posted_at_source),
             application_url = ?, normalized_url = ?, provider = ?, external_id = ?, board_token = ?,
             required_skills = ?, preferred_skills = ?, industry = ?, last_seen_at = ?, open_status = 'open',
             company_id = COALESCE(?, company_id)
           WHERE id = ?`,
        ).run(
          job.title, job.description, job.location, job.remote, job.remoteNotes,
          job.compensation.min, job.compensation.max, job.compensation.currency, job.compensation.interval, job.compensation.raw,
          job.employmentType, job.seniority, job.postedAt, job.postedAtSource,
          job.applicationUrl, nurl, job.provider, job.externalId, job.boardToken,
          JSON.stringify(job.requiredSkills), JSON.stringify(job.preferredSkills), job.industry, seenAt,
          companyId, existing.id,
        );
      } else {
        db.prepare("UPDATE jobs SET last_seen_at = ?, open_status = 'open' WHERE id = ?").run(seenAt, existing.id);
      }
      linkSource(db, existing.id, job);
      return { id: existing.id, isNew: false };
    }

    const res = db.prepare(
      `INSERT INTO jobs (fingerprint, company_id, company_name, title, description, location, remote_eligibility,
         remote_notes, comp_min, comp_max, comp_currency, comp_interval, comp_raw, employment_type, seniority,
         posted_at, posted_at_source, discovered_at, last_seen_at, application_url, normalized_url, provider,
         external_id, board_token, required_skills, preferred_skills, industry, status, raw_json)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'Discovered',?)`,
    ).run(
      fp, companyId, job.company, job.title, job.description, job.location, job.remote, job.remoteNotes,
      job.compensation.min, job.compensation.max, job.compensation.currency, job.compensation.interval, job.compensation.raw,
      job.employmentType, job.seniority, job.postedAt, job.postedAtSource, seenAt, seenAt, job.applicationUrl, nurl,
      job.provider, job.externalId, job.boardToken, JSON.stringify(job.requiredSkills), JSON.stringify(job.preferredSkills),
      job.industry, job.raw ? JSON.stringify(job.raw).slice(0, 20_000) : null,
    );
    const id = Number(res.lastInsertRowid);
    linkSource(db, id, job);
    db.prepare('INSERT INTO application_events (job_id, from_state, to_state, note, created_at) VALUES (?, NULL, ?, ?, ?)')
      .run(id, 'Discovered', `Found via ${job.provider}`, seenAt);
    return { id, isNew: true };
  });
}

function linkSource(db: DB, jobId: number, job: NormalizedJob) {
  const t = now();
  db.prepare(
    `INSERT INTO job_sources (job_id, provider, external_id, url, first_seen_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider, external_id) DO UPDATE SET last_seen_at = excluded.last_seen_at, job_id = excluded.job_id`,
  ).run(jobId, job.provider, job.externalId, job.applicationUrl, t, t);
}

export function getJob(db: DB, id: number): JobRow | undefined {
  return db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined;
}

export function jobSkills(row: JobRow) {
  return { required: json<string[]>(row.required_skills, []), preferred: json<string[]>(row.preferred_skills, []) };
}

export function setJobStatus(db: DB, jobId: number, to: JobState, note?: string) {
  const row = db.prepare('SELECT status FROM jobs WHERE id = ?').get(jobId) as { status: JobState } | undefined;
  if (!row || row.status === to) return;
  db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(to, jobId);
  db.prepare('INSERT INTO application_events (job_id, from_state, to_state, note, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(jobId, row.status, to, note ?? null, now());
}
