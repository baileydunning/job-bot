import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { dataPath } from '../config/paths.js';
import { SettingsSchema } from '../config/settings.js';
import { getSettings, updateSettings } from '../config/store.js';
import type { DB } from '../database/db.js';
import { now, tx } from '../database/db.js';
import { setCompanyFlags, setJobStatus, upsertCompany } from '../database/repo.js';
import { importApplicationsCsv } from '../database/csv.js';
import { approvedAnswers, questionKey, saveAnswer, type FieldPlanItem } from '../applications/answers.js';
import { missingRequired } from '../applications/plan.js';
import { applicationForJob, getApplication, planOf, transition, type ApplicationRow } from '../applications/state.js';

/**
 * Decisions arrive as small JSON files in data/inbox, written by the dashboard through
 * the GitHub API. Only this process changes the database, so there are no write races.
 */
const FieldEdits = z.record(z.string(), z.string().nullable());
const id = z.number().int().positive();

export const Decision = z.discriminatedUnion('type', [
  z.object({ type: z.literal('approve'), applicationId: id, coverLetter: z.string().max(10_000).optional(), fields: FieldEdits.optional(), saveAnswers: z.array(z.string()).optional() }),
  z.object({ type: z.literal('save'), applicationId: id, coverLetter: z.string().max(10_000).optional(), fields: FieldEdits.optional(), saveAnswers: z.array(z.string()).optional() }),
  z.object({ type: z.literal('reject'), applicationId: id.optional(), jobId: id.optional(), reason: z.string().max(500).optional() }),
  z.object({ type: z.literal('prepare'), jobId: id }),
  // One click: prepare, approve if nothing is missing, and send (subject to the submission switch).
  z.object({ type: z.literal('apply'), jobId: id }),
  z.object({ type: z.literal('retry'), applicationId: id }),
  z.object({ type: z.literal('mark-submitted'), applicationId: id, note: z.string().max(500).optional() }),
  z.object({ type: z.literal('resolve-uncertain'), applicationId: id, outcome: z.enum(['submitted', 'not-submitted']) }),
  z.object({ type: z.literal('status'), applicationId: id, state: z.enum(['Interview', 'Rejected', 'Offer', 'Withdrawn']), note: z.string().max(500).optional() }),
  z.object({ type: z.literal('answer'), label: z.string().min(1).max(500), answer: z.string().max(5000), approved: z.boolean(), key: z.string().optional() }),
  z.object({ type: z.literal('delete-answer'), key: z.string() }),
  // A plain record: zod partials would fill in defaults and silently reset other settings.
  z.object({ type: z.literal('settings'), patch: z.record(z.string(), z.unknown()) }),
  z.object({ type: z.literal('enable-autonomous'), confirm: z.literal('I understand that approved jobs will be submitted without asking me') }),
  z.object({ type: z.literal('disable-autonomous') }),
  z.object({ type: z.literal('exclude-company'), name: z.string().min(1) }),
  z.object({
    type: z.literal('company'), name: z.string().min(1), provider: z.enum(['greenhouse', 'lever', 'ashby', 'career-page']),
    boardToken: z.string().optional(), careersUrl: z.string().url().optional(), industry: z.string().optional(), active: z.boolean().optional(),
  }),
  z.object({ type: z.literal('add-job-url'), url: z.string().url(), company: z.string().optional() }),
  z.object({ type: z.literal('import-csv'), csv: z.string().max(2_000_000) }),
]);
export type Decision = z.infer<typeof Decision>;

export interface IngestResult {
  file: string;
  ok: boolean;
  message: string;
  decision?: Decision;
}

/** Decisions that need the network run after ingest, in the pipeline. */
export interface Deferred {
  prepare: number[];
  apply: number[];
  addUrls: { url: string; company?: string }[];
}

export function inboxDir() {
  return path.dirname(dataPath('inbox', '.keep'));
}

export function ingestInbox(db: DB, deferred: Deferred = { prepare: [], apply: [], addUrls: [] }): IngestResult[] {
  const dir = inboxDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  const results: IngestResult[] = [];
  for (const file of files) {
    const full = path.join(dir, file);
    let result: IngestResult;
    try {
      const decision = Decision.parse(JSON.parse(fs.readFileSync(full, 'utf8')));
      const message = tx(db, () => apply(db, decision, deferred));
      result = { file, ok: true, message, decision };
    } catch (err) {
      result = { file, ok: false, message: err instanceof z.ZodError ? `Invalid decision: ${err.issues.map((i) => i.message).join('; ')}` : (err as Error).message };
    }
    results.push(result);
    const dest = path.join(dir, result.ok ? 'processed' : 'rejected', new Date().toISOString().slice(0, 7));
    fs.mkdirSync(dest, { recursive: true });
    const body = { ...JSON.parse(safeRead(full) || '{}'), _result: { ok: result.ok, message: result.message, at: now() } };
    fs.writeFileSync(path.join(dest, file), JSON.stringify(body, null, 2));
    fs.rmSync(full, { force: true });
  }
  return results;
}

