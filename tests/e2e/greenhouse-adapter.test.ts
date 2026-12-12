import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixture, fixtureCtx, memDb, NOW, settings, testProfile } from '../helpers.js';
import { setDb } from '../../src/database/db.js';
import { upsertCompany } from '../../src/database/repo.js';
import { runDiscovery } from '../../src/discovery/index.js';
import { runMatching } from '../../src/matching/index.js';
import { prepareApplication } from '../../src/applications/prepare.js';
import { saveAnswer } from '../../src/applications/answers.js';
import { submitApproved } from '../../src/applications/submit.js';
import { getApplication, planOf, recoverInterrupted, transition } from '../../src/applications/state.js';
import { updateSettings } from '../../src/config/store.js';
import { ingestInbox } from '../../src/inbox/ingest.js';

// Use a system Chrome when Playwright's own browser is not installed.
if (!process.env.JOBBOT_CHROMIUM_PATH && fs.existsSync('/usr/bin/google-chrome')) process.env.JOBBOT_CHROMIUM_PATH = '/usr/bin/google-chrome';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jobbot-e2e-'));
process.env.JOBBOT_DATA_DIR = tmp;
const resume = path.join(tmp, 'resume.pdf');
fs.writeFileSync(resume, '%PDF-1.4 test resume');
process.env.JOBBOT_RESUME_PATH = resume;

let server: http.Server;
let base = '';
const submissions: unknown[] = [];

beforeAll(async () => {
  const html = fixture('mock-greenhouse.html');
  server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/submit') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => { submissions.push(JSON.parse(body)); res.end('ok'); });
      return;
    }
    if (req.url?.startsWith('/examplelearn/jobs/1001')) { res.setHeader('content-type', 'text/html'); res.end(html); return; }
    res.statusCode = 404; res.end('not found');
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => server.close());
beforeEach(() => { submissions.length = 0; fs.rmSync(path.join(tmp, 'STOP'), { force: true }); });

async function preparedApp(urlSuffix = '') {
  const db = memDb();
  setDb(db);
  upsertCompany(db, { name: 'ExampleLearn', provider: 'greenhouse', boardToken: 'examplelearn', industry: 'edtech' });
  const ctx = fixtureCtx({
    'boards/examplelearn/jobs?': fixture('greenhouse-board.json'),
    'boards/examplelearn/jobs/1001': fixture('greenhouse-job-1001.json'),
  });
  await runDiscovery(db, settings(), ctx);
  runMatching(db, testProfile(), settings(), NOW);
  const job = db.prepare("SELECT id FROM jobs WHERE title = 'Frontend Engineer'").get() as { id: number };
  // Point the job at the local mock form.
  db.prepare('UPDATE jobs SET application_url = ? WHERE id = ?').run(`${base}/examplelearn/jobs/1001${urlSuffix}`, job.id);
  const prep = await prepareApplication(db, job.id, { ctx, profile: testProfile(), settings: settings() });
  if (prep.status !== 'prepared') throw new Error(prep.reason);
  return { db, ctx, app: prep.app, jobId: job.id };
}

describe('preparing an application', () => {
  it('fills known fields, never guesses sensitive answers, and waits for review', async () => {
    const { app } = await preparedApp();
    expect(app.state).toBe('Needs Review');
    const plan = planOf(app);
    const by = (label: string) => plan.find((p) => p.label.startsWith(label))!;
    expect(by('First Name')).toMatchObject({ value: 'Alex', source: 'profile' });
    expect(by('Website').value).toBe('https://example.com');
    expect(by('Phone')).toMatchObject({ value: null, needsReview: true });
    expect(by('Are you legally authorized')).toMatchObject({ value: null, category: 'work_authorization', needsReview: true });
    expect(by('Will you now')).toMatchObject({ value: null, category: 'sponsorship' });
    expect(by('Gender')).toMatchObject({ value: null, needsReview: false });
    expect(app.cover_letter).toMatch(/^Hi ExampleLearn team,/);
    expect(app.cover_letter).not.toMatch(/—/);
  });
});

