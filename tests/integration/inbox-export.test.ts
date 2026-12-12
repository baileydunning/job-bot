import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { memDb } from '../helpers.js';
import { ingestInbox, inboxDir } from '../../src/inbox/ingest.js';
import { getSettings } from '../../src/config/store.js';
import { exportSite, siteDir } from '../../src/reporting/export.js';
import { exportApplicationsCsv, importApplicationsCsv } from '../../src/database/csv.js';
import { alreadySubmitted } from '../../src/applications/state.js';

process.env.JOBBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jobbot-inbox-'));

const drop = (name: string, body: unknown) => fs.writeFileSync(path.join(inboxDir(), name), JSON.stringify(body));

describe('dashboard decisions', () => {
  it('applies valid decisions, rejects bad ones, and archives every file', () => {
    const db = memDb();
    drop('1-settings.json', { type: 'settings', patch: { dailySubmissionLimit: 8, submissionsEnabled: true } });
    drop('2-sneaky.json', { type: 'settings', patch: { autonomousApprovedAt: '2026-01-01' } });
    drop('3-auto.json', { type: 'settings', patch: { mode: 'autonomous' } });
    drop('4-bad.json', { type: 'launch-missiles' });
    drop('5-answer.json', { type: 'answer', label: 'Phone', answer: '555-0100', approved: true });
    const r = ingestInbox(db);
    expect(r.map((x) => x.ok)).toEqual([true, true, false, false, true]);
    const s = getSettings(db);
    expect(s.dailySubmissionLimit).toBe(8);
    expect(s.autonomousApprovedAt).toBeNull(); // unknown keys are stripped, never applied
    expect(s.mode).toBe('dry-run'); // autonomous needs the explicit confirmation decision
    expect(fs.readdirSync(inboxDir()).filter((f) => f.endsWith('.json'))).toHaveLength(0);

    drop('6-enable.json', { type: 'enable-autonomous', confirm: 'I understand that approved jobs will be submitted without asking me' });
    ingestInbox(db);
    expect(getSettings(db).mode).toBe('autonomous');
    expect(getSettings(db).autonomousApprovedAt).not.toBeNull();
  });

  it('exports dashboard JSON and imports past applications that block re-applying', () => {
    const db = memDb();
    const res = importApplicationsCsv(db, 'company,title,url,status,applied_at\nAcme,Frontend Engineer,https://job-boards.greenhouse.io/acme/jobs/1,Submitted,2026-11-01\n');
    expect(res.imported).toBe(1);
    expect(alreadySubmitted(db, 999, 'https://job-boards.greenhouse.io/acme/jobs/1?utm_source=x')).toBe(true);
    exportSite(db);
    const summary = JSON.parse(fs.readFileSync(path.join(siteDir(), 'summary.json'), 'utf8'));
    expect(summary.overview.applicationsSubmitted).toBe(1);
    expect(summary.settings).not.toHaveProperty('autonomousApprovedAt');
    expect(exportApplicationsCsv(db)).toContain('Acme,Frontend Engineer');
  });
});
