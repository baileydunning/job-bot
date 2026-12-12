import { loadCandidate } from '../candidate/profile.js';
import { getSettings } from '../config/store.js';
import type { DB } from '../database/db.js';
import { json, now } from '../database/db.js';
import { addManualJob, runDiscovery } from '../discovery/index.js';
import { createHttp } from '../discovery/http.js';
import { runMatching } from '../matching/index.js';
import { prepareApplication } from '../applications/prepare.js';
import { applicationForJob, planOf, recoverInterrupted, transition } from '../applications/state.js';
import { missingRequired } from '../applications/plan.js';
import { submitApproved } from '../applications/submit.js';
import { ingestInbox, type Deferred, type IngestResult } from '../inbox/ingest.js';
import { exportSite } from '../reporting/export.js';
import { buildReport, type RunSummary } from '../reporting/report.js';
import { checkpoint } from './git.js';
import { acquireLock } from './lock.js';

export interface PipelineOptions {
  kind: 'daily' | 'submit' | 'discover' | 'match' | 'prepare';
  discover?: boolean;
  match?: boolean;
  prepare?: boolean;
  submit?: boolean;
  /** Most applications to prepare in one run. Each one reads its posting again. */
  prepareLimit?: number;
  headless?: boolean;
  log?: (m: string) => void;
  profile?: import('../candidate/profile.js').CandidateProfile;
  /** Override the HTTP client (tests). */
  ctx?: import('../discovery/types.js').ProviderContext;
}

