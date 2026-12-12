import { buildJob } from '../build.js';
import { HttpError } from '../http.js';
import type { CompanyRecord, Compensation, JobProvider, NormalizedJob, ProviderContext } from '../types.js';

/** Public Job Board API: https://developers.greenhouse.io/job-board.html */
const API = 'https://boards-api.greenhouse.io/v1/boards';

export interface GreenhouseJob {
  id: number;
  title: string;
  updated_at?: string;
  first_published?: string;
  location?: { name?: string };
  absolute_url: string;
  content?: string;
  company_name?: string;
  metadata?: { name: string; value: unknown }[] | null;
  pay_input_ranges?: { min_cents: number; max_cents: number; currency_type: string; title?: string }[];
  questions?: GreenhouseQuestion[];
  location_questions?: GreenhouseQuestion[];
  compliance?: { type: string; questions: GreenhouseQuestion[] }[];
  demographic_questions?: { questions?: GreenhouseQuestion[] } | null;
}

export interface GreenhouseQuestion {
  required: boolean;
  label: string;
  description?: string | null;
  fields: { name: string; type: string; values?: { label: string; value: string | number }[] }[];
}

export function hostedUrl(token: string, id: string | number): string {
  return `https://job-boards.greenhouse.io/${encodeURIComponent(token)}/jobs/${id}`;
}

export function greenhouseToJob(j: GreenhouseJob, token: string, companyName: string, ctx: ProviderContext, industry?: string | null): NormalizedJob {
  const workplace = (j.metadata ?? [])
    .filter((m) => /remote|workplace|location type/i.test(m.name))
    .map((m) => String(Array.isArray(m.value) ? m.value.join(' ') : m.value ?? ''))
    .join(' ');
  const employment = (j.metadata ?? [])
    .filter((m) => /employment|job type|time type/i.test(m.name))
    .map((m) => String(m.value ?? ''))
    .join(' ');
  return buildJob(
    {
      provider: 'greenhouse',
      externalId: String(j.id),
      boardToken: token,
      company: j.company_name || companyName,
      title: j.title,
      descriptionHtml: j.content ?? '',
      location: j.location?.name ?? null,
      workplaceHint: workplace || null,
      employmentHint: employment || null,
      compensation: payRange(j),
      // updated_at changes on every edit, so it is never used as the posting date.
      postedAt: j.first_published ?? null,
      postedAtSource: j.first_published ? 'greenhouse.first_published' : null,
      applicationUrl: hostedUrl(token, j.id),
      companyIndustry: industry,
      raw: { absolute_url: j.absolute_url, updated_at: j.updated_at, metadata: j.metadata },
    },
    ctx.settings,
  );
}

function payRange(j: GreenhouseJob): Compensation | null {
  const r = j.pay_input_ranges?.find((p) => p.currency_type === 'USD') ?? j.pay_input_ranges?.[0];
  if (!r) return null;
  return {
    min: r.min_cents / 100,
    max: r.max_cents / 100,
    currency: r.currency_type,
    interval: 'year',
    raw: `${r.title ?? 'Pay range'}: ${r.min_cents / 100}-${r.max_cents / 100} ${r.currency_type}`,
  };
}

export const greenhouse: JobProvider = {
  name: 'greenhouse',
  async listJobs(company: CompanyRecord, ctx) {
    if (!company.board_token) return [];
    const data = await ctx.fetchJson<{ jobs: GreenhouseJob[] }>(
      `${API}/${encodeURIComponent(company.board_token)}/jobs?content=true&pay_transparency=true`,
    );
    return data.jobs.map((j) => greenhouseToJob(j, company.board_token!, company.name, ctx, company.industry));
  },
  async isOpen(job, ctx) {
    if (!job.boardToken) return null;
    try {
      await ctx.fetchJson(`${API}/${encodeURIComponent(job.boardToken)}/jobs/${job.externalId}`);
      return true;
    } catch (err) {
      if (err instanceof HttpError && err.status === 404) return false;
      return null;
    }
  },
};

/** Full posting including application questions, used to plan form filling. */
export async function fetchGreenhouseJobWithQuestions(token: string, id: string, ctx: ProviderContext): Promise<GreenhouseJob> {
  return ctx.fetchJson<GreenhouseJob>(
    `${API}/${encodeURIComponent(token)}/jobs/${encodeURIComponent(id)}?questions=true&pay_transparency=true`,
  );
}
