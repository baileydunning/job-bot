import fs from 'node:fs';
import path from 'node:path';
import type { Settings } from '../config/settings.js';
import { paths } from '../config/paths.js';
import { emergencyStopActive, getSettings, submissionsAllowed } from '../config/store.js';
import type { DB } from '../database/db.js';
import { now } from '../database/db.js';
import { getJob } from '../database/repo.js';
import { verifyOpen } from '../discovery/index.js';
import type { ProviderContext } from '../discovery/types.js';
import { missingRequired } from './plan.js';
import { AUTOMATED_PROVIDERS } from './prepare.js';
import { alreadySubmitted, getApplication, planOf, submissionsInLastDay, transition, type ApplicationRow } from './state.js';
import type { ApplicationAdapter } from './adapters/types.js';
import { greenhouseAdapter } from './adapters/greenhouse.js';

export const ADAPTERS: Record<string, ApplicationAdapter> = { greenhouse: greenhouseAdapter };

export interface SubmitDeps {
  ctx: ProviderContext;
  adapters?: Record<string, ApplicationAdapter>;
  /** Saves state somewhere durable (a git push in GitHub Actions). Must succeed before anything is sent. */
  checkpoint?: (message: string) => Promise<boolean>;
  headless?: boolean;
  log?: (m: string) => void;
  /** Fill forms for evidence but never submit, whatever the settings say. */
  forceDryRun?: boolean;
}

export interface SubmitStats {
  attempted: number;
  submitted: number;
  uncertain: number;
  needsReview: number;
  failed: number;
  dryRunFilled: number;
  skipped: string[];
}

export async function submitApproved(db: DB, deps: SubmitDeps, onlyAppId?: number): Promise<SubmitStats> {
  const stats: SubmitStats = { attempted: 0, submitted: 0, uncertain: 0, needsReview: 0, failed: 0, dryRunFilled: 0, skipped: [] };
  const adapters = deps.adapters ?? ADAPTERS;
  const checkpoint = deps.checkpoint ?? (async () => true);
  const log = deps.log ?? (() => {});
  const approved = db.prepare(
    `SELECT a.* FROM applications a LEFT JOIN job_scores s ON s.job_id = a.job_id
     WHERE a.state = 'Approved' ORDER BY a.approved_at ASC, s.total DESC`,
  ).all() as unknown as ApplicationRow[];

  for (const app of approved.filter((a) => onlyAppId == null || a.id === onlyAppId)) {
    const settings = getSettings(db); // re-read: the emergency stop or toggle may change mid-run
    const gate = deps.forceDryRun ? { allowed: false, reason: 'dry run requested' } : submissionsAllowed(db);
    const job = getJob(db, app.job_id)!;

    if (!AUTOMATED_PROVIDERS.has(job.provider) || !adapters[job.provider]) {
      transition(db, app.id, 'Needs Review', `Apply on the employer site (${job.provider} forms are not automated). Then mark it submitted.`);
      stats.needsReview++;
      continue;
    }
    if (alreadySubmitted(db, job.id, job.application_url)) {
      transition(db, app.id, 'Archived', 'Duplicate: this posting was already submitted');
      stats.skipped.push(`#${app.id} duplicate`);
      continue;
    }
    const missing = missingRequired(planOf(app));
    if (missing.length) {
      transition(db, app.id, 'Needs Review', `Missing: ${missing.map((m) => m.label).join(', ')}`);
      stats.needsReview++;
      continue;
    }

    if (!gate.allowed) {
      // Dry run: fill the form once for evidence, never click submit.
      if (emergencyStopActive()) { stats.skipped.push('emergency stop'); break; }
      const res = await runAdapter(db, app, job, adapters[job.provider]!, 'fill-only', deps, settings);
      const msg = res.outcome === 'filled'
        ? `Dry run filled the form and nothing was sent (${gate.reason}). Approve again after turning submissions on.`
        : `Dry run stopped: ${res.reason ?? res.outcome}`;
      // Back to review so an old approval can never turn into a real submission later by surprise.
      transition(db, app.id, 'Needs Review', msg, { evidence_path: res.evidence.at(-1) ?? null, last_error: msg });
      stats.dryRunFilled += res.outcome === 'filled' ? 1 : 0;
      continue;
    }

    if (submissionsInLastDay(db) >= settings.dailySubmissionLimit) {
      stats.skipped.push(`daily limit of ${settings.dailySubmissionLimit} reached`);
      break;
    }
    const open = await verifyOpen(db, job.id, deps.ctx);
    if (open === false) {
      transition(db, app.id, 'Failed', 'Posting closed before submission');
      stats.failed++;
      continue;
    }

    // Record intent durably before touching the form. If this run dies after the
    // click, the next run sees "Submitting" and marks it uncertain instead of resending.
    transition(db, app.id, 'Submitting', 'Starting submission', { attempts: app.attempts + 1 });
    if (!(await checkpoint(`Submitting application ${app.id}`))) {
      transition(db, app.id, 'Approved', 'Could not save state before submitting; nothing was sent');
      stats.skipped.push(`#${app.id} checkpoint failed`);
      break;
    }
    if (emergencyStopActive() || !submissionsAllowed(db).allowed) {
      transition(db, app.id, 'Approved', 'Stopped before submitting; nothing was sent');
      stats.skipped.push('stopped');
      break;
    }

    stats.attempted++;
    log(`Submitting application ${app.id}`);
    const res = await runAdapter(db, app, job, adapters[job.provider]!, 'submit', deps, settings);
    const evidence = res.evidence.at(-1) ?? null;
    if (res.outcome === 'submitted') {
      transition(db, app.id, 'Submitted', `Confirmed: ${res.confirmationText ?? ''}`.trim(), {
        submitted_at: now(), evidence_path: evidence, confirmation_text: res.confirmationText ?? null, last_error: null,
      });
      stats.submitted++;
    } else if (res.clickedSubmit || res.outcome === 'uncertain') {
      transition(db, app.id, 'Submission Uncertain', res.reason, { evidence_path: evidence, last_error: res.reason ?? null });
      stats.uncertain++;
    } else if (res.outcome === 'blocked' || res.outcome === 'filled') {
      transition(db, app.id, 'Needs Review', `${res.reason ?? 'Needs a person'}. Open the application and submit it yourself, then mark it submitted.`, {
        evidence_path: evidence, last_error: res.reason ?? null,
      });
      stats.needsReview++;
    } else {
      transition(db, app.id, 'Failed', res.reason, { evidence_path: evidence, last_error: res.reason ?? null });
      stats.failed++;
    }
    await checkpoint(`Application ${app.id}: ${getApplication(db, app.id)!.state}`);
  }
  return stats;
}

