import { describe, expect, it } from 'vitest';
import { fixture, fixtureCtx, memDb, NOW, settings, testProfile } from '../helpers.js';
import { runDiscovery } from '../../src/discovery/index.js';
import { runMatching, loadScore } from '../../src/matching/index.js';
import { upsertCompany, upsertJob, type JobRow } from '../../src/database/repo.js';
import { greenhouseToJob } from '../../src/discovery/providers/greenhouse.js';

function setup() {
  const db = memDb();
  upsertCompany(db, { name: 'ExampleLearn', provider: 'greenhouse', boardToken: 'examplelearn', industry: 'edtech' });
  const ctx = fixtureCtx({ 'boards/examplelearn/jobs?': fixture('greenhouse-board.json') });
  return { db, ctx };
}

const byTitle = (db: ReturnType<typeof memDb>, title: string) =>
  db.prepare('SELECT * FROM jobs WHERE title = ?').get(title) as unknown as JobRow;

describe('Greenhouse discovery', () => {
  it('normalizes postings without inventing posting dates', async () => {
    const { db, ctx } = setup();
    const stats = await runDiscovery(db, settings(), ctx);
    expect(stats).toMatchObject({ companies: 1, fetched: 7, newJobs: 7, errors: [] });
    const fe = byTitle(db, 'Frontend Engineer');
    expect(fe).toMatchObject({
      remote_eligibility: 'us-remote', comp_min: 130000, comp_max: 165000, industry: 'edtech',
      posted_at: '2026-12-10T16:00:00.000Z', posted_at_source: 'greenhouse.first_published',
      application_url: 'https://job-boards.greenhouse.io/examplelearn/jobs/1001',
    });
    expect(fe.posted_at).not.toBe(fe.discovered_at);
  });

  it('is idempotent across runs and closes postings that disappear', async () => {
    const { db, ctx } = setup();
    await runDiscovery(db, settings(), ctx);
    const again = await runDiscovery(db, settings(), ctx);
    expect(again.newJobs).toBe(0);
    expect((db.prepare('SELECT COUNT(*) n FROM jobs').get() as { n: number }).n).toBe(7);

    const board = JSON.parse(fixture('greenhouse-board.json'));
    board.jobs = board.jobs.filter((j: { id: number }) => j.id !== 1006);
    const ctx2 = fixtureCtx({ 'boards/examplelearn/jobs?': JSON.stringify(board) });
    const third = await runDiscovery(db, settings(), ctx2);
    expect(third.closed).toBe(1);
    expect(byTitle(db, 'Gameplay Engineer').open_status).toBe('closed');
  });

  it('dedupes the same job arriving from a second source', async () => {
    const { db, ctx } = setup();
    await runDiscovery(db, settings(), ctx);
    const board = JSON.parse(fixture('greenhouse-board.json'));
    const copy = greenhouseToJob(board.jobs[0], 'examplelearn', 'ExampleLearn', ctx);
    const r = upsertJob(db, { ...copy, provider: 'remotive', externalId: 'r-1', applicationUrl: 'https://remotive.com/x' }, null);
    expect(r.isNew).toBe(false);
    expect(byTitle(db, 'Frontend Engineer').provider).toBe('greenhouse');
  });

  it('records a missing board instead of failing the run', async () => {
    const db = memDb();
    upsertCompany(db, { name: 'Nope', provider: 'greenhouse', boardToken: 'nope' });
    const stats = await runDiscovery(db, settings(), fixtureCtx({}));
    expect(stats.errors[0]).toMatch(/not found/);
  });
});

describe('matching', () => {
  it('ranks a hands-on frontend role highly and excludes customer-facing and ineligible roles', async () => {
    const { db, ctx } = setup();
    await runDiscovery(db, settings(), ctx);
    runMatching(db, testProfile(), settings(), NOW);

    const fe = byTitle(db, 'Frontend Engineer');
    const feScore = loadScore(db, fe.id)!;
    expect(feScore.excluded).toBe(false);
    expect(feScore.total).toBeGreaterThanOrEqual(75);
    expect(fe.status).toBe('Queued');
    expect(feScore.matchingSkills).toEqual(expect.arrayContaining(['TypeScript', 'React']));
    expect(feScore.roleFamily).toBe('edtech');

    const expectExcluded = (title: string, reason: RegExp) => {
      const row = byTitle(db, title);
      const s = loadScore(db, row.id)!;
      expect(s.excluded, title).toBe(true);
      expect(s.exclusionReasons.join(' | '), title).toMatch(reason);
      expect(row.status).toBe('Archived');
    };
    expectExcluded('Forward Deployed Engineer', /forward/i);
    expectExcluded('Software Engineer, Enterprise', /customer-facing/i);
    expectExcluded('Senior Software Engineer', /Colorado/);
    expectExcluded('Staff Software Engineer', /staff/i);
    expectExcluded('Software Engineer', /Hybrid/);
  });

  it('flags undisclosed pay as uncertain rather than excluding', async () => {
    const { db, ctx } = setup();
    await runDiscovery(db, settings(), ctx);
    runMatching(db, testProfile(), settings(), NOW);
    const s = loadScore(db, byTitle(db, 'Gameplay Engineer').id)!;
    expect(s.excluded).toBe(false);
    expect(s.uncertainties).toContain('Compensation not disclosed');
    expect(s.autonomousBlockers).toContain('Compensation not disclosed');
    expect(s.roleFamily).toBe('game');
  });

  it('respects configurable weights', async () => {
    const { db, ctx } = setup();
    await runDiscovery(db, settings(), ctx);
    const s = settings();
    s.weights = { technical: 0, handsOn: 0, seniority: 0, remote: 0, compensation: 0, industry: 0, freshness: 10 };
    runMatching(db, testProfile(), s, NOW);
    expect(loadScore(db, byTitle(db, 'Frontend Engineer').id)!.total).toBe(100);
  });
});
