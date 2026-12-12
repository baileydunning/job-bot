import fs from 'node:fs';
import type { DB } from '../database/db.js';
import { json, now } from '../database/db.js';
import { paths } from './paths.js';
import { SettingsSchema, type Settings } from './settings.js';

export function getSettings(db: DB): Settings {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'app'").get() as { value: string } | undefined;
  return SettingsSchema.parse(json(row?.value, {}));
}

/**
 * Patch settings. Safety-critical fields are guarded: autonomous mode can only be
 * selected once autonomousApprovedAt has been set by the explicit CLI command.
 */
export function updateSettings(db: DB, patch: Partial<Settings>, opts: { allowAutonomousApproval?: boolean } = {}): Settings {
  const current = getSettings(db);
  const next = SettingsSchema.parse({ ...current, ...patch });
  if (!opts.allowAutonomousApproval) next.autonomousApprovedAt = current.autonomousApprovedAt;
  if (next.mode === 'autonomous' && !next.autonomousApprovedAt) {
    throw new Error('Autonomous mode needs explicit approval first: npm run cli -- autonomous enable --i-understand');
  }
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES ('app', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(JSON.stringify(next), now());
  return next;
}

/** Emergency stop: a STOP file in the data directory halts every submission. */
export function emergencyStopActive(): boolean {
  return fs.existsSync(paths.stopFile());
}

export function submissionsAllowed(db: DB): { allowed: boolean; reason?: string } {
  if (emergencyStopActive()) return { allowed: false, reason: 'Emergency stop is active (data/STOP exists).' };
  const s = getSettings(db);
  if (!s.submissionsEnabled) return { allowed: false, reason: 'Submissions are disabled in settings.' };
  if (s.mode === 'dry-run') return { allowed: false, reason: 'Operating mode is dry-run.' };
  return { allowed: true };
}
