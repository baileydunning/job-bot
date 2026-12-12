import path from 'node:path';
import type { CandidateProfile } from '../candidate/profile.js';
import type { Settings } from '../config/settings.js';
import { dataDir } from '../config/paths.js';
import type { DB } from '../database/db.js';
import { now, tx } from '../database/db.js';
import { getJob, jobSkills, setJobStatus } from '../database/repo.js';
import { verifyOpen } from '../discovery/index.js';
import { fetchGreenhouseJobWithQuestions } from '../discovery/providers/greenhouse.js';
import type { ProviderContext } from '../discovery/types.js';
import { loadScore } from '../matching/index.js';
import { buildCoverLetter, checkMaterial } from '../personalization/cover-letter.js';
import { polishWithOllama } from '../personalization/ollama.js';
import { approvedAnswers, type FieldPlanItem } from './answers.js';
import { missingRequired, needingReview, planFromGreenhouse, planStandard } from './plan.js';
import {
  alreadySubmitted, applicationForJob, createApplication, getApplication, transition, type ApplicationRow,
} from './state.js';

/** Providers whose forms we can fill automatically. Others get prepared materials and a link. */
export const AUTOMATED_PROVIDERS = new Set(['greenhouse']);

export interface PrepareDeps {
  ctx: ProviderContext;
  profile: CandidateProfile;
  settings: Settings;
}

export type PrepareResult =
  | { status: 'prepared'; app: ApplicationRow; autoApproved: boolean }
  | { status: 'skipped'; reason: string };

export function resumePath(settings: Settings): string {
  const p = process.env.JOBBOT_RESUME_PATH ?? settings.resumePath;
  return path.isAbsolute(p) ? p : path.join(dataDir(), p);
}

export async function prepareApplication(db: DB, jobId: number, deps: PrepareDeps): Promise<PrepareResult> {
  const { ctx, profile, settings } = deps;
  const job = getJob(db, jobId);
  if (!job) return { status: 'skipped', reason: 'Job not found' };
  const score = loadScore(db, jobId);
  if (!score) return { status: 'skipped', reason: 'Job has not been scored' };
  if (score.excluded) return { status: 'skipped', reason: `Excluded: ${score.exclusionReasons.join('; ')}` };

  const existing = applicationForJob(db, jobId);
  if (existing && !['Archived', 'Failed'].includes(existing.state)) return { status: 'skipped', reason: `Already ${existing.state}` };
  if (alreadySubmitted(db, jobId, job.application_url)) return { status: 'skipped', reason: 'Already submitted' };

  const open = await verifyOpen(db, jobId, ctx);
  if (open === false) {
    setJobStatus(db, jobId, 'Archived', 'Posting closed before preparing');
    return { status: 'skipped', reason: 'Posting is closed' };
  }

  const skills = jobSkills(job);
  const letterJob = { ...job, requiredSkills: skills.required, preferredSkills: skills.preferred };
  let { text: letter } = buildCoverLetter(profile, letterJob, score.roleFamily);
  const polished = await polishWithOllama(letter, profile, job, settings);
  if (polished.used) letter = polished.text;

  const approved = approvedAnswers(db);
  const planCtx = { profile, approved, resumePath: resumePath(settings), coverLetter: letter };
  let plan: FieldPlanItem[];
  const notes: string[] = [];
  if (job.provider === 'greenhouse' && job.board_token) {
    try {
      plan = planFromGreenhouse(await fetchGreenhouseJobWithQuestions(job.board_token, job.external_id, ctx), planCtx);
    } catch (err) {
      plan = planStandard(planCtx);
      notes.push(`Could not load the application questions (${(err as Error).message}); review the form yourself.`);
    }
  } else {
    plan = planStandard(planCtx);
    notes.push(`${job.provider} forms are not filled automatically yet. Use these answers and open the application link.`);
  }

  const missing = missingRequired(plan);
  const review = needingReview(plan);
  const letterCheck = checkMaterial(letter, profile, `${job.title} ${job.company_name} ${job.description}`);
  if (letterCheck.errors.length) notes.push(`Cover letter check: ${letterCheck.errors.join('; ')}`);
  if (polished.reason && settings.ollama.enabled && !polished.used) notes.push(`Ollama not used: ${polished.reason}`);

  const autoEligible =
    settings.mode === 'autonomous' && !!settings.autonomousApprovedAt &&
    score.total >= settings.autoApplyThreshold && score.autonomousBlockers.length === 0 &&
    job.remote_eligibility === 'us-remote' && AUTOMATED_PROVIDERS.has(job.provider) &&
    missing.length === 0 && review.length === 0 && letterCheck.errors.length === 0 && open === true;

  return tx(db, () => {
    let app: ApplicationRow;
    const fields = {
      mode: settings.mode,
      role_family: score.roleFamily,
      cover_letter: letter,
      field_plan: JSON.stringify(plan),
      missing_fields: JSON.stringify(missing.map((m) => m.label)),
    };
    if (existing) {
      app = transition(db, existing.id, 'Preparing', 'Re-preparing', {
        ...fields, last_error: null, evidence_path: null,
      });
    } else {
      app = createApplication(db, jobId, job.application_url, fields);
    }
    db.prepare('DELETE FROM pending_questions WHERE application_id = ?').run(app.id);
    for (const f of [...missing, ...review.filter((r) => !missing.includes(r))]) {
      db.prepare(
        `INSERT OR IGNORE INTO pending_questions (application_id, question_key, label, required, field_type, options, category, created_at)
         VALUES (?,?,?,?,?,?,?,?)`,
      ).run(app.id, f.key, f.label, f.required ? 1 : 0, f.type, JSON.stringify(f.options), f.category, now());
    }
    db.prepare('UPDATE applications SET prepared_at = ?, notes = ? WHERE id = ?').run(now(), notes.join('\n') || null, app.id);
    const next = autoEligible
      ? transition(db, app.id, 'Approved', 'Auto-approved: meets every autonomous rule', { approved_at: now() })
      : transition(db, app.id, 'Needs Review', missing.length ? `Missing: ${missing.map((m) => m.label).join(', ')}` : 'Ready for your review');
    return { status: 'prepared' as const, app: getApplication(db, next.id)!, autoApproved: autoEligible };
  });
}
