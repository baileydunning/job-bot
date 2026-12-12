import { buildJob } from '../build.js';
import { HttpError } from '../http.js';
import type { CompanyRecord, JobProvider, NormalizedJob, ProviderContext } from '../types.js';

/** Public postings API: https://github.com/lever/postings-api */
const API = 'https://api.lever.co/v0/postings';

export interface LeverPosting {
  id: string;
  text: string;
  categories?: { commitment?: string; location?: string; team?: string; allLocations?: string[] };
  workplaceType?: string;
  country?: string;
  descriptionPlain?: string;
  description?: string;
  lists?: { text: string; content: string }[];
  additionalPlain?: string;
  hostedUrl: string;
  applyUrl?: string;
  createdAt?: number;
  salaryRange?: { min?: number; max?: number; currency?: string; interval?: string };
  salaryDescriptionPlain?: string;
}

export function leverToJob(p: LeverPosting, site: string, companyName: string, ctx: ProviderContext, industry?: string | null): NormalizedJob {
  const lists = (p.lists ?? []).map((l) => `${l.text}\n${l.content}`).join('\n');
  const html = `${p.description ?? ''}\n${lists}\n${p.additionalPlain ?? ''}`;
  const sr = p.salaryRange;
  const hourly = sr?.interval?.includes('hour');
  const mult = hourly ? 2080 : sr?.interval?.includes('month') ? 12 : 1;
  return buildJob(
    {
      provider: 'lever',
      externalId: p.id,
      boardToken: site,
      company: companyName,
      title: p.text,
      descriptionHtml: html,
      location: p.categories?.allLocations?.join('; ') || p.categories?.location || null,
      workplaceHint: p.workplaceType ?? null,
      employmentHint: p.categories?.commitment ?? null,
      compensation: sr && (sr.min || sr.max)
        ? { min: sr.min ? sr.min * mult : null, max: sr.max ? sr.max * mult : null, currency: sr.currency ?? null, interval: hourly ? 'hour' : 'year', raw: p.salaryDescriptionPlain ?? `${sr.min}-${sr.max} ${sr.currency ?? ''} ${sr.interval ?? ''}`.trim() }
        : null,
      compensationText: p.salaryDescriptionPlain ?? null,
      postedAt: p.createdAt ? new Date(p.createdAt).toISOString() : null,
      postedAtSource: p.createdAt ? 'lever.createdAt' : null,
      applicationUrl: p.applyUrl ?? `${p.hostedUrl}/apply`,
      companyIndustry: industry,
      raw: { hostedUrl: p.hostedUrl, country: p.country },
    },
    ctx.settings,
  );
}

export const lever: JobProvider = {
  name: 'lever',
  async listJobs(company: CompanyRecord, ctx) {
    if (!company.board_token) return [];
    const data = await ctx.fetchJson<LeverPosting[]>(`${API}/${encodeURIComponent(company.board_token)}?mode=json`);
    return data.map((p) => leverToJob(p, company.board_token!, company.name, ctx, company.industry));
  },
  async isOpen(job, ctx) {
    if (!job.boardToken) return null;
    try {
      await ctx.fetchJson(`${API}/${encodeURIComponent(job.boardToken)}/${encodeURIComponent(job.externalId)}?mode=json`);
      return true;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return false;
      return null;
    }
  },
};