describe('Greenhouse adapter against a local mock form', () => {
  async function approveWithAnswers(db: ReturnType<typeof memDb>, appId: number, extra: Record<string, unknown> = {}) {
    const inbox = path.join(tmp, 'inbox');
    fs.mkdirSync(inbox, { recursive: true });
    fs.writeFileSync(path.join(inbox, `${Date.now()}-approve.json`), JSON.stringify({
      type: 'approve', applicationId: appId,
      fields: {
        phone: '555-0100',
        'are you legally authorized to work in the united states': 'Yes',
        'will you now or in the future require visa sponsorship': 'No',
      },
      saveAnswers: ['phone'],
      ...extra,
    }));
    return ingestInbox(db);
  }

  it('dry run fills the form, captures evidence, submits nothing and returns it to review', async () => {
    const { db, ctx, app } = await preparedApp();
    await approveWithAnswers(db, app.id);
    expect(getApplication(db, app.id)!.state).toBe('Approved');
    const stats = await submitApproved(db, { ctx });
    expect(stats.dryRunFilled).toBe(1);
    expect(submissions).toHaveLength(0);
    const after = getApplication(db, app.id)!;
    expect(after.state).toBe('Needs Review');
    expect(fs.existsSync(after.evidence_path!)).toBe(true);
  });

  it('submits once when enabled, records evidence, and never resubmits', async () => {
    const { db, ctx, app } = await preparedApp();
    updateSettings(db, { submissionsEnabled: true, mode: 'assisted' });
    await approveWithAnswers(db, app.id, { coverLetter: 'Edited letter. Thank you for your time.\n\nAlex Example' });
    const stats = await submitApproved(db, { ctx });
    expect(stats.submitted).toBe(1);
    expect(submissions).toHaveLength(1);
    const sent = submissions[0] as Record<string, string>;
    expect(sent).toMatchObject({ first_name: 'Alex', email: 'alex@example.com', phone: '555-0100', question_203: '1', question_204: '0', question_202: 'https://example.com' });
    expect(sent.resume).toBe('resume.pdf');
    expect(sent.cover_letter).toMatch(/cover-letter\.txt$/);
    expect(fs.readFileSync(path.join(tmp, 'materials', `${app.id}-cover-letter.txt`), 'utf8')).toContain('Edited letter');
    const after = getApplication(db, app.id)!;
    expect(after).toMatchObject({ state: 'Submitted' });
    expect(after.confirmation_text).toMatch(/thank you for applying/i);

    // A second run, and a second approval attempt, send nothing.
    await submitApproved(db, { ctx });
    expect(() => transition(db, app.id, 'Approved')).toThrow();
    expect(submissions).toHaveLength(1);
    // The approved phone answer is reusable.
    expect((db.prepare("SELECT answer FROM application_answers WHERE question_key = 'phone'").get() as { answer: string }).answer).toBe('555-0100');
  });

  it('stops at a CAPTCHA and flags the application instead of retrying', async () => {
    const { db, ctx, app } = await preparedApp('?captcha=1');
    updateSettings(db, { submissionsEnabled: true, mode: 'assisted' });
    await approveWithAnswers(db, app.id);
    const stats = await submitApproved(db, { ctx });
    expect(stats.uncertain).toBe(1);
    expect(submissions).toHaveLength(0);
    expect(getApplication(db, app.id)!.state).toBe('Submission Uncertain');
    await submitApproved(db, { ctx });
    expect(getApplication(db, app.id)!.state).toBe('Submission Uncertain');
  });

  it('honors the emergency stop and the checkpoint', async () => {
    const { db, ctx, app } = await preparedApp();
    updateSettings(db, { submissionsEnabled: true, mode: 'assisted' });
    await approveWithAnswers(db, app.id);
    const failingCheckpoint = await submitApproved(db, { ctx, checkpoint: async () => false });
    expect(failingCheckpoint.attempted).toBe(0);
    expect(getApplication(db, app.id)!.state).toBe('Approved');

    fs.writeFileSync(path.join(tmp, 'STOP'), '');
    await submitApproved(db, { ctx });
    expect(submissions).toHaveLength(0);
    expect(getApplication(db, app.id)!.state).toBe('Approved');
  });

  it('marks a run that died mid-submit as uncertain, never as sendable', async () => {
    const { db, app } = await preparedApp();
    await approveWithAnswers(db, app.id);
    transition(db, app.id, 'Submitting');
    expect(recoverInterrupted(db)).toBe(1);
    expect(getApplication(db, app.id)!.state).toBe('Submission Uncertain');
  });
});
