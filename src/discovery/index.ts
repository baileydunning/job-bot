import type { DB } from '../database/db.js';
import { now } from '../database/db.js';
import { getJob, listCompanies, setCompanyFlags, setJobStatus, upsertJob, type JobRow } from '../database/repo.js';
import type { Settings } from '../config/settings.js';
import { HttpError } from './http.js';
import type { FeedProvider, JobProvider, ProviderContext } from './types.js';
import { greenhouse } from './providers/greenhouse.js';
import { lever } from './providers/lever.js';
import { ashby } from './providers/ashby.js';
import { careerPage } from './providers/career-page.js';
import { remotive } from './providers/remotive.js';
import { fetchManualJob } from './providers/manual.js';

export const PROVIDERS: Record<string, JobProvider> = {
  greenhouse, lever, ashby, 'career-page': careerPage,
};
export const FEEDS: Record<string, FeedProvider> = { remotive };

const PRE_APPLICATION: JobRow['status'][] = ['Discovered', 'Matched', 'Queued'];

export interface DiscoveryStats {
  companies: number;
  fetched: number;
  newJobs: number;
  closed: number;
  errors: string[];
}

export async function runDiscovery(db: DB, settings: Settings, ctx: ProviderContext): Promise<DiscoveryStats> {
  const stats: DiscoveryStats = { companies: 0, fetched: 0, newJobs: 0, closed: 0, errors: [] };
  const excluded = new Set(settings.excludedCompanies.map((c) => c.toLowerCase()));
  const enabled = settings.providers as Record<string, boolean>;
  const runStarted = now();

  for (const company of listCompanies(db, { activeOnly: true })) {
    const key = company.provider === 'career-page' ? 'careerPages' : company.provider;
    const provider = PROVIDERS[company.provider];
    if (!provider || enabled[key] === false || excluded.has(company.name.toLowerCase())) continue;
    stats.companies++;
    try {
      const jobs = await provider.listJobs(company, ctx);
      for (const job of jobs) {
        stats.fetched++;
        if (upsertJob(db, job, company.id, runStarted).isNew) stats.newJobs++;
      }
      if (company.provider !== 'career-page') stats.closed += closeMissing(db, company.id, runStarted);
      setCompanyFlags(db, company.id, { notes: `Last fetched ${runStarted.slice(0, 10)}: ${jobs.length} postings` });
    } catch (err) {
      const msg = err instanceof HttpError && err.status === 404
        ? `${company.name}: board "${company.board_token}" not found on ${company.provider}`
        : `${company.name}: ${(err as Error).message}`;
      stats.errors.push(msg);
      setCompanyFlags(db, company.id, { notes: msg });
      ctx.log(msg);
    }
  }

  for (const [name, feed] of Object.entries(FEEDS)) {
    if (!enabled[name]) continue;
    try {
      for (const job of await feed.listFeed(ctx)) {
        if (excluded.has(job.company.toLowerCase())) continue;
        stats.fetched++;
        if (upsertJob(db, job, null, runStarted).isNew) stats.newJobs++;
      }
    } catch (err) {
      stats.errors.push(`${name}: ${(err as Error).message}`);
    }
  }
  return stats;
}

/** A job that vanished from a board we just read in full is closed. */
function closeMissing(db: DB, companyId: number, runStarted: string): number {
  const gone = db.prepare(
    "SELECT id, status FROM jobs WHERE company_id = ? AND last_seen_at < ? AND open_status = 'open'",
  ).all(companyId, runStarted) as { id: number; status: JobRow['status'] }[];
  for (const g of gone) {
    db.prepare("UPDATE jobs SET open_status = 'closed', last_checked_at = ? WHERE id = ?").run(runStarted, g.id);
    if (PRE_APPLICATION.includes(g.status)) setJobStatus(db, g.id, 'Archived', 'Posting closed');
  }
  return gone.length;
}

/** Check the board right before preparing or submitting. */
export async function verifyOpen(db: DB, jobId: number, ctx: ProviderContext): Promise<boolean | null> {
  const job = getJob(db, jobId);
  if (!job) return false;
  const provider = PROVIDERS[job.provider];
  const open = provider?.isOpen
    ? await provider.isOpen({ externalId: job.external_id, boardToken: job.board_token, applicationUrl: job.application_url }, ctx)
    : null;
  db.prepare('UPDATE jobs SET open_status = ?, last_checked_at = ? WHERE id = ?').run(
    open === null ? job.open_status : open ? 'open' : 'closed', now(), jobId,
  );
  return open;
}

export async function addManualJob(db: DB, url: string, ctx: ProviderContext, companyName?: string) {
  const job = await fetchManualJob(url, ctx, companyName);
  return upsertJob(db, job, null);
}
