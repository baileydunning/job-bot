import type { DB } from '../database/db.js';
import { json, now, tx } from '../database/db.js';
import { normalizeUrl } from '../discovery/normalize.js';
import type { JobState } from '../database/repo.js';
import type { FieldPlanItem } from './answers.js';

const ALLOWED: Partial<Record<JobState, JobState[]>> = {
  Preparing: ['Needs Review', 'Approved', 'Failed', 'Archived'],
  // "Submitted" from these states only when you mark an application you sent yourself.
  'Needs Review': ['Approved', 'Archived', 'Preparing', 'Failed', 'Submitted'],
  Approved: ['Submitting', 'Needs Review', 'Archived', 'Failed', 'Submitted'],
  // Back to Approved only when the pre-submit checkpoint could not be saved, so nothing was sent.
  Submitting: ['Submitted', 'Submission Uncertain', 'Needs Review', 'Failed', 'Approved'],
  'Submission Uncertain': ['Submitted', 'Approved', 'Withdrawn'],
  Failed: ['Approved', 'Needs Review', 'Archived', 'Preparing', 'Submitted'],
  Submitted: ['Interview', 'Rejected', 'Offer', 'Withdrawn'],
  Interview: ['Interview', 'Rejected', 'Offer', 'Withdrawn'],
  Offer: ['Withdrawn', 'Rejected'],
  Archived: ['Preparing'],
};

export const SUBMITTED_STATES: JobState[] = ['Submitted', 'Interview', 'Rejected', 'Offer', 'Withdrawn'];

export interface ApplicationRow {
  id: number;
  job_id: number;
  normalized_url: string;
  state: JobState;
  mode: string | null;
  role_family: string | null;
  cover_letter: string | null;
  field_plan: string;
  missing_fields: string;
  evidence_path: string | null;
  confirmation_text: string | null;
  prepared_at: string | null;
  approved_at: string | null;
  submitted_at: string | null;
  attempts: number;
  last_error: string | null;
  source: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export function getApplication(db: DB, id: number): ApplicationRow | undefined {
  return db.prepare('SELECT * FROM applications WHERE id = ?').get(id) as ApplicationRow | undefined;
}

export function applicationForJob(db: DB, jobId: number): ApplicationRow | undefined {
  return db.prepare('SELECT * FROM applications WHERE job_id = ?').get(jobId) as ApplicationRow | undefined;
}

export function planOf(app: ApplicationRow): FieldPlanItem[] {
  return json<FieldPlanItem[]>(app.field_plan, []);
}

export class TransitionError extends Error {}

/** The only way an application changes state. Keeps jobs.status in step and writes history. */
export function transition(db: DB, appId: number, to: JobState, note?: string, extra: Record<string, unknown> = {}): ApplicationRow {
  return tx(db, () => {
    const app = getApplication(db, appId);
    if (!app) throw new TransitionError(`Application ${appId} not found`);
    const allowed = ALLOWED[app.state] ?? [];
    if (!allowed.includes(to)) throw new TransitionError(`Cannot move application ${appId} from ${app.state} to ${to}`);
    const t = now();
    const sets = ['state = ?', 'updated_at = ?'];
    const vals: unknown[] = [to, t];
    for (const [k, v] of Object.entries(extra)) {
      if (!/^[a-z_]+$/.test(k)) throw new Error(`Bad column ${k}`);
      sets.push(`${k} = ?`);
      vals.push(v);
    }
    db.prepare(`UPDATE applications SET ${sets.join(', ')} WHERE id = ?`).run(...(vals as never[]), appId);
    db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run(to, app.job_id);
    db.prepare('INSERT INTO application_events (job_id, application_id, from_state, to_state, note, created_at) VALUES (?,?,?,?,?,?)')
      .run(app.job_id, appId, app.state, to, note ?? null, t);
    return getApplication(db, appId)!;
  });
}

/** Has anything at this URL, or this job, ever been sent? */
export function alreadySubmitted(db: DB, jobId: number, url: string): boolean {
  const states = ['Submitting', 'Submitted', 'Submission Uncertain', 'Interview', 'Rejected', 'Offer', 'Withdrawn'];
  const ph = states.map(() => '?').join(',');
  const row = db.prepare(
    `SELECT 1 FROM applications WHERE (job_id = ? OR normalized_url = ?) AND state IN (${ph}) LIMIT 1`,
  ).get(jobId, normalizeUrl(url), ...states);
  return !!row;
}

export function createApplication(db: DB, jobId: number, url: string, fields: Partial<ApplicationRow>): ApplicationRow {
  const t = now();
  db.prepare(
    `INSERT INTO applications (job_id, normalized_url, state, mode, role_family, cover_letter, field_plan, missing_fields, source, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    jobId, normalizeUrl(url), 'Preparing', fields.mode ?? null, fields.role_family ?? null, fields.cover_letter ?? null,
    fields.field_plan ?? '[]', fields.missing_fields ?? '[]', fields.source ?? 'bot', t, t,
  );
  const app = applicationForJob(db, jobId)!;
  db.prepare('UPDATE jobs SET status = ? WHERE id = ?').run('Preparing', jobId);
  db.prepare('INSERT INTO application_events (job_id, application_id, from_state, to_state, note, created_at) VALUES (?,?,?,?,?,?)')
    .run(jobId, app.id, null, 'Preparing', 'Application created', t);
  return app;
}

/** Submissions in the last 24 hours, for the daily cap. */
export function submissionsInLastDay(db: DB): number {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  return (db.prepare(
    "SELECT COUNT(*) AS n FROM applications WHERE submitted_at >= ? AND source = 'bot'",
  ).get(since) as { n: number }).n + (db.prepare(
    "SELECT COUNT(*) AS n FROM applications WHERE state IN ('Submitting','Submission Uncertain') AND updated_at >= ?",
  ).get(since) as { n: number }).n;
}

/** After a crash, anything left mid-submit is uncertain. It is never retried automatically. */
export function recoverInterrupted(db: DB): number {
  const stuck = db.prepare("SELECT id FROM applications WHERE state = 'Submitting'").all() as { id: number }[];
  for (const s of stuck) transition(db, s.id, 'Submission Uncertain', 'Run ended while submitting; check the employer site or your email before retrying');
  return stuck.length;
}