function safeRead(f: string) {
  try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
}

function mustApp(db: DB, appId: number): ApplicationRow {
  const app = getApplication(db, appId);
  if (!app) throw new Error(`Application ${appId} not found`);
  return app;
}

function apply(db: DB, d: Decision, deferred: Deferred): string {
  switch (d.type) {
    case 'approve':
    case 'save': {
      const app = mustApp(db, d.applicationId);
      if (!['Needs Review', 'Approved', 'Failed'].includes(app.state)) throw new Error(`Application ${app.id} is ${app.state}; it can no longer be edited`);
      const plan = applyEdits(db, app, d.fields ?? {}, d.saveAnswers ?? []);
      const letter = d.coverLetter ?? app.cover_letter;
      const missing = missingRequired(plan);
      db.prepare('UPDATE applications SET field_plan = ?, cover_letter = ?, missing_fields = ?, updated_at = ? WHERE id = ?')
        .run(JSON.stringify(plan), letter, JSON.stringify(missing.map((m) => m.label)), now(), app.id);
      if (d.type === 'save') return `Saved edits to application ${app.id}`;
      if (missing.length) {
        const msg = `Saved your edits, but it cannot be approved yet. Missing: ${missing.map((m) => m.label).join(', ')}`;
        db.prepare('UPDATE applications SET last_error = ? WHERE id = ?').run(msg, app.id);
        return msg;
      }
      if (app.state !== 'Approved') {
        if (app.state === 'Failed') transition(db, app.id, 'Needs Review', 'Edited after failure');
        transition(db, app.id, 'Approved', 'Approved by you', { approved_at: now(), last_error: null });
      }
      return `Approved application ${app.id}`;
    }
    case 'reject': {
      if (d.applicationId) {
        const app = mustApp(db, d.applicationId);
        transition(db, app.id, 'Archived', d.reason ? `Rejected by you: ${d.reason}` : 'Rejected by you');
        return `Archived application ${app.id}`;
      }
      if (d.jobId) {
        const app = applicationForJob(db, d.jobId);
        if (app) transition(db, app.id, 'Archived', 'Rejected by you');
        else setJobStatus(db, d.jobId, 'Archived', d.reason ? `Rejected by you: ${d.reason}` : 'Rejected by you');
        return `Archived job ${d.jobId}`;
      }
      throw new Error('reject needs applicationId or jobId');
    }
    case 'prepare':
      deferred.prepare.push(d.jobId);
      return `Will prepare job ${d.jobId}`;
    case 'apply':
      deferred.apply.push(d.jobId);
      return `Applying to job ${d.jobId}`;
    case 'retry': {
      const app = mustApp(db, d.applicationId);
      if (app.state !== 'Failed') throw new Error(`Only failed applications can be retried (this one is ${app.state})`);
      transition(db, app.id, 'Needs Review', 'Retry requested; approve again to send');
      return `Application ${app.id} is back in review`;
    }
    case 'mark-submitted': {
      const app = mustApp(db, d.applicationId);
      transition(db, app.id, 'Submitted', d.note ?? 'Marked submitted by you', { submitted_at: now() });
      db.prepare("UPDATE applications SET source = 'manual' WHERE id = ?").run(app.id);
      return `Application ${app.id} marked submitted`;
    }
    case 'resolve-uncertain': {
      const app = mustApp(db, d.applicationId);
      if (app.state !== 'Submission Uncertain') throw new Error(`Application ${app.id} is ${app.state}, not uncertain`);
      if (d.outcome === 'submitted') transition(db, app.id, 'Submitted', 'Confirmed by you', { submitted_at: app.submitted_at ?? now() });
      else transition(db, app.id, 'Approved', 'You confirmed it was not sent; it will be submitted again', { approved_at: now() });
      return `Application ${app.id} resolved as ${d.outcome}`;
    }
    case 'status': {
      const app = mustApp(db, d.applicationId);
      transition(db, app.id, d.state, d.note);
      return `Application ${app.id} is now ${d.state}`;
    }
    case 'answer': {
      const key = saveAnswer(db, { label: d.label, answer: d.answer, approved: d.approved, key: d.key });
      const n = d.approved ? fillPendingFromAnswers(db) : 0;
      return `Saved answer "${key}"${n ? `; filled ${n} waiting applications` : ''}`;
    }
    case 'delete-answer':
      db.prepare('DELETE FROM application_answers WHERE question_key = ?').run(d.key);
      return `Deleted answer "${d.key}"`;
    case 'settings': {
      const known = new Set(Object.keys(SettingsSchema.shape));
      const patch = Object.fromEntries(Object.entries(d.patch).filter(([k]) => known.has(k) && k !== 'autonomousApprovedAt'));
      const ignored = Object.keys(d.patch).filter((k) => !(k in patch));
      updateSettings(db, patch);
      return `Settings updated${ignored.length ? ` (ignored: ${ignored.join(', ')})` : ''}`;
    }
    case 'enable-autonomous':
      updateSettings(db, { autonomousApprovedAt: now(), mode: 'autonomous' }, { allowAutonomousApproval: true });
      return 'Autonomous mode approved and enabled';
    case 'disable-autonomous':
      updateSettings(db, { autonomousApprovedAt: null, mode: getSettings(db).mode === 'autonomous' ? 'assisted' : getSettings(db).mode }, { allowAutonomousApproval: true });
      return 'Autonomous mode turned off';
    case 'exclude-company': {
      const s = getSettings(db);
      if (!s.excludedCompanies.includes(d.name)) updateSettings(db, { excludedCompanies: [...s.excludedCompanies, d.name] });
      const c = db.prepare('SELECT id FROM companies WHERE lower(name) = lower(?)').all(d.name) as { id: number }[];
      for (const row of c) setCompanyFlags(db, row.id, { excluded: true });
      return `Excluded ${d.name}`;
    }
    case 'company': {
      if (d.provider === 'career-page' ? !d.careersUrl : !d.boardToken) throw new Error('A board token (or careers URL for career pages) is required');
      const cid = upsertCompany(db, { name: d.name, provider: d.provider, boardToken: d.boardToken, careersUrl: d.careersUrl, industry: d.industry });
      if (d.active !== undefined) setCompanyFlags(db, cid, { active: d.active });
      return `Saved company ${d.name}`;
    }
    case 'add-job-url':
      deferred.addUrls.push({ url: d.url, company: d.company });
      return `Will fetch ${d.url}`;
    case 'import-csv': {
      const r = importApplicationsCsv(db, d.csv);
      return `Imported ${r.imported} application(s)${r.skipped.length ? `; skipped ${r.skipped.length}: ${r.skipped.slice(0, 5).join('; ')}` : ''}`;
    }
  }
}

