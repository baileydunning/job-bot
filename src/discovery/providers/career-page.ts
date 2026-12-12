import { buildJob } from '../build.js';
import { robotsAllows } from '../http.js';
import type { CompanyRecord, JobProvider, NormalizedJob, ProviderContext } from '../types.js';

/**
 * Employer career pages that publish schema.org JobPosting data (as Google for Jobs requires).
 * We read only the structured data the employer chose to publish, and we check robots.txt first.
 */
export function extractJobPostings(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    let data: unknown;
    try {
      data = JSON.parse(m[1]!.trim());
    } catch {
      continue;
    }
    collect(data, out, 0);
  }
  return out;
}

function collect(node: unknown, out: Record<string, unknown>[], depth: number) {
  if (depth > 6 || node == null) return;
  if (Array.isArray(node)) return node.forEach((n) => collect(n, out, depth + 1));
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const type = obj['@type'];
  if (type === 'JobPosting' || (Array.isArray(type) && type.includes('JobPosting'))) out.push(obj);
  for (const key of ['@graph', 'itemListElement', 'item', 'mainEntity']) if (key in obj) collect(obj[key], out, depth + 1);
}

const str = (v: unknown): string | null => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null);

export function jobPostingToJob(p: Record<string, unknown>, pageUrl: string, companyName: string, ctx: ProviderContext, industry?: string | null): NormalizedJob | null {
  const title = str(p.title);
  if (!title) return null;
  const org = p.hiringOrganization as Record<string, unknown> | undefined;
  const locs = ([] as unknown[]).concat(p.jobLocation ?? []).map((l) => {
    const a = (l as Record<string, unknown>)?.address as Record<string, unknown> | undefined;
    return [str(a?.addressLocality), str(a?.addressRegion), str(a?.addressCountry)].filter(Boolean).join(', ');
  }).filter(Boolean);
  const reqs = ([] as unknown[]).concat(p.applicantLocationRequirements ?? []).map((r) => str((r as Record<string, unknown>)?.name)).filter(Boolean);
  const telecommute = str(p.jobLocationType) === 'TELECOMMUTE';
  const location = [telecommute ? `Remote${reqs.length ? ` (${reqs.join(', ')})` : ''}` : null, ...locs].filter(Boolean).join('; ') || null;
  const salary = p.baseSalary as Record<string, unknown> | undefined;
  const value = salary?.value as Record<string, unknown> | undefined;
  const unit = String(value?.unitText ?? '').toUpperCase();
  const mult = unit === 'HOUR' ? 2080 : unit === 'MONTH' ? 12 : 1;
  const min = Number(value?.minValue ?? value?.value);
  const max = Number(value?.maxValue ?? value?.value);
  const identifier = p.identifier as Record<string, unknown> | string | undefined;
  const id = str(typeof identifier === 'object' ? identifier?.value : identifier) ?? str(p.url) ?? `${pageUrl}#${title}`;
  const url = str(p.url) ?? pageUrl;
  return buildJob(
    {
      provider: 'career-page',
      externalId: id,
      boardToken: null,
      company: str(org?.name) ?? companyName,
      title,
      descriptionHtml: str(p.description),
      location,
      workplaceHint: telecommute ? 'remote' : null,
      employmentHint: ([] as unknown[]).concat(p.employmentType ?? []).map(String).join(' '),
      compensation: Number.isFinite(min) || Number.isFinite(max)
        ? { min: Number.isFinite(min) ? min * mult : null, max: Number.isFinite(max) ? max * mult : null, currency: str(salary?.currency), interval: unit === 'HOUR' ? 'hour' : 'year', raw: JSON.stringify(salary).slice(0, 200) }
        : null,
      postedAt: str(p.datePosted),
      postedAtSource: p.datePosted ? 'schema.org datePosted' : null,
      applicationUrl: new URL(url, pageUrl).toString(),
      companyIndustry: industry,
    },
    ctx.settings,
  );
}

export const careerPage: JobProvider = {
  name: 'career-page',
  async listJobs(company: CompanyRecord, ctx) {
    if (!company.careers_url) return [];
    if (!(await robotsAllows(ctx, company.careers_url))) {
      ctx.log(`robots.txt disallows ${company.careers_url}; skipping`);
      return [];
    }
    const html = await ctx.fetchText(company.careers_url);
    return extractJobPostings(html)
      .map((p) => jobPostingToJob(p, company.careers_url!, company.name, ctx, company.industry))
      .filter((j): j is NormalizedJob => j !== null);
  },
};
