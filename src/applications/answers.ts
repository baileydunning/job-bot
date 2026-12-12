import type { CandidateProfile } from '../candidate/profile.js';
import type { DB } from '../database/db.js';
import { now } from '../database/db.js';

export type FieldType = 'text' | 'textarea' | 'file' | 'select' | 'multiselect' | 'checkbox';

export type QuestionCategory =
  | 'first_name' | 'last_name' | 'full_name' | 'preferred_name' | 'email' | 'phone' | 'location'
  | 'linkedin' | 'github' | 'portfolio' | 'resume' | 'cover_letter'
  // Never guessed: answered only from an answer you approved.
  | 'citizenship' | 'work_authorization' | 'sponsorship' | 'disability' | 'demographic' | 'veteran'
  | 'criminal' | 'clearance' | 'background_check' | 'legal' | 'salary' | 'personal'
  | 'freeform' | 'other';

export const SENSITIVE: QuestionCategory[] = [
  'citizenship', 'work_authorization', 'sponsorship', 'disability', 'demographic', 'veteran', 'criminal',
  'clearance', 'background_check', 'legal', 'salary', 'personal',
];

export interface FieldPlanItem {
  key: string; // normalized question key, stable across applications
  label: string;
  fieldName: string;
  type: FieldType;
  required: boolean;
  options: string[];
  category: QuestionCategory;
  value: string | null;
  source: 'profile' | 'approved' | 'generated' | 'user' | 'file' | null;
  /** True when a person must look at this value before it is sent. */
  needsReview: boolean;
  note?: string;
}

export function questionKey(label: string): string {
  return label.toLowerCase().replace(/<[^>]+>/g, '').replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 200);
}

const RULES: [RegExp, QuestionCategory][] = [
  [/\b(resume|cv)\b/, 'resume'],
  [/\bcover letter\b/, 'cover_letter'],
  [/\bpreferred (first )?name\b/, 'preferred_name'],
  [/^(legal )?first name\b/, 'first_name'],
  [/^(legal )?last name\b|\bsurname\b|\bfamily name\b/, 'last_name'],
  [/^(full |legal )?name$/, 'full_name'],
  [/\be-?mail\b/, 'email'],
  [/\b(phone|mobile|cell)\b/, 'phone'],
  [/\blinkedin\b/, 'linkedin'],
  [/\bgithub\b/, 'github'],
  [/\b(portfolio|personal (web)?site|website|blog|url)\b/, 'portfolio'],
  // Sensitive categories, checked before the generic location rule.
  [/\bsponsor/, 'sponsorship'],
  [/\b(visa|h-?1b)\b/, 'sponsorship'],
  [/\b(authori[sz]ed|authori[sz]ation|eligible|legally (able|permitted)) to work\b|\bwork authori[sz]ation\b|\bright to work\b/, 'work_authorization'],
  [/\b(citizen|citizenship|nationality|green card|permanent resident)\b/, 'citizenship'],
  [/\bdisabilit/, 'disability'],
  [/\bveteran\b|\bmilitary\b|\barmed forces\b/, 'veteran'],
  [/\b(gender|sex|race|racial|ethnicity|ethnic|hispanic|latino|pronouns?|sexual orientation|transgender|lgbt|age|date of birth|birth ?date)\b/, 'demographic'],
  [/\b(criminal|convicted|conviction|felony|misdemeanor|arrest)\b/, 'criminal'],
  [/\b(security )?clearance\b/, 'clearance'],
  [/\b(background|drug) (check|screen)/, 'background_check'],
  [/\b(salary|compensation|pay|rate) (expectation|requirement|range|desired)|\bdesired (salary|compensation|pay)\b|\bexpected (salary|compensation)\b/, 'salary'],
  [/\b(certify|attest|acknowledge|agree|consent|terms|privacy (policy|notice)|declare|affirm|true and (complete|accurate))\b/, 'legal'],
  [/\b(address|zip|postal)\b|\bstart date\b|\bnotice period\b|\bwhen can you start\b|\brelocat|\bhow did you hear\b|\breferr(ed|al)\b|\bcurrent (company|employer)\b|\bcurrently employed\b|\bnon-?compete\b|\bpreviously (worked|applied|employed)\b|\bsocial security\b|\bssn\b/, 'personal'],
  [/\b(location|city|where are you (located|based)|state of residence|reside)\b/, 'location'],
  [/^(why|what|how|tell us|describe|please (share|describe|tell))\b/, 'freeform'],
];