/** One run: the daily job and the on-demand submit job share this, with different steps on. */
export async function runPipeline(db: DB, opts: PipelineOptions): Promise<RunSummary> {
  const log = opts.log ?? ((m: string) => console.log(m));
  // In a public repo's Actions log, print counts only: no companies, titles or answers.
  const detail = process.env.JOBBOT_QUIET === '1' ? () => {} : log;
  const release = acquireLock(opts.kind);
  const startedAt = now();
  const runId = Number(db.prepare("INSERT INTO automation_runs (kind, started_at, status) VALUES (?, ?, 'running')").run(opts.kind, startedAt).lastInsertRowid);
  const summary: RunSummary = { startedAt, kind: opts.kind, errors: [] };
  let inboxResults: IngestResult[] = [];
  try {
    const recovered = recoverInterrupted(db);
    if (recovered) summary.errors.push(`${recovered} application(s) were mid-submit when a run stopped; marked uncertain`);

    const deferred: Deferred = { prepare: [], apply: [], addUrls: [] };
    inboxResults = ingestInbox(db, deferred);
    for (const r of inboxResults) detail(`inbox ${r.ok ? 'ok' : 'rejected'}: ${r.message}`);
    if (inboxResults.length) log(`inbox: ${inboxResults.filter((r) => r.ok).length} applied, ${inboxResults.filter((r) => !r.ok).length} rejected`);

    const settings = getSettings(db);
    const profile = opts.profile ?? loadCandidate();
    const ctx = opts.ctx ?? createHttp({ settings, delayMs: settings.requestDelayMs, log: detail });

    for (const u of deferred.addUrls) {
      try {
        await addManualJob(db, u.url, ctx, u.company);
      } catch (err) {
        summary.errors.push(`Could not add ${u.url}: ${(err as Error).message}`);
      }
    }

    if (opts.discover) {
      const d = await runDiscovery(db, settings, ctx);
      summary.discovered = d;
      summary.errors.push(...d.errors);
      log(`discovery: ${d.fetched} fetched, ${d.newJobs} new, ${d.closed} closed, ${d.errors.length} errors`);
    }
    if (opts.match || opts.discover || deferred.addUrls.length) {
      summary.matched = runMatching(db, profile, settings);
      log(`matching: ${summary.matched.scored} scored, ${summary.matched.excellent} excellent, ${summary.matched.strong} strong`);
    }

    // Prepare what you asked for, then the best queued jobs.
    const toPrepare = [...deferred.prepare];
    if (opts.prepare) {
      const limit = opts.prepareLimit ?? 15;
      const queued = db.prepare(
        `SELECT j.id FROM jobs j JOIN job_scores s ON s.job_id = j.id
         WHERE j.status = 'Queued' AND s.excluded = 0 AND j.open_status != 'closed'
           AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)
         ORDER BY s.total DESC LIMIT ?`,
      ).all(limit) as { id: number }[];
      toPrepare.push(...queued.map((q) => q.id).filter((id) => !toPrepare.includes(id)));
    }
    let prepared = 0;
    for (const jobId of toPrepare) {
      try {
        const r = await prepareApplication(db, jobId, { ctx, profile, settings });
        if (r.status === 'prepared') prepared++;
        else detail(`prepare ${jobId}: ${r.reason}`);
      } catch (err) {
        summary.errors.push(`Preparing job ${jobId}: ${(err as Error).message}`);
      }
    }
    summary.prepared = prepared;

    // "Apply" from the dashboard: prepare if needed, then approve unless an answer is missing.
    for (const jobId of deferred.apply) {
      try {
        if (!applicationForJob(db, jobId)) {
          const r = await prepareApplication(db, jobId, { ctx, profile, settings });
          if (r.status === 'skipped') { summary.errors.push(`Apply to job ${jobId}: ${r.reason}`); continue; }
          summary.prepared = (summary.prepared ?? 0) + 1;
        }
        const app = applicationForJob(db, jobId)!;
        if (app.state === 'Approved') continue;
        if (app.state !== 'Needs Review') { summary.errors.push(`Apply to job ${jobId}: application is ${app.state}`); continue; }
        const missing = missingRequired(planOf(app));
        if (missing.length) {
          db.prepare('UPDATE applications SET last_error = ? WHERE id = ?').run(
            `You clicked Apply. Answer these in Review and approve to send: ${missing.map((m) => m.label).join(', ')}`, app.id);
        } else {
          transition(db, app.id, 'Approved', 'Approved when you clicked Apply', { approved_at: now(), last_error: null });
        }
      } catch (err) {
        summary.errors.push(`Apply to job ${jobId}: ${(err as Error).message}`);
      }
    }
    if (prepared) log(`prepared ${prepared} application(s)`);

    if (opts.submit) {
      await checkpoint(`${opts.kind}: state before submissions`);
      const sub = await submitApproved(db, { ctx, checkpoint, headless: opts.headless ?? true, log: detail });
      summary.submitted = sub;
      summary.errors.push(...sub.skipped.filter((s) => /checkpoint/.test(s)));
      log(`submissions: ${JSON.stringify(summary.submitted)}`);
    }
    db.prepare("UPDATE automation_runs SET finished_at = ?, status = 'ok', stats = ?, errors = ? WHERE id = ?")
      .run(now(), JSON.stringify(summary), JSON.stringify(summary.errors), runId);
  } catch (err) {
    summary.errors.push(`Run failed: ${(err as Error).message}`);
    db.prepare("UPDATE automation_runs SET finished_at = ?, status = 'failed', stats = ?, errors = ? WHERE id = ?")
      .run(now(), JSON.stringify(summary), JSON.stringify(summary.errors), runId);
    throw err;
  } finally {
    try {
      if (opts.kind === 'daily') {
        const report = buildReport(db, summary);
        db.prepare('UPDATE automation_runs SET report_path = ? WHERE id = ?').run(report.mdFile, runId);
      }
      exportSite(db, { lastRun: summary, inboxResults });
      await checkpoint(`${opts.kind} run ${startedAt.slice(0, 16)}`);
    } finally {
      release();
    }
  }
  return summary;
}

export function lastRuns(db: DB, n = 10) {
  const rows = db.prepare('SELECT * FROM automation_runs ORDER BY id DESC LIMIT ?').all(n) as Record<string, string>[];
  return rows.map((r) => ({
    kind: r.kind!, started_at: r.started_at!, status: r.status!, stats: json<object>(r.stats, {}), errors: json<string[]>(r.errors, []),
  }));
}
