import { useCallback, useEffect, useMemo, useState } from 'react';
import { GitHub, type WorkflowRun } from './github';
import { Login } from './Login';
import { lock, sessionToken, storedConfig, type VaultConfig } from './vault';
import type { Answer, Application, Company, InboxResult, JobSummary, Summary } from './types';
import { Overview } from './pages/Overview';
import { Jobs } from './pages/Jobs';
import { Review } from './pages/Review';
import { Answers } from './pages/Answers';
import { SettingsPage } from './pages/Settings';
import { Reports } from './pages/Reports';

export interface Data {
  summary: Summary | null;
  jobs: JobSummary[];
  applications: Application[];
  answers: Answer[];
  companies: Company[];
  inboxResults: InboxResult[];
  pending: string[];
  runs: WorkflowRun[];
  /** Live: whether the STOP file exists right now. */
  stopped: boolean;
}

export interface Ctx {
  gh: GitHub;
  data: Data;
  reload: () => Promise<void>;
  /** Write a decision, optionally start the submit workflow, then tell the user what happens next. */
  act: (decision: Record<string, unknown> & { type: string }, opts?: { runNow?: boolean; note?: string }) => Promise<void>;
  toast: (msg: string, kind?: 'ok' | 'error') => void;
  /** Switch tabs, optionally opening one application in Review. */
  goto: (tab: Tab, appId?: number) => void;
}

const TABS = ['Overview', 'Review', 'Jobs', 'Answers', 'Settings', 'Reports'] as const;
export type Tab = (typeof TABS)[number];

export function App() {
  const [gh, setGh] = useState<GitHub | null>(() => {
    const t = sessionToken();
    const cfg = storedConfig();
    return t && cfg ? new GitHub(t, cfg) : null;
  });
  if (!gh) return <Login onReady={(t: string, cfg: VaultConfig) => setGh(new GitHub(t, cfg))} />;
  return <Shell gh={gh} onLock={() => { lock(); setGh(null); }} />;
}

function Shell({ gh, onLock }: { gh: GitHub; onLock: () => void }) {
  const [tab, setTab] = useState<Tab>(() => (TABS.find((t) => `#${t.toLowerCase()}` === location.hash) ?? 'Review'));
  const [data, setData] = useState<Data>({ summary: null, jobs: [], applications: [], answers: [], companies: [], inboxResults: [], pending: [], runs: [], stopped: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toasts, setToasts] = useState<{ id: number; msg: string; kind: string }[]>([]);

  const toast = useCallback((msg: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, msg, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [summary, jobs, applications, answers, companies, inboxResults, pending, runs, stopFile] = await Promise.all([
        gh.readJson<Summary | null>('site/summary.json', null),
        gh.readJson<JobSummary[]>('site/jobs.json', []),
        gh.readJson<Application[]>('site/applications.json', []),
        gh.readJson<Answer[]>('site/answers.json', []),
        gh.readJson<Company[]>('site/companies.json', []),
        gh.readJson<InboxResult[]>('site/inbox-results.json', []),
        gh.list('inbox').then((f) => f.filter((x) => x.type === 'file' && x.name.endsWith('.json')).map((x) => x.name)),
        gh.runs(),
        gh.readText('STOP'),
      ]);
      setData({ summary, jobs, applications, answers, companies, inboxResults, pending, runs, stopped: stopFile !== null });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [gh]);

  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => { location.hash = tab.toLowerCase(); }, [tab]);

  // While a workflow is running, check back every 30 seconds.
  const running = data.runs.some((r) => r.status !== 'completed');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void reload(), 30_000);
    return () => clearInterval(t);
  }, [running, reload]);

  const act = useCallback<Ctx['act']>(async (decision, opts = {}) => {
    try {
      await gh.decide(decision);
    } catch (err) {
      toast(`Could not save: ${(err as Error).message}`, 'error');
      throw err;
    }
    if (opts.runNow) {
      try {
        await gh.dispatch('submit.yml');
      } catch (err) {
        // The click is saved either way; only starting the run failed.
        toast(`Saved, but GitHub could not start a run (${(err as Error).message}). If you are testing before the code repo exists, keep "npm run cli -- watch" running on your Mac and it will pick this up.`, 'error');
        await reload();
        return;
      }
    }
    toast(opts.note ?? (opts.runNow ? 'Saved. A run has started and will apply it in a few minutes.' : 'Saved. It applies on the next run.'));
    await reload();
  }, [gh, reload, toast]);

  const goto = useCallback<Ctx['goto']>((t, appId) => {
    if (appId != null) sessionStorage.setItem('jobbot.focus', String(appId));
    setTab(t);
  }, []);

  const ctx: Ctx = useMemo(() => ({ gh, data, reload, act, toast, goto }), [gh, data, reload, act, toast, goto]);
  const reviewCount = data.applications.filter((a) => ['Needs Review', 'Submission Uncertain'].includes(a.state)).length;
  const s = data.summary?.settings;

  return (
    <div className="shell">
      <header>
        <div className="brand">Job bot</div>
        <nav>
          {TABS.map((t) => (
            <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
              {t}{t === 'Review' && reviewCount > 0 && <span className="pill">{reviewCount}</span>}
            </button>
          ))}
        </nav>
        <div className="status">
          {data.stopped && <span className="badge danger">Stopped</span>}
          {s && <span className={`badge ${s.submissionsEnabled && s.mode !== 'dry-run' && !data.stopped ? 'live' : ''}`}>{s.submissionsEnabled && s.mode !== 'dry-run' && !data.stopped ? `Sending (${s.mode})` : 'Not sending'}</span>}
          {running && <span className="badge info">Run in progress</span>}
          {data.pending.length > 0 && <span className="badge" title={data.pending.join('\n')}>{data.pending.length} waiting for next run</span>}
          <button onClick={() => void reload()} disabled={loading}>{loading ? 'Loading…' : 'Refresh'}</button>
          <button onClick={onLock}>Lock</button>
        </div>
      </header>
      {error && <div className="banner error">Could not load data: {error}</div>}
      {!data.summary && !loading && !error && (
        <div className="banner">No data yet. Run the daily workflow once (Overview, “Run search now”) to fill the dashboard.</div>
      )}
      <main>
        {tab === 'Overview' && <Overview ctx={ctx} />}
        {tab === 'Review' && <Review ctx={ctx} />}
        {tab === 'Jobs' && <Jobs ctx={ctx} />}
        {tab === 'Answers' && <Answers ctx={ctx} />}
        {tab === 'Settings' && <SettingsPage ctx={ctx} />}
        {tab === 'Reports' && <Reports ctx={ctx} />}
      </main>
      <div className="toasts">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.msg}</div>)}</div>
    </div>
  );
}
