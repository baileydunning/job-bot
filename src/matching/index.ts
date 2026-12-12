import type { CandidateProfile } from '../candidate/profile.js';
import type { Settings } from '../config/settings.js';
import type { DB } from '../database/db.js';
import { json, now, tx } from '../database/db.js';
import { jobSkills, setJobStatus, type JobRow } from '../database/repo.js';
import { scoreJob, type ScoreResult } from './score.js';

export interface MatchStats {
  scored: number;
  excellent: number;
  strong: number;
  possible: number;
  archived: number;
  excluded: number;
}

/** Re-scores every open job that has not entered the application pipeline. */
export function runMatching(db: DB, profile: CandidateProfile, settings: Settings, nowMs = Date.now()): MatchStats {
  const stats: MatchStats = { scored: 0, excellent: 0, strong: 0, possible: 0, archived: 0, excluded: 0 };
  const rows = db.prepare(
    `SELECT j.*, COALESCE(c.excluded, 0) AS company_excluded FROM jobs j
     LEFT JOIN companies c ON c.id = j.company_id
     WHERE j.open_status != 'closed' AND j.status IN ('Discovered','Matched','Queued','Archived')
       AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id)`,
  ).all() as unknown as (JobRow & { company_excluded: number })[];

  tx(db, () => {
    for (const row of rows) {
      const result = scoreRow(row, profile, settings, nowMs);
      saveScore(db, row.id, result);
      stats.scored++;
      const tooOld = row.posted_at && nowMs - new Date(row.posted_at).getTime() > settings.maxPostingAgeDays * 86_400_000;
      if (result.excluded) {
        stats.excluded++;
        setJobStatus(db, row.id, 'Archived', `Excluded: ${result.exclusionReasons[0]}`);
      } else if (tooOld) {
        stats.archived++;
        setJobStatus(db, row.id, 'Archived', `Posted more than ${settings.maxPostingAgeDays} days ago`);
      } else if (result.band === 'archive') {
        stats.archived++;
        setJobStatus(db, row.id, 'Archived', `Score ${result.total} below ${settings.possibleThreshold}`);
      } else if (result.band === 'possible') {
        stats.possible++;
        setJobStatus(db, row.id, 'Matched', `Score ${result.total}`);
      } else {
        stats[result.band]++;
        setJobStatus(db, row.id, 'Queued', `Score ${result.total} (${result.band})`);
      }
    }
  });
  return stats;
}

export function scoreRow(row: JobRow & { company_excluded?: number }, profile: CandidateProfile, settings: Settings, nowMs = Date.now()): ScoreResult {
  const skills = jobSkills(row);
  return scoreJob(
    { ...row, requiredSkills: skills.required, preferredSkills: skills.preferred, companyExcluded: !!row.company_excluded },
    profile, settings, nowMs,
  );
}

export function saveScore(db: DB, jobId: number, r: ScoreResult) {
  db.prepare(
    `INSERT INTO job_scores (job_id, total, band, excluded, breakdown, exclusion_reasons, matching_skills,
       missing_qualifications, relevant_experience, uncertainties, role_family, scored_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(job_id) DO UPDATE SET total=excluded.total, band=excluded.band, excluded=excluded.excluded,
       breakdown=excluded.breakdown, exclusion_reasons=excluded.exclusion_reasons, matching_skills=excluded.matching_skills,
       missing_qualifications=excluded.missing_qualifications, relevant_experience=excluded.relevant_experience,
       uncertainties=excluded.uncertainties, role_family=excluded.role_family, scored_at=excluded.scored_at`,
  ).run(
    jobId, r.total, r.band, r.excluded ? 1 : 0,
    JSON.stringify({ categories: r.categories, autonomousBlockers: r.autonomousBlockers }),
    JSON.stringify(r.exclusionReasons), JSON.stringify(r.matchingSkills), JSON.stringify(r.missingQualifications),
    JSON.stringify(r.relevantExperience), JSON.stringify(r.uncertainties), r.roleFamily, now(),
  );
}

export interface StoredScore {
  total: number;
  band: string;
  excluded: boolean;
  categories: ScoreResult['categories'];
  autonomousBlockers: string[];
  exclusionReasons: string[];
  matchingSkills: string[];
  missingQualifications: string[];
  relevantExperience: string[];
  uncertainties: string[];
  roleFamily: ScoreResult['roleFamily'];
}

export function loadScore(db: DB, jobId: number): StoredScore | null {
  const r = db.prepare('SELECT * FROM job_scores WHERE job_id = ?').get(jobId) as Record<string, string | number> | undefined;
  if (!r) return null;
  const breakdown = json<{ categories: ScoreResult['categories']; autonomousBlockers: string[] }>(r.breakdown as string, { categories: [], autonomousBlockers: [] });
  return {
    total: r.total as number,
    band: r.band as string,
    excluded: !!r.excluded,
    categories: breakdown.categories,
    autonomousBlockers: breakdown.autonomousBlockers,
    exclusionReasons: json(r.exclusion_reasons as string, []),
    matchingSkills: json(r.matching_skills as string, []),
    missingQualifications: json(r.missing_qualifications as string, []),
    relevantExperience: json(r.relevant_experience as string, []),
    uncertainties: json(r.uncertainties as string, []),
    roleFamily: r.role_family as ScoreResult['roleFamily'],
  };
}
