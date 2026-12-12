/** Versioned, append-only migrations. Never edit a shipped migration; add a new one. */
export const migrations: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE companies (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL CHECK (provider IN ('greenhouse','lever','ashby','career-page','other')),
  board_token TEXT,
  careers_url TEXT,
  industry TEXT,
  notes TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  excluded INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (provider, board_token)
);

CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  fingerprint TEXT NOT NULL UNIQUE,
  company_id INTEGER REFERENCES companies(id),
  company_name TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  location TEXT,
  remote_eligibility TEXT NOT NULL DEFAULT 'unknown',
  remote_notes TEXT,
  comp_min REAL,
  comp_max REAL,
  comp_currency TEXT,
  comp_interval TEXT,
  comp_raw TEXT,
  employment_type TEXT,
  seniority TEXT,
  posted_at TEXT,
  posted_at_source TEXT,
  discovered_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  application_url TEXT NOT NULL,
  normalized_url TEXT NOT NULL,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  board_token TEXT,
  required_skills TEXT NOT NULL DEFAULT '[]',
  preferred_skills TEXT NOT NULL DEFAULT '[]',
  industry TEXT,
  status TEXT NOT NULL DEFAULT 'Discovered',
  open_status TEXT NOT NULL DEFAULT 'open',
  last_checked_at TEXT,
  raw_json TEXT
);
CREATE INDEX jobs_status ON jobs(status);
CREATE INDEX jobs_normalized_url ON jobs(normalized_url);
CREATE UNIQUE INDEX jobs_provider_external ON jobs(provider, external_id);

CREATE TABLE job_sources (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  url TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE (provider, external_id)
);

CREATE TABLE job_scores (
  job_id INTEGER PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
  total REAL NOT NULL,
  band TEXT NOT NULL,
  excluded INTEGER NOT NULL DEFAULT 0,
  breakdown TEXT NOT NULL,
  exclusion_reasons TEXT NOT NULL DEFAULT '[]',
  matching_skills TEXT NOT NULL DEFAULT '[]',
  missing_qualifications TEXT NOT NULL DEFAULT '[]',
  relevant_experience TEXT NOT NULL DEFAULT '[]',
  uncertainties TEXT NOT NULL DEFAULT '[]',
  role_family TEXT,
  scored_at TEXT NOT NULL
);

CREATE TABLE applications (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL UNIQUE REFERENCES jobs(id),
  normalized_url TEXT NOT NULL,
  state TEXT NOT NULL,
  mode TEXT,
  role_family TEXT,
  cover_letter TEXT,
  field_plan TEXT NOT NULL DEFAULT '[]',
  missing_fields TEXT NOT NULL DEFAULT '[]',
  evidence_path TEXT,
  confirmation_text TEXT,
  prepared_at TEXT,
  approved_at TEXT,
  submitted_at TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  source TEXT NOT NULL DEFAULT 'bot',
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX applications_state ON applications(state);
CREATE UNIQUE INDEX applications_url_submitted ON applications(normalized_url)
  WHERE state IN ('Submitting','Submitted','Submission Uncertain','Interview','Rejected','Offer');

CREATE TABLE application_answers (
  id INTEGER PRIMARY KEY,
  question_key TEXT NOT NULL UNIQUE,
  question_label TEXT NOT NULL,
  answer TEXT,
  category TEXT NOT NULL,
  sensitive INTEGER NOT NULL DEFAULT 0,
  approved INTEGER NOT NULL DEFAULT 0,
  approved_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE pending_questions (
  id INTEGER PRIMARY KEY,
  application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  question_key TEXT NOT NULL,
  label TEXT NOT NULL,
  required INTEGER NOT NULL,
  field_type TEXT NOT NULL,
  options TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TEXT NOT NULL,
  UNIQUE (application_id, question_key)
);

CREATE TABLE candidate_profiles (
  id INTEGER PRIMARY KEY,
  hash TEXT NOT NULL UNIQUE,
  profile_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE application_events (
  id INTEGER PRIMARY KEY,
  job_id INTEGER NOT NULL,
  application_id INTEGER,
  from_state TEXT,
  to_state TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX application_events_job ON application_events(job_id);

CREATE TABLE automation_runs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  status TEXT NOT NULL,
  stats TEXT NOT NULL DEFAULT '{}',
  errors TEXT NOT NULL DEFAULT '[]',
  report_path TEXT
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`,
  },
];
