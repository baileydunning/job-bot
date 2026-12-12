import { z } from 'zod';

export const RemoteEligibility = z.enum([
  'us-remote', // remote and open to the US (or explicitly includes the home state)
  'remote-unspecified', // remote but region unclear
  'remote-restricted', // remote but excludes the home state or limited to other states
  'remote-non-us', // remote outside the US only
  'hybrid',
  'onsite',
  'unknown',
]);
export type RemoteEligibility = z.infer<typeof RemoteEligibility>;

export const Compensation = z.object({
  min: z.number().nullable(),
  max: z.number().nullable(),
  currency: z.string().nullable(),
  interval: z.enum(['year', 'hour', 'month', 'unknown']).nullable(),
  raw: z.string().nullable(),
});
export type Compensation = z.infer<typeof Compensation>;

export const NormalizedJob = z.object({
  provider: z.string(),
  externalId: z.string(),
  boardToken: z.string().nullable(),
  company: z.string(),
  title: z.string(),
  description: z.string(),
  location: z.string().nullable(),
  remote: RemoteEligibility,
  remoteNotes: z.string().nullable(),
  compensation: Compensation,
  employmentType: z.string().nullable(),
  seniority: z.string().nullable(),
  /** Only ever a date the source says the job was published. Never the discovery date. */
  postedAt: z.string().nullable(),
  postedAtSource: z.string().nullable(),
  applicationUrl: z.string().url(),
  requiredSkills: z.array(z.string()),
  preferredSkills: z.array(z.string()),
  industry: z.string().nullable(),
  raw: z.unknown().optional(),
});
export type NormalizedJob = z.infer<typeof NormalizedJob>;

export interface CompanyRecord {
  id: number;
  name: string;
  slug: string;
  provider: 'greenhouse' | 'lever' | 'ashby' | 'career-page' | 'other';
  board_token: string | null;
  careers_url: string | null;
  industry: string | null;
  active: number;
  excluded: number;
}

export interface ProviderContext {
  settings: { homeState: string; homeStateAbbr: string };
  fetchJson: <T = unknown>(url: string) => Promise<T>;
  fetchText: (url: string) => Promise<string>;
  log: (msg: string) => void;
}

export interface JobProvider {
  name: string;
  /** Pull every current posting for one company. */
  listJobs(company: CompanyRecord, ctx: ProviderContext): Promise<NormalizedJob[]>;
  /** True when the posting can still be applied to; null when it cannot be determined. */
  isOpen?(job: { externalId: string; boardToken: string | null; applicationUrl: string }, ctx: ProviderContext): Promise<boolean | null>;
}

/** A source that is not tied to one company, such as a public remote-job feed. */
export interface FeedProvider {
  name: string;
  listFeed(ctx: ProviderContext): Promise<NormalizedJob[]>;
}
