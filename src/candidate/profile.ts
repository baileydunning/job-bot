import fs from 'node:fs';
import { z } from 'zod';
import { paths } from '../config/paths.js';

export const FactTag = z.enum([
  'general', 'frontend', 'fullstack', 'game', 'edtech', 'product', 'platform', 'performance', 'accessibility',
]);
export type FactTag = z.infer<typeof FactTag>;

/**
 * A verified fact about the candidate. Every sentence in generated material is
 * assembled from these, so nothing can appear that is not written here.
 */
export const Fact = z.object({
  id: z.string(),
  text: z.string(),
  tags: z.array(FactTag).min(1),
  source: z.string(),
  /** Nudges how often a fact is chosen. Negative values make it a fallback. */
  priority: z.number().optional(),
});
export type Fact = z.infer<typeof Fact>;

export const Experience = z.object({
  company: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string().nullable(),
  /** How to describe the role in materials. Lets a title be framed without being changed. */
  framing: z.string().optional(),
});

export const CandidateProfile = z.object({
  firstName: z.string(),
  lastName: z.string(),
  preferredName: z.string().optional(),
  email: z.string().email(),
  /** Left null until the user supplies it. Required phone fields go to review. */
  phone: z.string().nullable().default(null),
  location: z.object({ city: z.string(), state: z.string(), stateAbbr: z.string(), country: z.string() }),
  links: z.object({
    portfolio: z.string().url(),
    github: z.string().url().optional(),
    linkedin: z.string().url().optional(),
    other: z.array(z.object({ label: z.string(), url: z.string().url(), tags: z.array(FactTag) })).default([]),
  }),
  /** Used for scoring against "N+ years" requirements. */
  yearsExperience: z.number(),
  /** How cover letters state it, e.g. "nearly 6 years". Defaults to "{yearsExperience} years". */
  experienceSummary: z.string().optional(),
  /**
   * Why you care about an industry, in your own words, keyed by industry id
   * (edtech, gaming, outdoor, ...). Used in the "why this role" paragraph.
   */
  interests: z.record(z.string(), z.string()).default({}),
  skills: z.array(z.string()),
  experience: z.array(Experience),
  education: z.array(z.object({ school: z.string(), program: z.string(), years: z.string() })).default([]),
  facts: z.array(Fact),
});
export type CandidateProfile = z.infer<typeof CandidateProfile>;

let cached: CandidateProfile | null = null;

export function loadCandidate(file = paths.candidate()): CandidateProfile {
  if (cached && file === paths.candidate()) return cached;
  if (!fs.existsSync(file)) {
    throw new Error(
      `Candidate profile not found at ${file}. Run "npm run setup" and edit data/candidate.json.`,
    );
  }
  const parsed = CandidateProfile.parse(JSON.parse(fs.readFileSync(file, 'utf8')));
  if (file === paths.candidate()) cached = parsed;
  return parsed;
}

export function fullName(p: CandidateProfile): string {
  return `${p.preferredName ?? p.firstName} ${p.lastName}`;
}
