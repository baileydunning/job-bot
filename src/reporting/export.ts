import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { emergencyStopActive, getSettings } from '../config/store.js';
import type { DB } from '../database/db.js';
import { json } from '../database/db.js';
import { loadScore } from '../matching/index.js';
import type { JobRow } from '../database/repo.js';
import type { ApplicationRow } from '../applications/state.js';
import type { IngestResult } from '../inbox/ingest.js';

/**
 * Writes the JSON the dashboard reads. It lands in the private data repo, never on Pages.
 * Files are only rewritten when their content changes, to keep git history small.
 */
export function siteDir() {
  return path.dirname(dataPath('site', '.keep'));
}

function write(rel: string, data: unknown) {
  const file = path.join(siteDir(), rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const body = JSON.stringify(data, null, 1);
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === body) return;
  fs.writeFileSync(file, body);
}

const RESPONSE_STATES = ['Interview', 'Rejected', 'Offer'];
const SENT_STATES = ['Submitted', 'Interview', 'Rejected', 'Offer', 'Withdrawn'];

export function computeOverview(db: DB) {
  const count = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...(args as never[])) as { n: number }).n;
  const sent = count(`SELECT COUNT(*) n FROM applications WHERE state IN (${SENT_STATES.map(() => '?').join(',')})`, ...SENT_STATES);
  const responses = count(`SELECT COUNT(*) n FROM applications WHERE state IN (${RESPONSE_STATES.map(() => '?').join(',')})`, ...RESPONSE_STATES);
  const group = (col: string) => db.prepare(
    `SELECT COALESCE(${col}, 'unknown') k, COUNT(*) n FROM applications a JOIN jobs j ON j.id = a.job_id
     LEFT JOIN job_scores s ON s.job_id = j.id
     WHERE a.state IN (${SENT_STATES.map(() => '?').join(',')}) GROUP BY k ORDER BY n DESC`,
  ).all(...SENT_STATES) as { k: string; n: number }[];
  return {
    jobsDiscovered: count('SELECT COUNT(*) n FROM jobs'),
    qualifiedMatches: count("SELECT COUNT(*) n FROM job_scores WHERE excluded = 0 AND band IN ('excellent','strong','possible')"),
    applicationsSubmitted: sent,
    awaitingReview: count("SELECT COUNT(*) n FROM applications WHERE state = 'Needs Review'"),
    approvedWaiting: count("SELECT COUNT(*) n FROM applications WHERE state = 'Approved'"),
    uncertain: count("SELECT COUNT(*) n FROM applications WHERE state = 'Submission Uncertain'"),
    recruiterResponses: responses,
    interviews: count("SELECT COUNT(*) n FROM applications WHERE state = 'Interview'"),
    rejections: count("SELECT COUNT(*) n FROM applications WHERE state = 'Rejected'"),
    offers: count("SELECT COUNT(*) n FROM applications WHERE state = 'Offer'"),
    responseRate: sent ? Math.round((responses / sent) * 1000) / 10 : 0,
    byIndustry: group('j.industry'),
    byRole: group('s.role_family'),
    byProvider: group('j.provider'),
  };
}

