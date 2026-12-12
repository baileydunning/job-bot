import type { Settings } from '../config/settings.js';
import { clampText, cleanText, htmlToText } from '../security/sanitize.js';
import {
  detectEmploymentType, detectRemote, detectSeniority, extractSkills, inferIndustry, parseCompensation,
} from './normalize.js';
import { NormalizedJob, type Compensation } from './types.js';

export interface RawJobInput {
  provider: string;
  externalId: string;
  boardToken: string | null;
  company: string;
  title: string;
  descriptionHtml?: string | null;
  descriptionText?: string | null;
  location: string | null;
  workplaceHint?: string | null;
  employmentHint?: string | null;
  compensation?: Compensation | null;
  compensationText?: string | null;
  postedAt: string | null;
  postedAtSource: string | null;
  applicationUrl: string;
  companyIndustry?: string | null;
  raw?: unknown;
}

/** Shared normalization so every provider produces the same shape and the same judgments. */
export function buildJob(input: RawJobInput, settings: Pick<Settings, 'homeState' | 'homeStateAbbr'>): NormalizedJob {
  const description = clampText(
    input.descriptionText ? cleanText(input.descriptionText) : htmlToText(input.descriptionHtml ?? ''),
  );
  const title = cleanText(input.title).slice(0, 300);
  const remote = detectRemote({
    location: input.location,
    description,
    workplaceHint: input.workplaceHint,
    homeState: settings.homeState,
    homeStateAbbr: settings.homeStateAbbr,
  });
  const fromText = parseCompensation(`${input.compensationText ?? ''}\n${description}`);
  const compensation = input.compensation && (input.compensation.min || input.compensation.max) ? input.compensation : fromText;
  const skills = extractSkills(description);
  return NormalizedJob.parse({
    provider: input.provider,
    externalId: String(input.externalId),
    boardToken: input.boardToken,
    company: cleanText(input.company),
    title,
    description,
    location: input.location ? cleanText(input.location) : null,
    remote: remote.remote,
    remoteNotes: remote.notes,
    compensation,
    employmentType: detectEmploymentType(input.employmentHint, description),
    seniority: detectSeniority(title),
    postedAt: validDate(input.postedAt),
    postedAtSource: input.postedAt ? input.postedAtSource : null,
    applicationUrl: input.applicationUrl,
    requiredSkills: skills.required,
    preferredSkills: skills.preferred,
    industry: inferIndustry(`${input.company}\n${description}`, input.companyIndustry),
    raw: input.raw,
  });
}

function validDate(s: string | null): string | null {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
