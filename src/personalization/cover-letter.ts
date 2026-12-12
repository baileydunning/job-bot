import type { CandidateProfile, Fact } from '../candidate/profile.js';
import { fullName } from '../candidate/profile.js';
import { relevantFacts, type RoleFamily } from '../matching/score.js';

export interface LetterJob {
  company_name: string;
  description?: string;
  title: string;
  industry: string | null;
  requiredSkills: string[];
  preferredSkills: string[];
}

const INDUSTRY_PHRASE: Record<string, string> = {
  edtech: 'education',
  gaming: 'game development',
  outdoor: 'outdoor recreation',
  geospatial: 'maps and geospatial data',
  climate: 'climate and conservation',
  science: 'science and research',
  'creative-tools': 'creative tools',
  accessibility: 'accessibility',
  'developer-tools': 'developer tools',
  'mission-driven': 'mission-driven technology',
};

/**
 * Builds a short cover letter entirely from verified facts in the candidate profile.
 * No sentence states anything about the candidate that is not in profile.facts.
 *
 * It opens with the most relevant work instead of restating the job title, groups
 * facts by where the work happened (the fact id prefix, e.g. "harper-"), and keeps
 * the profile's own sentence order inside each group so follow-up sentences read right.
 */
export function buildCoverLetter(profile: CandidateProfile, job: LetterJob, family: RoleFamily): { text: string; factIds: string[] } {
  const groups = pickFacts(profile, family, [...job.requiredSkills, ...job.preferredSkills]);
  const paragraphs = groups.map((g) => g.map((f) => f.text).join(' '));

  const why = whyParagraph(profile, job, family);

  const showcase = profile.links.other.find((l) => l.tags.includes(family) || (family === 'edtech' && l.tags.includes('game')));
  const shownInBody = showcase && [...paragraphs, why].some((p) => p.includes(showcase.label));
  const links = showcase && shownInBody
    ? `You can see ${showcase.label} at ${showcase.url}, and more of my work at ${profile.links.portfolio}.`
    : `More of my work is at ${profile.links.portfolio}.`;

  const text = [`Hi ${job.company_name} team,`, ...paragraphs, why, links, 'Thank you for your time.', fullName(profile)].join('\n\n');
  return { text, factIds: groups.flat().map((f) => f.id) };
}

/** Sentences that only make sense right after the one before them ("Its ...", "That work ..."). */
const ROLE_ACTIVITY: Record<RoleFamily, string> = {
  frontend: 'building the parts of a product people see and use',
  fullstack: 'building products end to end',
  game: 'building games',
  edtech: 'building software that helps people learn',
  product: 'building products, shipping them and improving them from real feedback',
  platform: 'making systems faster and more reliable',
};

/**
 * Why this role: what the company says it does (its own words from the posting),
 * why you care about that space (your `interests` in candidate.json), and the kind of
 * work the role is built around.
 */
function whyParagraph(profile: CandidateProfile, job: LetterJob, family: RoleFamily): string {
  const years = profile.experienceSummary ?? `${profile.yearsExperience} years`;
  const blurb = job.description ? companyBlurb(job.description, job.company_name) : null;
  const interest = job.industry ? profile.interests[job.industry] : undefined;
  const industry = job.industry ? INDUSTRY_PHRASE[job.industry] : null;
  const parts: string[] = [];
  const possessive = job.company_name.endsWith('s') ? `${job.company_name}'` : `${job.company_name}'s`;
  if (blurb) parts.push(`I'm interested in this role because ${blurb}.`);
  else if (industry) parts.push(`I'm interested in this role because of ${possessive} work in ${industry}.`);
  if (interest) parts.push(interest.trim().replace(/([^.!?])$/, '$1.'));
  // A game studio or edtech role is already explained by the interest sentence; don't say it twice.
  const sameSpace = (family === 'game' && job.industry === 'gaming') || (family === 'edtech' && job.industry === 'edtech');
  if (!(interest && sameSpace)) parts.push(`After ${years} as an engineer, I want to spend my time ${ROLE_ACTIVITY[family]}, and this role is built around that.`);
  return parts.join(' ');
}

