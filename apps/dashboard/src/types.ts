export interface Category { key: string; label: string; weight: number; fraction: number; points: number; notes: string[] }

export interface Score {
  total: number;
  band: string;
  excluded: boolean;
  categories: Category[];
  autonomousBlockers: string[];
  exclusionReasons: string[];
  matchingSkills: string[];
  missingQualifications: string[];
  relevantExperience: string[];
  uncertainties: string[];
  roleFamily: string;
}

export interface JobSummary {
  id: number; company: string; title: string; location: string | null; remote: string;
  compMin: number | null; compMax: number | null; postedAt: string | null; discoveredAt: string;
  status: string; open: string; score: number | null; band: string | null; excluded: boolean;
  url: string; industry: string | null; provider: string;
}

export interface JobDetail extends Omit<JobSummary, 'score' | 'band' | 'excluded' | 'open'> {
  description: string; remoteNotes: string | null; compRaw: string | null; employmentType: string | null;
  seniority: string | null; postedAtSource: string | null; requiredSkills: string[]; preferredSkills: string[];
  score: Score | null; events: { from_state: string | null; to_state: string; note: string | null; created_at: string }[];
}

export interface Field {
  key: string; label: string; fieldName: string; type: 'text' | 'textarea' | 'file' | 'select' | 'multiselect' | 'checkbox';
  required: boolean; options: string[]; category: string; value: string | null; source: string | null; needsReview: boolean; note?: string;
}

export interface Application {
  id: number; jobId: number; company: string; title: string; url: string; provider: string; score: number | null;
  state: string; roleFamily: string | null; coverLetter: string | null; fields: Field[]; missing: string[];
  notes: string | null; lastError: string | null; evidence: string | null; confirmation: string | null;
  preparedAt: string | null; approvedAt: string | null; submittedAt: string | null; updatedAt: string; source: string; attempts: number;
}

export interface Answer { key: string; label: string; answer: string | null; category: string; sensitive: number; approved: number; updated_at: string }
export interface Company { id: number; name: string; provider: string; board_token: string | null; careers_url: string | null; industry: string | null; active: number; excluded: number; notes: string | null }
export interface InboxResult { file: string; ok: boolean; message: string; at: string }

export interface Settings {
  mode: 'dry-run' | 'assisted' | 'autonomous';
  submissionsEnabled: boolean;
  autonomousApproved: boolean;
  dailySubmissionLimit: number;
  autoApplyThreshold: number;
  reviewThreshold: number;
  possibleThreshold: number;
  salary: { minimumBase: number; preferredMin: number; preferredMax: number };
  freshnessHours: number;
  maxPostingAgeDays: number;
  targetTitles: string[];
  excludedTitlePatterns: string[];
  excludedCompanies: string[];
  excludedKeywords: string[];
  industryPriority: string[];
  weights: Record<string, number>;
  providers: Record<string, boolean>;
  ollama: { enabled: boolean; url: string; model: string };
  [k: string]: unknown;
}

export interface Summary {
  generatedAt: string;
  overview: {
    jobsDiscovered: number; qualifiedMatches: number; applicationsSubmitted: number; awaitingReview: number;
    approvedWaiting: number; uncertain: number; recruiterResponses: number; interviews: number; rejections: number;
    offers: number; responseRate: number;
    byIndustry: { k: string; n: number }[]; byRole: { k: string; n: number }[]; byProvider: { k: string; n: number }[];
  };
  settings: Settings;
  emergencyStop: boolean;
  lastRun: { startedAt: string; kind: string; errors: string[]; prepared?: number; discovered?: { fetched: number; newJobs: number }; submitted?: Record<string, unknown> } | null;
  reports: string[];
}
