import { useEffect, useMemo, useState } from 'react';
import type { Ctx } from '../App';
import type { JobDetail } from '../types';
import { ageDays, fmtDate, money } from '../ui';

const STATUS_FILTERS = ['Open matches', 'All', 'Archived'] as const;

export function Jobs({ ctx }: { ctx: Ctx }) {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<(typeof STATUS_FILTERS)[number]>('Open matches');
  const [minScore, setMinScore] = useState(60);
  const [remoteOnly, setRemoteOnly] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [newUrl, setNewUrl] = useState('');

  const jobs = useMemo(() => {
    const needle = q.toLowerCase();
    return ctx.data.jobs.filter((j) => {
      if (needle && !`${j.company} ${j.title} ${j.industry ?? ''}`.toLowerCase().includes(needle)) return false;
      if (status === 'Open matches' && (j.status === 'Archived' || j.excluded || (j.score ?? 0) < minScore)) return false;
      if (status === 'Archived' && j.status !== 'Archived') return false;
      if (remoteOnly && status !== 'Archived' && !['us-remote', 'remote-unspecified'].includes(j.remote)) return false;
      return true;
    });
  }, [ctx.data.jobs, q, status, minScore, remoteOnly]);

  return (
    <div className="split">
      <div className="list wide">
        <div className="toolbar">
          <input placeholder="Search company, title, industry" value={q} onChange={(e) => setQ(e.target.value)} />
          <select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>{STATUS_FILTERS.map((s) => <option key={s}>{s}</option>)}</select>
          {status === 'Open matches' && <label className="small">Min score <input type="number" min={0} max={100} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} style={{ width: 60 }} /></label>}
          <label className="check small"><input type="checkbox" checked={remoteOnly} onChange={(e) => setRemoteOnly(e.target.checked)} /> US remote</label>
        </div>
        <table className="jobs">
          <thead><tr><th>Score</th><th>Role</th><th>Pay</th><th>Posted</th><th>Status</th></tr></thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id} className={j.id === selected ? 'selected' : ''} onClick={() => setSelected(j.id)}>
                <td><span className={`score ${j.band ?? ''}`}>{j.excluded ? '✕' : j.score != null ? Math.round(j.score) : '–'}</span></td>
                <td><strong>{j.title}</strong><br /><span className="muted">{j.company}{j.industry && ` · ${j.industry}`}</span></td>
                <td>{money(j.compMin, j.compMax)}</td>
                <td>{j.postedAt ? `${ageDays(j.postedAt)}d ago` : <span className="muted" title={`Found ${fmtDate(j.discoveredAt)}; the board does not publish a posting date`}>unknown</span>}</td>
                <td>{j.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {jobs.length === 0 && <p className="muted">No jobs match these filters.</p>}
        <form className="toolbar" onSubmit={(e) => { e.preventDefault(); if (newUrl) void ctx.act({ type: 'add-job-url', url: newUrl }, { runNow: true }).then(() => setNewUrl('')); }}>
          <input type="url" placeholder="Add a job by its link" value={newUrl} onChange={(e) => setNewUrl(e.target.value)} />
          <button disabled={!newUrl}>Add job</button>
        </form>
      </div>
      {selected != null && <JobPanel key={selected} ctx={ctx} id={selected} />}
    </div>
  );
}

function ApplyButton({ ctx, jobId, pending }: { ctx: Ctx; jobId: number; pending: boolean }) {
  const [busy, setBusy] = useState(false);
  const settings = ctx.data.summary?.settings;
  const live = !!settings?.submissionsEnabled && settings.mode !== 'dry-run' && !ctx.data.stopped;
  if (pending) return <button disabled>Applying…</button>;
  return (
    <button className="primary" disabled={busy} title={live ? 'Prepares the application and sends it unless an answer is missing' : 'Submissions are off: this prepares the application and does a dry run'}
      onClick={() => {
        setBusy(true);
        sessionStorage.setItem(`jobbot.applied.${jobId}`, '1');
        void ctx.act({ type: 'apply', jobId }, {
          runNow: true,
          note: live
            ? 'Applying. If an answer is missing it will wait for you in Review; otherwise it is sent in a few minutes.'
            : 'Preparing it now. Submissions are off, so this is a dry run: the form is filled and checked, nothing is sent.',
        }).catch(() => sessionStorage.removeItem(`jobbot.applied.${jobId}`)).finally(() => setBusy(false));
      }}>
      {live ? 'Apply' : 'Apply (dry run)'}
    </button>
  );
}