function applyEdits(db: DB, app: ApplicationRow, fields: Record<string, string | null>, save: string[]): FieldPlanItem[] {
  const plan = planOf(app);
  for (const [rawKey, value] of Object.entries(fields)) {
    const key = plan.some((p) => p.key === rawKey) ? rawKey : questionKey(rawKey);
    const item = plan.find((p) => p.key === key);
    if (!item) throw new Error(`Application ${app.id} has no question "${rawKey}"`);
    if (value && (item.type === 'select' || item.type === 'multiselect') && item.options.length) {
      const bad = value.split('|').filter((v) => !item.options.includes(v));
      if (bad.length) throw new Error(`"${bad.join(', ')}" is not an option for "${item.label}"`);
    }
    if (item.type === 'file' && item.category === 'resume') throw new Error('The résumé file is set in settings, not per application');
    item.value = value === '' ? null : value;
    item.source = item.value == null ? null : 'user';
    item.needsReview = item.required && item.value == null;
    item.note = item.value == null ? (item.required ? 'Needs your answer' : 'Left blank') : 'Set by you';
  }
  for (const k of save) {
    const item = plan.find((p) => p.key === k || p.key === questionKey(k));
    if (item?.value) saveAnswer(db, { label: item.label, key: item.key, answer: item.value, approved: true });
  }
  db.prepare('DELETE FROM pending_questions WHERE application_id = ?').run(app.id);
  for (const f of plan.filter((p) => p.needsReview)) {
    db.prepare(
      `INSERT OR IGNORE INTO pending_questions (application_id, question_key, label, required, field_type, options, category, created_at)
       VALUES (?,?,?,?,?,?,?,?)`,
    ).run(app.id, f.key, f.label, f.required ? 1 : 0, f.type, JSON.stringify(f.options), f.category, now());
  }
  return plan;
}

/** When you approve a reusable answer, fill it into every application that is waiting on it. */
export function fillPendingFromAnswers(db: DB): number {
  const answers = approvedAnswers(db);
  let filled = 0;
  const apps = db.prepare("SELECT * FROM applications WHERE state = 'Needs Review'").all() as unknown as ApplicationRow[];
  for (const app of apps) {
    const edits: Record<string, string> = {};
    for (const item of planOf(app)) {
      const a = answers.get(item.key);
      if (item.value == null && a?.answer && (!item.options.length || a.answer.split('|').every((v) => item.options.includes(v)))) edits[item.key] = a.answer;
    }
    if (Object.keys(edits).length) {
      const plan = applyEdits(db, app, edits, []);
      for (const item of plan) if (edits[item.key]) item.source = 'approved';
      db.prepare('UPDATE applications SET field_plan = ?, missing_fields = ? WHERE id = ?')
        .run(JSON.stringify(plan), JSON.stringify(missingRequired(plan).map((m) => m.label)), app.id);
      filled++;
    }
  }
  return filled;
}
