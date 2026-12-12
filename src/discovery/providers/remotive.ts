import { buildJob } from '../build.js';
import type { FeedProvider } from '../types.js';

/**
 * Remotive public API (https://remotive.com/api-documentation). Their terms ask for
 * a link back to the listing and no more than a few requests per day; we make one
 * request per daily run, and every job keeps its Remotive URL. Disabled by default.
 */
interface RemotiveJob {
  id: number;
  url: string;
  title: string;
  company_name: string;
  job_type?: string;
  publication_date?: string;
  candidate_required_location?: string;
  salary?: string;
  description?: string;
}

export const remotive: FeedProvider = {
  name: 'remotive',
  async listFeed(ctx) {
    const data = await ctx.fetchJson<{ jobs: RemotiveJob[] }>('https://remotive.com/api/remote-jobs?category=software-dev');
    return data.jobs.map((j) =>
      buildJob(
        {
          provider: 'remotive',
          externalId: String(j.id),
          boardToken: null,
          company: j.company_name,
          title: j.title,
          descriptionHtml: j.description ?? '',
          location: `Remote (${j.candidate_required_location || 'unspecified'})`,
          workplaceHint: 'remote',
          employmentHint: j.job_type ?? null,
          compensationText: j.salary ?? null,
          postedAt: j.publication_date ? `${j.publication_date}Z`.replace(/ZZ$/, 'Z') : null,
          postedAtSource: j.publication_date ? 'remotive.publication_date' : null,
          applicationUrl: j.url,
        },
        ctx.settings,
      ),
    );
  },
};