function JobPanel({ ctx, id }: { ctx: Ctx; id: number }) {
  const [job, setJob] = useState<JobDetail | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    ctx.gh.readJson<JobDetail | null>(`site/jobs/${id}.json`, null).then(setJob).catch((e: Error) => setErr(e.message));
  }, [ctx.gh, id]);
  if (err) return <article className="editor"><p className="error">{err}</p></article>;
  if (!job) return <article className="editor"><p className="muted">Loading…</p></article>;
  const s = job.score;
  const app = ctx.data.applications.find((a) => a.jobId === id);
  const pendingApply = sessionStorage.getItem(`jobbot.applied.${id}`) && !app;

  return (
    <article className="editor">
      <header className="editor-head">
        <div>
          <h2>{job.title}</h2>
          <p className="muted">{job.company} · {job.location ?? 'Location not listed'} · {money(job.compMin, job.compMax)}</p>
        </div>
        <div className="actions">
          <a className="button" href={job.url} target="_blank" rel="noopener noreferrer">Open posting</a>
          {app && <button className="primary" onClick={() => ctx.goto('Review', app.id)}>{app.state === 'Needs Review' ? 'Review application' : `Application: ${app.state}`}</button>}
          {!app && !s?.excluded && (
            <ApplyButton ctx={ctx} jobId={id} pending={!!pendingApply} />
          )}
          <button onClick={() => void ctx.act({ type: 'reject', jobId: id })}>Not interested</button>
          <button className="danger" onClick={() => { if (confirm(`Never apply to ${job.company}?`)) void ctx.act({ type: 'exclude-company', name: job.company }); }}>Exclude company</button>
        </div>
      </header>

      {s && (
        <section>
          <h3>Score {Math.round(s.total)} <span className="muted">({s.band}, {s.roleFamily})</span></h3>
          {s.exclusionReasons.length > 0 && <div className="banner error">Excluded: {s.exclusionReasons.join('; ')}</div>}
          <table className="breakdown"><tbody>
            {s.categories.map((c) => (
              <tr key={c.key}>
                <td>{c.label}</td>
                <td className="num">{c.points}/{c.weight}</td>
                <td><span className="bar"><span style={{ width: `${c.fraction * 100}%` }} /></span></td>
                <td className="muted small">{c.notes.join('. ')}</td>
              </tr>
            ))}
          </tbody></table>
          {s.matchingSkills.length > 0 && <p><strong>Matching skills:</strong> {s.matchingSkills.join(', ')}</p>}
          {s.missingQualifications.length > 0 && <p><strong>Gaps:</strong> {s.missingQualifications.join('; ')}</p>}
          {s.uncertainties.length > 0 && <p className="warn-text"><strong>Unclear:</strong> {s.uncertainties.join('; ')}</p>}
        </section>
      )}

      <section>
        <h3>Details</h3>
        <p className="small muted">
          Remote: {job.remote}{job.remoteNotes && ` (${job.remoteNotes})`} · {job.employmentType ?? 'employment type not stated'} · level {job.seniority}
          <br />Posted {job.postedAt ? `${fmtDate(job.postedAt)} (${job.postedAtSource})` : 'date not published'} · found {fmtDate(job.discoveredAt)} via {job.provider}
          {job.compRaw && <><br />Pay as listed: {job.compRaw}</>}
        </p>
        <div className="description">{job.description}</div>
      </section>
    </article>
  );
}