/**
 * The posting's own one-line description of the company ("Acme builds reading tools
 * for K-12 classrooms."), when it has one that reads well in a sentence.
 */
export function companyBlurb(description: string, company: string): string | null {
  const name = company.trim();
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const verbs = '(?:is|builds|helps|makes|creates|provides|powers|gives|enables|develops|designs|connects|brings|offers|empowers|serves|supports|exists to)';
  const re = new RegExp(`^${escaped}(?:,? (?:Inc|Co|Corp|PBC)\\.?)?(?:'s mission is to|,? ${verbs}) `, 'i');
  for (const raw of description.split(/(?<=[.!?])\s+|\n+/)) {
    const sentence = raw.replace(/^[-*]\s*/, '').trim();
    if (!re.test(sentence)) continue;
    const words = sentence.split(/\s+/).length;
    if (words < 6 || words > 35) continue;
    if (/[!?:;]|\b(we|we're|our|you|your|us)\b/i.test(sentence)) continue;
    // Marketing superlatives read badly when repeated back to the company.
    if (/\b(most|best|leading|largest|premier|fastest|world'?s|#1|number one)\b/i.test(sentence)) continue;
    return sentence.replace(/[.\s]+$/, '');
  }
  return null;
}

const isFollowUp = (f: Fact) => /^(its|that|this|those|i also)\b/i.test(f.text);
const groupOf = (f: Fact) => f.id.split('-')[0]!;

/**
 * Two groups of related facts (for example one job, then a project), most relevant first.
 * Each group starts with its first fact in the profile, which introduces it, and keeps
 * any sentence a chosen follow-up depends on.
 */
function pickFacts(profile: CandidateProfile, family: RoleFamily, skills: string[]): Fact[][] {
  const ranked = relevantFacts(profile, family, skills);
  const groups: string[] = [];
  for (const f of ranked) if (!groups.includes(groupOf(f))) groups.push(groupOf(f));
  return groups.slice(0, 2).map((g, i) => {
    const members = profile.facts.filter((f) => groupOf(f) === g);
    const picked = new Set<Fact>([members[0]!]);
    for (const f of ranked.filter((x) => groupOf(x) === g).slice(0, i === 0 ? 3 : 2)) {
      picked.add(f);
      // Walk back through "Its ...", "That work ..." sentences to the one they refer to.
      let cur = f;
      while (isFollowUp(cur)) {
        const prev = profile.facts[profile.facts.indexOf(cur) - 1];
        if (!prev || groupOf(prev) !== g) break;
        picked.add(prev);
        cur = prev;
      }
    }
    return members.filter((f) => picked.has(f));
  });
}

const BANNED = [
  /\bpassionate\b/i, /\bthrilled\b/i, /\bexcited to\b/i, /\bleverag(e|ing)\b/i, /\bsynerg/i, /\brockstar\b/i,
  /\bninja\b/i, /\bdelve\b/i, /\bI am confident\b/i, /\bfast-paced\b/i, /\bdynamic\b/i, /\bunique blend\b/i,
  /\btapestry\b/i, /\bgame[- ]changer\b/i, /\bdeeply\b/i,
];

/**
 * Checks generated or edited text. Errors block automatic use; warnings are shown in review.
 * Numbers must come from the profile so a model or an edit cannot add an unverified claim unseen.
 */
export function checkMaterial(text: string, profile: CandidateProfile, extraAllowed = ''): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (/[—]/.test(text)) errors.push('Contains an em dash');
  for (const re of BANNED) if (re.test(text)) warnings.push(`Uses stock phrasing: ${re.source.replace(/\\b/g, '')}`);
  const allowed = `${profile.facts.map((f) => f.text).join(' ')} ${profile.yearsExperience} ${profile.experienceSummary ?? ''} ${extraAllowed}`;
  const numbers = text.match(/\d[\d,.]*%?/g) ?? [];
  for (const n of numbers) {
    const bare = n.replace(/[.,]$/, '');
    if (!allowed.includes(bare)) errors.push(`Number "${bare}" is not in your verified facts`);
  }
  const words = text.split(/\s+/).length;
  if (words > 350) warnings.push(`Long letter (${words} words)`);
  return { errors: [...new Set(errors)], warnings: [...new Set(warnings)] };
}