async function runAdapter(
  db: DB, app: ApplicationRow, job: NonNullable<ReturnType<typeof getJob>>, adapter: ApplicationAdapter,
  mode: 'fill-only' | 'submit', deps: SubmitDeps, _settings: Settings,
) {
  const letterFile = app.cover_letter ? path.join(paths.materials(), `${app.id}-cover-letter.txt`) : null;
  if (letterFile) fs.writeFileSync(letterFile, app.cover_letter!);
  return adapter.run(
    { id: job.id, applicationId: app.id, url: job.application_url, company: job.company_name, title: job.title },
    planOf(app),
    { mode, evidenceDir: paths.evidence(), coverLetterFile: letterFile, headless: deps.headless ?? true },
  );
}

/**
 * Assisted mode on your own computer: fill the form in a visible browser and wait for
 * you to review and press Submit yourself (this is also the way through a CAPTCHA).
 */
export async function handoffApplication(db: DB, appId: number, deps: SubmitDeps): Promise<string> {
  const app = getApplication(db, appId);
  if (!app) throw new Error(`Application ${appId} not found`);
  if (!['Approved', 'Needs Review', 'Failed'].includes(app.state)) throw new Error(`Application ${appId} is ${app.state}`);
  const job = getJob(db, app.job_id)!;
  const adapter = (deps.adapters ?? ADAPTERS)[job.provider];
  if (!adapter) throw new Error(`No form adapter for ${job.provider}. Open ${job.application_url} and apply there.`);
  if (alreadySubmitted(db, job.id, job.application_url)) throw new Error('This posting was already submitted');
  const missing = missingRequired(planOf(app));
  if (missing.length) throw new Error(`Answer these first: ${missing.map((m) => m.label).join(', ')}`);
  if (emergencyStopActive()) throw new Error('Emergency stop is active');

  if (app.state === 'Needs Review') transition(db, app.id, 'Approved', 'Approved for assisted submission', { approved_at: now() });
  if (app.state === 'Failed') { transition(db, app.id, 'Needs Review', 'Assisted retry'); transition(db, app.id, 'Approved', 'Approved for assisted submission', { approved_at: now() }); }
  transition(db, app.id, 'Submitting', 'Assisted: waiting for you in the browser', { attempts: app.attempts + 1 });
  if (deps.checkpoint && !(await deps.checkpoint(`Assisted submission ${app.id}`))) {
    transition(db, app.id, 'Approved', 'Could not save state first; nothing was sent');
    throw new Error('Could not save state before opening the form');
  }
  const current = getApplication(db, app.id)!;
  const letterFile = current.cover_letter ? path.join(paths.materials(), `${app.id}-cover-letter.txt`) : null;
  if (letterFile) fs.writeFileSync(letterFile, current.cover_letter!);
  const res = await adapter.run(
    { id: job.id, applicationId: app.id, url: job.application_url, company: job.company_name, title: job.title },
    planOf(current),
    { mode: 'handoff', evidenceDir: paths.evidence(), coverLetterFile: letterFile, headless: false },
  );
  const evidence = res.evidence.at(-1) ?? null;
  if (res.outcome === 'submitted') {
    transition(db, app.id, 'Submitted', `Confirmed: ${res.confirmationText ?? ''}`, { submitted_at: now(), evidence_path: evidence, confirmation_text: res.confirmationText ?? null });
  } else if (res.outcome === 'blocked' && !res.clickedSubmit) {
    transition(db, app.id, 'Needs Review', res.reason, { evidence_path: evidence, last_error: res.reason ?? null });
  } else {
    transition(db, app.id, 'Submission Uncertain', res.reason ?? 'No confirmation seen', { evidence_path: evidence, last_error: res.reason ?? null });
  }
  await deps.checkpoint?.(`Assisted submission ${app.id} finished`);
  return getApplication(db, app.id)!.state;
}
