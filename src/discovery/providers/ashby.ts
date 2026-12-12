import { buildJob } from '../build.js';
import { HttpError } from '../http.js';
import type { CompanyRecord, JobProvider, NormalizedJob, ProviderContext } from '../types.js';

/** Public posting API: https://developers.ashbyhq.com/docs/public-job-posting-api */
const API = 'https://api.ashbyhq.com/posting-api/job-board';

export interface AshbyJob {
  id: string;
  title: string;
  location?: string;
  secondaryLocations?: { location: string }[];
  employmentType?: string;
  isRemote?: boolean;
  workplaceType?: string;
  isListed?: boolean;
  descriptionPlain?: string;
  descriptionHtml?: string;
  publishedAt?: string;
  jobUrl: string;
  applyUrl?: string;
  compensation?: {
    compensationTierSummary?: string;
    summaryComponents?: { compensationType: string; interval?: string; currencyCode?: string; minValue?: number; maxValue?: number }[];
  };
}

export function ashbyToJob(j: AshbyJob, board: string, companyName: string, ctx: ProviderContext, industry?: string | null): NormalizedJob {
  const salary = j.compensation?.summaryComponents?.find((c) => c.compensationType === 'Salary');
  const hourly = salary?.interval?.includes('HOUR');
  const mult = hourly ? 2080 : 1;
  const locs = [j.location, ...(j.secondaryLocations ?? []).map((s) => s.location)].filter(Boolean).join('; ');
  return buildJob(
    {
      provider: 'ashby',
      externalId: j.id,
      boardToken: board,
      company: companyName,
      title: j.title,
      descriptionHtml: j.descriptionHtml ?? null,
      descriptionText: j.descriptionHtml ? null : j.descriptionPlain ?? '',
      location: locs || null,
      workplaceHint: j.workplaceType ?? (j.isRemote ? 'remote' : null),
      employmentHint: j.employmentType ?? null,
      compensation: salary && (salary.minValue || salary.maxValue)
        ? { min: salary.minValue ? salary.minValue * mult : null, max: salary.maxValue ? salary.maxValue * mult : null, currency: salary.currencyCode ?? null, interval: hourly ? 'hour' : 'year', raw: j.compensation?.compensationTierSummary ?? null }
        : null,
      compensationText: j.compensation?.compensationTierSummary ?? null,
      postedAt: j.publishedAt ?? null,
      postedAtSource: j.publishedAt ? 'ashby.publishedAt' : null,
      applicationUrl: j.applyUrl ?? j.jobUrl,
      companyIndustry: industry,
      raw: { jobUrl: j.jobUrl },
    },
    ctx.settings,
  );
}

const boardCache = new Map<string, Promise<{ jobs: AshbyJob[] }>>();

function fetchBoard(board: string, ctx: ProviderContext) {
  let p = boardCache.get(board);
  if (!p) {
    p = ctx.fetchJson<{ jobs: AshbyJob[] }>(`${API}/${encodeURIComponent(board)}?includeCompensation=true`);
    boardCache.set(board, p);
    p.catch(() => boardCache.delete(board));
  }
  return p;
}

export const ashby: JobProvider = {
  name: 'ashby',
  async listJobs(company: CompanyRecord, ctx) {
    if (!company.board_token) return [];
    const data = await fetchBoard(company.board_token, ctx);
    return data.jobs.filter((j) => j.isListed !== false).map((j) => ashbyToJob(j, company.board_token!, company.name, ctx, company.industry));
  },
  async isOpen(job, ctx) {
    if (!job.boardToken) return null;
    try {
      const data = await fetchBoard(job.boardToken, ctx);
      return data.jobs.some((j) => j.id === job.externalId);
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return false;
      return null;
    }
  },
};
