import { useState } from 'react';
import type { Ctx } from '../App';
import { Bars, fmtDateTime } from '../ui';

export function Overview({ ctx }: { ctx: Ctx }) {
  const { summary, runs, inboxResults } = ctx.data;
  const [busy, setBusy] = useState(false);
  const o = summary?.overview;

  async function dispatch(wf: 'daily.yml' | 'submit.yml', msg: string) {
    setBusy(true);
    try {
      await ctx.gh.dispatch(wf);
      ctx.toast(msg);
      setTimeout(() => void ctx.reload(), 4000);
    } catch (err) {
      ctx.toast(`Could not start the run: ${(err as Error).message}`, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function toggleStop() {
    setBusy(true);
    try {
      if (ctx.data.stopped) {
        await ctx.gh.remove('STOP', 'dashboard: resume submissions');
        ctx.toast('Emergency stop removed. The next run can send approved applications again.');
      } else {
        await ctx.gh.putText('STOP', `Stopped from the dashboard at ${new Date().toISOString()}\n`, 'dashboard: emergency stop');
        ctx.toast('Emergency stop is on. Runs check it before every submission, including one already in progress.');
      }
      await ctx.reload();
    } catch (err) {
      ctx.toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  }

  const stat = (label: string, n: number | string | undefined, hint?: string) => (
    <div className="stat"><span className="n">{n ?? '–'}</span><span className="l">{label}</span>{hint && <span className="h">{hint}</span>}</div>
  );

  return (
    <div className="stack">
      <div className="toolbar">
        <button className="primary" disabled={busy} onClick={() => void dispatch('daily.yml', 'Search started. Results show up here in about 5 to 10 minutes.')}>Run search now</button>
        <button disabled={busy} onClick={() => void dispatch('submit.yml', 'Started. Approved applications are processed in a few minutes.')}>Process approvals now</button>
        <button className={ctx.data.stopped ? 'primary' : 'danger'} disabled={busy} onClick={() => void toggleStop()}>
          {ctx.data.stopped ? 'Remove emergency stop' : 'Emergency stop'}
        </button>
        {summary && <span className="muted">Data from {fmtDateTime(summary.generatedAt)}</span>}
      </div>

      <div className="stats">
        {stat('Jobs found', o?.jobsDiscovered)}
        {stat('Good matches', o?.qualifiedMatches)}
        {stat('Waiting on you', o?.awaitingReview)}
        {stat('Applications sent', o?.applicationsSubmitted)}
        {stat('Responses', o?.recruiterResponses, o ? `${o.responseRate}% response rate` : undefined)}
        {stat('Interviews', o?.interviews)}
        {stat('Rejections', o?.rejections)}
        {stat('Offers', o?.offers)}
      </div>

      <div className="grid3">
        <div className="card"><h3>Sent by industry</h3><Bars rows={o?.byIndustry ?? []} /></div>
        <div className="card"><h3>Sent by role</h3><Bars rows={o?.byRole ?? []} /></div>
        <div className="card"><h3>Sent by job board</h3><Bars rows={o?.byProvider ?? []} /></div>
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Recent runs</h3>
          {runs.length === 0 ? <p className="muted">No runs yet.</p> : (
            <table><tbody>{runs.map((r) => (
              <tr key={r.id}>
                <td><a href={r.html_url} target="_blank" rel="noopener noreferrer">{r.name}</a></td>
                <td>{r.status === 'completed' ? r.conclusion : r.status}</td>
                <td className="muted">{fmtDateTime(r.created_at)}</td>
              </tr>))}</tbody></table>
          )}
          {summary?.lastRun && summary.lastRun.errors.length > 0 && (
            <details><summary>{summary.lastRun.errors.length} message(s) from the last run</summary>
              <ul>{summary.lastRun.errors.slice(0, 30).map((e, i) => <li key={i}>{e}</li>)}</ul></details>
          )}
        </div>
        <div className="card">
          <h3>Your recent changes</h3>
          {ctx.data.pending.length > 0 && <p className="muted">{ctx.data.pending.length} change(s) apply on the next run.</p>}
          {inboxResults.length === 0 ? <p className="muted">Nothing yet.</p> : (
            <ul className="plain">{inboxResults.slice(0, 12).map((r, i) => <li key={i} className={r.ok ? '' : 'error'}>{r.message}</li>)}</ul>
          )}
        </div>
      </div>
    </div>
  );
}
