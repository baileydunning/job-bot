import type { CandidateProfile, Fact, FactTag } from '../candidate/profile.js';
import type { Settings } from '../config/settings.js';
import { findSkills, normalizeName } from '../discovery/normalize.js';
import { detectInjection } from '../security/sanitize.js';
import {
  CUSTOMER_PATTERNS, NON_SOFTWARE_TITLE, OFF_FAMILY_TITLE, PRODUCT_PATTERNS, SOFTWARE_TITLE, hits, requiredYears,
} from './signals.js';

/** The fields scoring needs; a JobRow satisfies this. */
export interface ScorableJob {
  title: string;
  company_name: string;
  description: string;
  location: string | null;
  remote_eligibility: string;
  remote_notes: string | null;
  comp_min: number | null;
  comp_max: number | null;
  employment_type: string | null;
  seniority: string | null;
  posted_at: string | null;
  industry: string | null;
  requiredSkills: string[];
  preferredSkills: string[];
  companyExcluded?: boolean;
}

export type RoleFamily = 'frontend' | 'fullstack' | 'game' | 'edtech' | 'product' | 'platform';
export type Band = 'excluded' | 'excellent' | 'strong' | 'possible' | 'archive';

export interface CategoryScore {
  key: keyof Settings['weights'];
  label: string;
  weight: number;
  fraction: number; // 0..1
  points: number;
  notes: string[];
}

export interface ScoreResult {
  total: number;
  band: Band;
  excluded: boolean;
  exclusionReasons: string[];
  categories: CategoryScore[];
  matchingSkills: string[];
  missingQualifications: string[];
  relevantExperience: string[];
  uncertainties: string[];
  roleFamily: RoleFamily;
  /** Reasons the job must never be submitted without a human, even in autonomous mode. */
  autonomousBlockers: string[];
}

const LABELS: Record<keyof Settings['weights'], string> = {
  technical: 'Technical skill alignment',
  handsOn: 'Hands-on product development',
  seniority: 'Experience and seniority',
  remote: 'Remote eligibility',
  compensation: 'Compensation',
  industry: 'Industry preference',
  freshness: 'Posting freshness',
};

export function hardExclusions(job: ScorableJob, settings: Settings): string[] {
  const reasons: string[] = [];
  const text = `${job.title}\n${job.description}`;
  for (const p of settings.excludedTitlePatterns) {
    let re: RegExp;
    try {
      re = new RegExp(p, 'i');
    } catch {
      continue;
    }
    if (re.test(job.title)) reasons.push(`Excluded title pattern: ${p.replace(/\\b/g, '')}`);
  }
  if (job.companyExcluded || settings.excludedCompanies.some((c) => normalizeName(c) === normalizeName(job.company_name))) {
    reasons.push('Company is on your exclusion list');
  }
  for (const kw of settings.excludedKeywords) if (kw && text.toLowerCase().includes(kw.toLowerCase())) reasons.push(`Contains excluded keyword "${kw}"`);
  if (!SOFTWARE_TITLE.test(job.title)) reasons.push('Not a software engineering title');
  if (NON_SOFTWARE_TITLE.test(job.title)) reasons.push('Non-software engineering discipline');

  const customer = hits(CUSTOMER_PATTERNS, job.description);
  const product = hits(PRODUCT_PATTERNS, job.description);
  if (customer.length >= 4 && customer.length >= product.length * 0.6) {
    reasons.push(`Responsibilities are mainly customer-facing (${customer.slice(0, 5).join(', ')})`);
  }
  if (/\bcommission[- ](only|based)\b|\b100% commission\b/i.test(text)) reasons.push('Commission-based pay');
  if (/\bunpaid\b/i.test(text) && /\bintern/i.test(text)) reasons.push('Unpaid internship');
  if (/\b(must|required to|will need to|expected to) relocate\b|\brelocation (is )?required\b/i.test(text)) reasons.push('Requires relocation');

  switch (job.remote_eligibility) {
    case 'onsite': reasons.push(`Not remote${job.remote_notes ? ` (${job.remote_notes})` : ''}`); break;
    case 'hybrid': reasons.push('Hybrid, not fully remote'); break;
    case 'remote-non-us': reasons.push('Remote outside the US only'); break;
    case 'remote-restricted': reasons.push(job.remote_notes ?? `Excludes ${settings.homeState}`); break;
  }
  if (job.comp_max != null && job.comp_max < settings.salary.minimumBase) {
    reasons.push(`Maximum base $${Math.round(job.comp_max).toLocaleString()} is below $${settings.salary.minimumBase.toLocaleString()}`);
  }
  if (job.employment_type && job.employment_type !== 'full-time') reasons.push(`Not full-time (${job.employment_type})`);
  if (job.seniority && ['intern', 'manager', 'executive', 'staff', 'principal'].includes(job.seniority)) {
    reasons.push(`Seniority "${job.seniority}" is outside your target`);
  }
  return [...new Set(reasons)];
}

