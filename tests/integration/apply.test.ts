import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { fixture, fixtureCtx, memDb, NOW, settings, testProfile } from '../helpers.js';
import { upsertCompany } from '../../src/database/repo.js';
import { runDiscovery } from '../../src/discovery/index.js';
import { runMatching } from '../../src/matching/index.js';
import { inboxDir } from '../../src/inbox/ingest.js';
import { saveAnswer } from '../../src/applications/answers.js';
import { applicationForJob } from '../../src/applications/state.js';
import { runPipeline } from '../../src/scheduler/pipeline.js';

process.env.JOBBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'jobbot-apply-'));
process.env.JOBBOT_RESUME_PATH = path.join(process.env.JOBBOT_DATA_DIR, 'resume.pdf');
fs.writeFileSync(process.env.JOBBOT_RESUME_PATH, 'x');

async function setup() {
  const db = memDb();
  upsertCompany(db, { name: 'ExampleLearn', provider: 'greenhouse', boardToken: 'examplelearn', industry: 'edtech' });
  const ctx = fixtureCtx({
    'boards/examplelearn/jobs?': fixture('greenhouse-board.json'),
    'boards/examplelearn/jobs/1001': fixture('greenhouse-job-1001.json'),
  });
  await runDiscovery(db, settings(), ctx);
  runMatching(db, testProfile(), settings(), NOW);
  const jobId = (db.prepare("SELECT id FROM jobs WHERE title = 'Frontend Engineer'").get() as { id: number }).id;
  return { db, ctx, jobId };
}

const clickApply = (jobId: number) =>
  fs.writeFileSync(path.join(inboxDir(), `${Date.now()}-apply.json`), JSON.stringify({ type: 'apply', jobId }));

describe('one-click Apply', () => {
  it('prepares and waits in review when an answer is missing', async () => {
    const { db, ctx, jobId } = await setup();
    clickApply(jobId);
    await runPipeline(db, { kind: 'submit', ctx, profile: testProfile(), log: () => {} });
    const app = applicationForJob(db, jobId)!;
    expect(app.state).toBe('Needs Review');
    expect(app.last_error).toMatch(/You clicked Apply.*Phone/);
  });

  it('prepares and approves when every required answer is known', async () => {
    const { db, ctx, jobId } = await setup();
    saveAnswer(db, { label: 'Phone', answer: '555-0100', approved: true });
    saveAnswer(db, { label: 'Are you legally authorized to work in the United States?', answer: 'Yes', approved: true });
    saveAnswer(db, { label: 'Will you now or in the future require visa sponsorship?', answer: 'No', approved: true });
    clickApply(jobId);
    await runPipeline(db, { kind: 'submit', ctx, profile: testProfile(), log: () => {} });
    expect(applicationForJob(db, jobId)!.state).toBe('Approved');
  });
});