export function exportSite(db: DB, opts: { lastRun?: unknown; inboxResults?: IngestResult[] } = {}) {
  const settings = getSettings(db);
  const since = new Date(Date.now() - 14 * 86_400_000).toISOString();
  const jobs = db.prepare(
    `SELECT j.*, s.total, s.band, s.excluded FROM jobs j LEFT JOIN job_scores s ON s.job_id = j.id
     WHERE j.status != 'Archived' OR j.last_seen_at >= ? OR EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)
     ORDER BY COALESCE(s.total, 0) DESC LIMIT 600`,
  ).all(since) as unknown as (JobRow & { total: number | null; band: string | null; excluded: number | null })[];

  write('jobs.json', jobs.map((j) => ({
    id: j.id, company: j.company_name, title: j.title, location: j.location, remote: j.remote_eligibility,
    compMin: j.comp_min, compMax: j.comp_max, postedAt: j.posted_at, discoveredAt: j.discovered_at,
    status: j.status, open: j.open_status, score: j.total, band: j.band, excluded: !!j.excluded,
    url: j.application_url, industry: j.industry, provider: j.provider,
  })));

  for (const j of jobs) {
    const events = db.prepare('SELECT from_state, to_state, note, created_at FROM application_events WHERE job_id = ? ORDER BY id').all(j.id);
    write(`jobs/${j.id}.json`, {
      id: j.id, company: j.company_name, title: j.title, description: j.description, location: j.location,
      remote: j.remote_eligibility, remoteNotes: j.remote_notes, compMin: j.comp_min, compMax: j.comp_max, compRaw: j.comp_raw,
      employmentType: j.employment_type, seniority: j.seniority, postedAt: j.posted_at, postedAtSource: j.posted_at_source,
      discoveredAt: j.discovered_at, url: j.application_url, provider: j.provider, industry: j.industry, status: j.status,
      requiredSkills: json(j.required_skills, []), preferredSkills: json(j.preferred_skills, []),
      score: loadScore(db, j.id), events,
    });
  }

  const apps = db.prepare(
    `SELECT a.*, j.company_name, j.title, j.application_url, j.provider, s.total FROM applications a
     JOIN jobs j ON j.id = a.job_id LEFT JOIN job_scores s ON s.job_id = a.job_id ORDER BY a.updated_at DESC`,
  ).all() as unknown as (ApplicationRow & { company_name: string; title: string; application_url: string; provider: string; total: number | null })[];
  write('applications.json', apps.map((a) => ({
    id: a.id, jobId: a.job_id, company: a.company_name, title: a.title, url: a.application_url, provider: a.provider,
    score: a.total, state: a.state, roleFamily: a.role_family, coverLetter: a.cover_letter,
    // The résumé path is local to the runner; show only its file name.
    fields: json<{ category: string; value: string | null }[]>(a.field_plan, []).map((f) =>
      f.category === 'resume' && f.value ? { ...f, value: path.basename(f.value) } : f,
    ),
    missing: json(a.missing_fields, []), notes: a.notes, lastError: a.last_error,
    evidence: a.evidence_path ? path.relative(path.dirname(siteDir()), a.evidence_path) : null,
    confirmation: a.confirmation_text, preparedAt: a.prepared_at, approvedAt: a.approved_at, submittedAt: a.submitted_at,
    updatedAt: a.updated_at, source: a.source, attempts: a.attempts,
  })));

  write('answers.json', db.prepare('SELECT question_key key, question_label label, answer, category, sensitive, approved, updated_at FROM application_answers ORDER BY question_label').all());
  write('companies.json', db.prepare('SELECT id, name, provider, board_token, careers_url, industry, active, excluded, notes FROM companies ORDER BY name').all());

  const resultsFile = path.join(siteDir(), 'inbox-results.json');
  const prev = fs.existsSync(resultsFile) ? json<unknown[]>(fs.readFileSync(resultsFile, 'utf8'), []) : [];
  const fresh = (opts.inboxResults ?? []).map((r) => ({ file: r.file, ok: r.ok, message: r.message, at: new Date().toISOString() }));
  write('inbox-results.json', [...fresh, ...prev].slice(0, 100));

  const reports = fs.existsSync(dataPath('reports', '.keep').replace(/\.keep$/, ''))
    ? fs.readdirSync(path.dirname(dataPath('reports', '.keep'))).filter((f) => f.endsWith('.md')).sort().reverse()
    : [];
  const { autonomousApprovedAt: _a, ...publicSettings } = settings;
  write('summary.json', {
    generatedAt: new Date().toISOString(),
    overview: computeOverview(db),
    settings: { ...publicSettings, autonomousApproved: !!settings.autonomousApprovedAt },
    emergencyStop: emergencyStopActive(),
    lastRun: opts.lastRun ?? null,
    reports: reports.slice(0, 60),
  });
}