export function classifyRole(job: ScorableJob): RoleFamily {
  const t = job.title.toLowerCase();
  const d = job.description.toLowerCase();
  if (/\b(game|gameplay|games)\b/.test(t) || (job.industry === 'gaming' && /\bgameplay|game (engine|systems)\b/.test(d))) return 'game';
  if (job.industry === 'edtech' || /\beducational\b/.test(t)) return 'edtech';
  if (/\bproduct engineer\b/.test(t)) return 'product';
  if (/\b(platform|performance|infrastructure|developer experience|dx|reliability)\b/.test(t)) return 'platform';
  if (/\b(front[- ]?end|ui|web|design engineer|interactive|creative technologist|accessibility|javascript|typescript)\b/.test(t)) return 'frontend';
  if (/\bfull[- ]?stack\b/.test(t)) return 'fullstack';
  const req = new Set(job.requiredSkills);
  const fe = ['React', 'Vue', 'CSS', 'HTML', 'Next.js', 'Nuxt'].some((s) => req.has(s));
  const be = ['Node.js', 'AWS', 'SQL', 'Python', 'Go', 'REST', 'GraphQL'].some((s) => req.has(s));
  if (fe && !be) return 'frontend';
  return 'fullstack';
}

const FAMILY_TAGS: Record<RoleFamily, FactTag[]> = {
  frontend: ['frontend', 'accessibility', 'general'],
  fullstack: ['fullstack', 'performance', 'platform', 'general'],
  game: ['game', 'product', 'accessibility'],
  edtech: ['edtech', 'game', 'frontend', 'product'],
  product: ['product', 'game', 'frontend'],
  platform: ['performance', 'platform', 'fullstack'],
};

