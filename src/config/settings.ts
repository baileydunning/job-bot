import { z } from 'zod';

export const OperatingMode = z.enum(['dry-run', 'assisted', 'autonomous']);
export type OperatingMode = z.infer<typeof OperatingMode>;

export const ScoringWeights = z.object({
  technical: z.number().min(0).default(25),
  handsOn: z.number().min(0).default(20),
  seniority: z.number().min(0).default(15),
  remote: z.number().min(0).default(15),
  compensation: z.number().min(0).default(10),
  industry: z.number().min(0).default(10),
  freshness: z.number().min(0).default(5),
});
export type ScoringWeights = z.infer<typeof ScoringWeights>;

export const DEFAULT_TARGET_TITLES = [
  'Software Engineer', 'Software Engineer II', 'Frontend Software Engineer', 'Frontend Engineer',
  'Front-End Engineer', 'Full-Stack Software Engineer', 'Full Stack Engineer', 'Full-Stack Developer',
  'Senior Software Engineer', 'Senior Frontend Engineer', 'Product Engineer', 'UI Engineer',
  'Web Application Engineer', 'Web Engineer', 'JavaScript Developer', 'TypeScript Developer',
  'Game Developer', 'Gameplay Engineer', 'Game Systems Engineer', 'Game Tools Engineer',
  'Educational Software Engineer', 'Creative Technologist', 'Interactive Developer', 'Design Engineer',
  'Accessibility Engineer', 'Developer Experience Engineer', 'Platform Software Engineer',
  'Platform Engineer', 'Web Developer', 'Application Engineer',
];

export const DEFAULT_EXCLUDED_TITLE_PATTERNS = [
  'forward[- ]deployed', 'solutions? architect', 'solutions? engineer', 'customer engineer',
  'sales engineer', 'pre-?sales', 'implementation (engineer|consultant|specialist|manager)',
  'technical account manager', '\\btam\\b', 'professional services', 'customer success',
  'technical consultant', '\\bconsultant\\b', 'engineering manager', 'manager,? engineering',
  'head of engineering', 'director', '\\bvp\\b', 'vice president', 'support engineer',
  'field engineer', 'deployment engineer', 'integration engineer',
  '\\bstaff\\b', '\\bprincipal\\b', '\\bdistinguished\\b', '\\bfellow\\b',
  '\\bintern(ship)?\\b', 'apprentice', 'recruiter', 'account executive',
];

export const DEFAULT_INDUSTRIES = [
  'edtech', 'gaming', 'outdoor', 'geospatial', 'climate', 'science', 'creative-tools',
  'accessibility', 'developer-tools', 'mission-driven',
];

export const SettingsSchema = z.object({
  mode: OperatingMode.default('dry-run'),
  /** Global submission switch. Nothing is ever submitted while this is false. */
  submissionsEnabled: z.boolean().default(false),
  /** Set only by the explicit `autonomous enable` CLI command. */
  autonomousApprovedAt: z.string().nullable().default(null),
  dailySubmissionLimit: z.number().int().min(0).max(50).default(5),
  autoApplyThreshold: z.number().min(0).max(100).default(85),
  reviewThreshold: z.number().min(0).max(100).default(75),
  possibleThreshold: z.number().min(0).max(100).default(60),
  salary: z.object({
    minimumBase: z.number().default(100_000),
    preferredMin: z.number().default(120_000),
    preferredMax: z.number().default(180_000),
  }).default({ minimumBase: 100_000, preferredMin: 120_000, preferredMax: 180_000 }),
  freshnessHours: z.number().default(72),
  /** Postings older than this are not scored at all. */
  maxPostingAgeDays: z.number().default(30),
  targetTitles: z.array(z.string()).default(DEFAULT_TARGET_TITLES),
  excludedTitlePatterns: z.array(z.string()).default(DEFAULT_EXCLUDED_TITLE_PATTERNS),
  excludedCompanies: z.array(z.string()).default([]),
  excludedKeywords: z.array(z.string()).default([]),
  industryPriority: z.array(z.string()).default(DEFAULT_INDUSTRIES),
  homeState: z.string().default('Colorado'),
  homeStateAbbr: z.string().default('CO'),
  weights: ScoringWeights.default({
    technical: 25, handsOn: 20, seniority: 15, remote: 15, compensation: 10, industry: 10, freshness: 5,
  }),
  /** Relative paths are inside the data directory. */
  resumePath: z.string().default('resume/resume.pdf'),
  schedule: z.object({ hour: z.number().int().min(0).max(23).default(8), minute: z.number().int().min(0).max(59).default(0) })
    .default({ hour: 8, minute: 0 }),
  /** Per-host delay between HTTP requests, in ms. */
  requestDelayMs: z.number().int().min(250).default(1000),
  providers: z.object({
    greenhouse: z.boolean().default(true),
    lever: z.boolean().default(true),
    ashby: z.boolean().default(true),
    careerPages: z.boolean().default(true),
    remotive: z.boolean().default(false),
  }).default({ greenhouse: true, lever: true, ashby: true, careerPages: true, remotive: false }),
  ollama: z.object({
    enabled: z.boolean().default(false),
    url: z.string().default('http://127.0.0.1:11434'),
    model: z.string().default('llama3.1:8b'),
  }).default({ enabled: false, url: 'http://127.0.0.1:11434', model: 'llama3.1:8b' }),
});

export type Settings = z.infer<typeof SettingsSchema>;

export function defaultSettings(): Settings {
  return SettingsSchema.parse({});
}