export function classifyQuestion(label: string, fieldName = ''): QuestionCategory {
  const k = questionKey(label);
  const n = fieldName.toLowerCase();
  if (n === 'first_name') return 'first_name';
  if (n === 'last_name') return 'last_name';
  if (n === 'email') return 'email';
  if (n === 'phone') return 'phone';
  if (n === 'resume') return 'resume';
  if (n === 'cover_letter') return 'cover_letter';
  for (const [re, cat] of RULES) if (re.test(k)) return cat;
  return 'other';
}

export interface ApprovedAnswer {
  question_key: string;
  question_label: string;
  answer: string | null;
  category: string;
  approved: number;
}

export function approvedAnswers(db: DB): Map<string, ApprovedAnswer> {
  const rows = db.prepare('SELECT * FROM application_answers WHERE approved = 1').all() as unknown as ApprovedAnswer[];
  return new Map(rows.map((r) => [r.question_key, r]));
}

export function saveAnswer(db: DB, a: { label: string; answer: string; approved: boolean; key?: string }) {
  const key = a.key ?? questionKey(a.label);
  const cat = classifyQuestion(a.label);
  const t = now();
  db.prepare(
    `INSERT INTO application_answers (question_key, question_label, answer, category, sensitive, approved, approved_at, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)
     ON CONFLICT(question_key) DO UPDATE SET answer = excluded.answer, approved = excluded.approved,
       approved_at = excluded.approved_at, updated_at = excluded.updated_at, question_label = excluded.question_label`,
  ).run(key, a.label, a.answer, cat, SENSITIVE.includes(cat) ? 1 : 0, a.approved ? 1 : 0, a.approved ? t : null, t, t);
  return key;
}

/**
 * Decide the value for one form field. Personal facts come from the profile;
 * anything sensitive or unfamiliar comes only from an answer you approved, or stays empty.
 */
export function resolveField(
  item: Omit<FieldPlanItem, 'value' | 'source' | 'needsReview' | 'category'> & { category?: QuestionCategory },
  profile: CandidateProfile,
  approved: Map<string, ApprovedAnswer>,
  ctx: { resumePath: string; coverLetter: string | null },
): FieldPlanItem {
  const category = item.category ?? classifyQuestion(item.label, item.fieldName);
  const base = { ...item, category };
  const fromProfile = (value: string | null | undefined): FieldPlanItem =>
    value ? { ...base, value, source: 'profile', needsReview: false } : unresolved();
  const saved = approved.get(item.key);
  const unresolved = (note?: string): FieldPlanItem => {
    if (saved?.answer != null && optionOk(saved.answer)) return { ...base, value: saved.answer, source: 'approved', needsReview: false };
    return { ...base, value: null, source: null, needsReview: item.required, note: note ?? (item.required ? 'Needs your answer' : 'Left blank') };
  };
  const optionOk = (v: string) => !['select', 'multiselect'].includes(item.type) || item.options.length === 0 || v.split('|').every((x) => item.options.includes(x));

  switch (category) {
    case 'first_name': return fromProfile(profile.firstName);
    case 'last_name': return fromProfile(profile.lastName);
    case 'preferred_name': return fromProfile(profile.preferredName ?? profile.firstName);
    case 'full_name': return fromProfile(`${profile.preferredName ?? profile.firstName} ${profile.lastName}`);
    case 'email': return fromProfile(profile.email);
    case 'phone': return profile.phone ? fromProfile(profile.phone) : unresolved('Add your phone number in Answers');
    case 'linkedin': return fromProfile(profile.links.linkedin);
    case 'github': return fromProfile(profile.links.github);
    case 'portfolio': return fromProfile(profile.links.portfolio);
    case 'location': {
      if (item.type === 'text' || item.type === 'textarea') return fromProfile(`${profile.location.city}, ${profile.location.state}, ${profile.location.country}`);
      return unresolved('Pick your location option');
    }
    case 'resume': return { ...base, value: ctx.resumePath, source: 'file', needsReview: false };
    case 'cover_letter':
      return ctx.coverLetter
        ? { ...base, value: ctx.coverLetter, source: 'generated', needsReview: false }
        : unresolved();
    case 'freeform': {
      if (saved?.answer) return unresolved();
      if (item.required && ctx.coverLetter) {
        const draft = ctx.coverLetter.split('\n\n').slice(0, 2).join('\n\n');
        return { ...base, value: draft, source: 'generated', needsReview: true, note: 'Draft taken from your cover letter. Edit it before approving.' };
      }
      return unresolved();
    }
    default:
      return unresolved(SENSITIVE.includes(category) ? 'Sensitive question: answered only from an answer you approve' : undefined);
  }
}
