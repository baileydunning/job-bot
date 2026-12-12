import { buildJob } from '../build.js';
import type { NormalizedJob, ProviderContext } from '../types.js';
import { ashbyToJob, type AshbyJob } from './ashby.js';
import { extractJobPostings, jobPostingToJob } from './career-page.js';
import { greenhouseToJob, type GreenhouseJob } from './greenhouse.js';
import { leverToJob, type LeverPosting } from './lever.js';
import { robotsAllows } from '../http.js';
import { htmlToText } from '../../security/sanitize.js';

export type ParsedUrl =
  | { provider: 'greenhouse'; token: string; id: string }
  | { provider: 'lever'; site: string; id: string }
  | { provider: 'ashby'; board: string; id: string }
  | { provider: 'unknown'; url: string };

export function parseJobUrl(raw: string): ParsedUrl {
  const u = new URL(raw);
  const host = u.hostname.replace(/^www\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    const i = parts.indexOf('jobs');
    if (i > 0 && parts[i + 1]) return { provider: 'greenhouse', token: parts[i - 1]!, id: parts[i + 1]! };
    const token = u.searchParams.get('for');
    const id = u.searchParams.get('token') ?? u.searchParams.get('gh_jid');
    if (token && id) return { provider: 'greenhouse', token, id };
  }
  if (host === 'jobs.lever.co' && parts.length >= 2) return { provider: 'lever', site: parts[0]!, id: parts[1]! };
  if (host === 'jobs.ashbyhq.com' && parts.length >= 2) return { provider: 'ashby', board: parts[0]!, id: parts[1]! };
  return { provider: 'unknown', url: raw };
}

/** Resolve a URL the user pasted into a normalized job, using the board's public API when we can. */
export async function fetchManualJob(url: string, ctx: ProviderContext, companyName?: string): Promise<NormalizedJob> {
  const p = parseJobUrl(url);
  if (p.provider === 'greenhouse') {
    const j = await ctx.fetchJson<GreenhouseJob>(`https://boards-api.greenhouse.io/v1/boards/${p.token}/jobs/${p.id}?pay_transparency=true`);
    return greenhouseToJob(j, p.token, companyName ?? j.company_name ?? p.token, ctx);
  }
  if (p.provider === 'lever') {
    const j = await ctx.fetchJson<LeverPosting>(`https://api.lever.co/v0/postings/${p.site}/${p.id}?mode=json`);
    return leverToJob(j, p.site, companyName ?? p.site, ctx);
  }
  if (p.provider === 'ashby') {
    const board = await ctx.fetchJson<{ jobs: AshbyJob[] }>(`https://api.ashbyhq.com/posting-api/job-board/${p.board}?includeCompensation=true`);
    const j = board.jobs.find((x) => x.id === p.id);
    if (!j) throw new Error(`Ashby job ${p.id} is not on the ${p.board} board (it may be closed).`);
    return ashbyToJob(j, p.board, companyName ?? p.board, ctx);
  }
  if (!(await robotsAllows(ctx, url))) throw new Error(`robots.txt disallows fetching ${url}. Add the job's details by hand instead.`);
  const html = await ctx.fetchText(url);
  const posting = extractJobPostings(html)[0];
  const job = posting ? jobPostingToJob(posting, url, companyName ?? new URL(url).hostname, ctx) : null;
  if (job) return job;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? 'Untitled position';
  return buildJob(
    {
      provider: 'manual',
      externalId: url,
      boardToken: null,
      company: companyName ?? new URL(url).hostname.replace(/^www\./, ''),
      title: htmlToText(title),
      descriptionHtml: html.match(/<main[\s\S]*?<\/main>/i)?.[0] ?? html.match(/<body[\s\S]*?<\/body>/i)?.[0] ?? '',
      location: null,
      postedAt: null,
      postedAtSource: null,
      applicationUrl: url,
    },
    ctx.settings,
  );
}