export function relevantFacts(profile: CandidateProfile, family: RoleFamily, jobSkills: string[]): Fact[] {
  const tags = FAMILY_TAGS[family];
  return profile.facts
    .map((f) => {
      const tagScore = f.tags.reduce((n, t) => n + (tags.includes(t) ? tags.length - tags.indexOf(t) : 0), 0);
      const skillScore = jobSkills.filter((s) => f.text.toLowerCase().includes(s.toLowerCase().replace('.js', ''))).length;
      return { f, s: tagScore > 0 ? tagScore * 2 + skillScore + (f.priority ?? 0) : 0 };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.f);
}

export function candidateSkillSet(profile: CandidateProfile): Set<string> {
  return new Set(findSkills(profile.skills.join('\n')).concat(findSkills(profile.facts.map((f) => f.text).join('\n'))));
}

export function scoreJob(job: ScorableJob, profile: CandidateProfile, settings: Settings, nowMs = Date.now()): ScoreResult {
  const w = settings.weights;
  const uncertainties: string[] = [];
  const missing: string[] = [];
  const blockers: string[] = [];
  const cats: CategoryScore[] = [];
  const add = (key: keyof Settings['weights'], fraction: number, notes: string[]) => {
    const f = Math.max(0, Math.min(1, fraction));
    cats.push({ key, label: LABELS[key], weight: w[key], fraction: f, points: Math.round(f * w[key] * 10) / 10, notes });
  };

  // Technical skills
  const mine = candidateSkillSet(profile);
  const req = job.requiredSkills;
  const pref = job.preferredSkills;
  const matchedReq = req.filter((s) => mine.has(s));
  const matchedPref = pref.filter((s) => mine.has(s));
  missing.push(...req.filter((s) => !mine.has(s)).map((s) => `Required skill: ${s}`));
  let tech = req.length ? matchedReq.length / req.length : 0.5;
  if (pref.length) tech = tech * 0.8 + (matchedPref.length / pref.length) * 0.2;
  if (!req.length) uncertainties.push('No specific technical requirements were found in the posting');
  const titleNorm = normalizeName(job.title);
  const targetHit = settings.targetTitles.some((t) => titleNorm.includes(normalizeName(t)));
  const offFamily = OFF_FAMILY_TITLE.test(job.title);
  const titleFactor = offFamily ? 0.6 : targetHit ? 1 : 0.85;
  add('technical', tech * titleFactor, [
    `Matches ${matchedReq.length}/${req.length} required skills${pref.length ? `, ${matchedPref.length}/${pref.length} preferred` : ''}`,
    offFamily ? 'Title is outside your core focus' : targetHit ? 'Title matches a target role' : 'Title is a general engineering role',
  ]);

  // Hands-on product development
  const product = hits(PRODUCT_PATTERNS, job.description);
  const customer = hits(CUSTOMER_PATTERNS, job.description);
  const handsOn = Math.min(1, product.length / 6) - customer.length * 0.2;
  if (customer.length) uncertainties.push(`Some customer-facing signals: ${customer.join(', ')}`);
  add('handsOn', handsOn, [
    product.length ? `Product signals: ${product.slice(0, 6).join(', ')}` : 'Few signals of hands-on product work',
    ...(customer.length ? [`Customer-facing signals: ${customer.join(', ')}`] : []),
  ]);

  // Experience and seniority
  const years = requiredYears(job.description);
  let yearsFit = 1;
  if (years != null) {
    const gap = years - profile.yearsExperience;
    yearsFit = gap <= 0.5 ? 1 : gap <= 1.5 ? 0.75 : gap <= 2.5 ? 0.5 : 0.2;
    if (gap > 0.5) missing.push(`Asks for ${years}+ years (you have ${profile.experienceSummary ?? `about ${profile.yearsExperience} years`})`);
  }
  const levelFit = ({ mid: 1, senior: 1, lead: 0.6, junior: 0.6 } as Record<string, number>)[job.seniority ?? 'mid'] ?? 0.8;
  add('seniority', Math.min(yearsFit, levelFit), [
    years != null ? `Asks for ${years}+ years` : 'No years requirement found',
    `Level: ${job.seniority ?? 'unknown'}`,
  ]);

  // Remote
  const remoteFit = ({ 'us-remote': 1, 'remote-unspecified': 0.6, unknown: 0.3 } as Record<string, number>)[job.remote_eligibility] ?? 0;
  if (job.remote_eligibility === 'remote-unspecified') uncertainties.push('Remote, but the eligible region is not stated');
  if (job.remote_eligibility === 'unknown') {
    uncertainties.push('Remote status is unclear');
    blockers.push('Remote eligibility not confirmed');
  }
  add('remote', remoteFit, [job.remote_notes ?? job.remote_eligibility]);

  // Compensation
  const { minimumBase, preferredMin, preferredMax } = settings.salary;
  let comp: number;
  let compNote: string;
  if (job.comp_max == null && job.comp_min == null) {
    comp = 0.5;
    compNote = 'Compensation not disclosed';
    uncertainties.push('Compensation not disclosed');
  } else {
    const top = job.comp_max ?? job.comp_min!;
    if (top >= preferredMax) comp = 1;
    else if (top >= preferredMin) comp = 0.8 + (0.2 * (top - preferredMin)) / (preferredMax - preferredMin);
    else if (top >= minimumBase) comp = 0.5;
    else comp = 0;
    compNote = `$${Math.round((job.comp_min ?? top) / 1000)}k-$${Math.round(top / 1000)}k`;
  }
  add('compensation', comp, [compNote]);

  // Industry
  const idx = job.industry ? settings.industryPriority.indexOf(job.industry) : -1;
  add('industry', idx >= 0 ? 1 - idx * 0.07 : 0.25, [job.industry ? `Industry: ${job.industry}` : 'Industry not identified']);

  // Freshness
  let fresh: number;
  let freshNote: string;
  if (!job.posted_at) {
    fresh = 0.4;
    freshNote = 'Posting date not published by the source';
    uncertainties.push('Posting date unknown');
  } else {
    const hours = (nowMs - new Date(job.posted_at).getTime()) / 3_600_000;
    fresh = hours <= settings.freshnessHours ? 1 : hours <= 24 * 7 ? 0.6 : hours <= 24 * 14 ? 0.3 : 0.1;
    freshNote = `Posted ${Math.max(0, Math.round(hours / 24))} days ago`;
  }
  add('freshness', fresh, [freshNote]);

  const weightSum = Object.values(w).reduce((a, b) => a + b, 0) || 1;
  const total = Math.round((cats.reduce((s, c) => s + c.fraction * c.weight, 0) / weightSum) * 1000) / 10;

  const exclusionReasons = hardExclusions(job, settings);
  const injection = detectInjection(job.description);
  if (injection.length) {
    uncertainties.push(`Posting contains text aimed at automated applicants (${injection.join(', ')}); read it yourself`);
    blockers.push('Posting contains instructions aimed at automation');
  }
  if (uncertainties.includes('Compensation not disclosed')) blockers.push('Compensation not disclosed');

  const excluded = exclusionReasons.length > 0;
  const band: Band = excluded ? 'excluded'
    : total >= settings.autoApplyThreshold ? 'excellent'
      : total >= settings.reviewThreshold ? 'strong'
        : total >= settings.possibleThreshold ? 'possible' : 'archive';

  const family = classifyRole(job);
  return {
    total,
    band,
    excluded,
    exclusionReasons,
    categories: cats,
    matchingSkills: [...new Set([...matchedReq, ...matchedPref])],
    missingQualifications: missing,
    relevantExperience: relevantFacts(profile, family, [...req, ...pref]).slice(0, 5).map((f) => f.id),
    uncertainties,
    roleFamily: family,
    autonomousBlockers: blockers,
  };
}
