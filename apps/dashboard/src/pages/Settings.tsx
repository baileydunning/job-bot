import { useState } from 'react';
import type { Ctx } from '../App';
import type { Settings } from '../types';

const AUTONOMOUS_CONFIRM = 'I understand that approved jobs will be submitted without asking me';

const WEIGHT_LABELS: Record<string, string> = {
  technical: 'Technical skills', handsOn: 'Hands-on product work', seniority: 'Experience and level', remote: 'Remote eligibility',
  compensation: 'Compensation', industry: 'Industry', freshness: 'Freshness',
};
const SOURCE_LABELS: Record<string, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', careerPages: 'Careers pages', remotive: 'Remotive feed' };

const lines = (a: string[]) => a.join('\n');
const unlines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

export function SettingsPage({ ctx }: { ctx: Ctx }) {
  const current = ctx.data.summary?.settings;
  if (!current) return <div className="empty">Settings appear after the first run.</div>;
  return (
    <div className="stack narrow">
      <p className="muted">Changes are saved to your data repo and take effect on the next run.</p>
      <Sending ctx={ctx} s={current} />
      <SearchSettings key={ctx.data.summary?.generatedAt} ctx={ctx} s={current} />
      <Companies ctx={ctx} />
      <History ctx={ctx} />
      <Device ctx={ctx} />
    </div>
  );
}

function Sending({ ctx, s }: { ctx: Ctx; s: Settings }) {
  const [limit, setLimit] = useState(s.dailySubmissionLimit);
  return (
    <div className="card">
      <h3>Sending</h3>
      <label className="check">
        <input type="checkbox" checked={s.submissionsEnabled} onChange={(e) => {
          if (e.target.checked && !confirm('Allow approved applications to be submitted for real?')) return;
          void ctx.act({ type: 'settings', patch: { submissionsEnabled: e.target.checked } }, { runNow: false });
        }} />
        Submissions enabled (off means every run is a dry run)
      </label>
      <label>Mode
        <select value={s.mode} onChange={(e) => {
          const mode = e.target.value;
          if (mode === 'autonomous') {
            const typed = prompt(`Autonomous mode submits excellent matches with no unknowns without asking you.\nType this to confirm:\n\n${AUTONOMOUS_CONFIRM}`);
            if (typed === AUTONOMOUS_CONFIRM) void ctx.act({ type: 'enable-autonomous', confirm: AUTONOMOUS_CONFIRM });
            else if (typed !== null) ctx.toast('Confirmation text did not match; nothing changed.', 'error');
          } else if (s.mode === 'autonomous') void ctx.act({ type: 'disable-autonomous' }).then(() => ctx.act({ type: 'settings', patch: { mode } }));
          else void ctx.act({ type: 'settings', patch: { mode } });
        }}>
          <option value="dry-run">Dry run: prepare and fill, never send</option>
          <option value="assisted">Assisted: send only what you approve</option>
          <option value="autonomous">Autonomous: also send top matches on its own</option>
        </select>
      </label>
      <label>Most submissions per day
        <span className="row">
          <input type="number" min={0} max={50} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
          <button disabled={limit === s.dailySubmissionLimit} onClick={() => void ctx.act({ type: 'settings', patch: { dailySubmissionLimit: limit } })}>Save</button>
        </span>
      </label>
    </div>
  );
}

function SearchSettings({ ctx, s }: { ctx: Ctx; s: Settings }) {
  const [form, setForm] = useState({
    minimumBase: s.salary.minimumBase, preferredMin: s.salary.preferredMin, preferredMax: s.salary.preferredMax,
    autoApplyThreshold: s.autoApplyThreshold, reviewThreshold: s.reviewThreshold, possibleThreshold: s.possibleThreshold,
    freshnessHours: s.freshnessHours, maxPostingAgeDays: s.maxPostingAgeDays,
    targetTitles: lines(s.targetTitles), excludedTitlePatterns: lines(s.excludedTitlePatterns),
    excludedCompanies: lines(s.excludedCompanies), excludedKeywords: lines(s.excludedKeywords),
    industryPriority: lines(s.industryPriority), weights: { ...s.weights }, providers: { ...s.providers },
  });
  const num = (k: keyof typeof form) => (
    <input type="number" value={form[k] as number} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value) })} />
  );
  const save = () => ctx.act({
    type: 'settings',
    patch: {
      salary: { minimumBase: form.minimumBase, preferredMin: form.preferredMin, preferredMax: form.preferredMax },
      autoApplyThreshold: form.autoApplyThreshold, reviewThreshold: form.reviewThreshold, possibleThreshold: form.possibleThreshold,
      freshnessHours: form.freshnessHours, maxPostingAgeDays: form.maxPostingAgeDays,
      targetTitles: unlines(form.targetTitles), excludedTitlePatterns: unlines(form.excludedTitlePatterns),
      excludedCompanies: unlines(form.excludedCompanies), excludedKeywords: unlines(form.excludedKeywords),
      industryPriority: unlines(form.industryPriority), weights: form.weights, providers: form.providers,
    },
  }, { runNow: true, note: 'Saved. Jobs are re-scored with the new settings in a few minutes.' });

  return (
    <div className="card">
      <h3>Search and scoring</h3>
      <div className="row">
        <label>Minimum base salary{num('minimumBase')}</label>
        <label>Preferred from{num('preferredMin')}</label>
        <label>Preferred to{num('preferredMax')}</label>
      </div>
      <div className="row">
        <label>Auto-apply score{num('autoApplyThreshold')}</label>
        <label>Review score{num('reviewThreshold')}</label>
        <label>Keep score{num('possibleThreshold')}</label>
      </div>
      <div className="row">
        <label>“Fresh” means posted within (hours){num('freshnessHours')}</label>
        <label>Ignore postings older than (days){num('maxPostingAgeDays')}</label>
      </div>
      <h4>Scoring weights</h4>
      <div className="row wrap">
        {Object.entries(form.weights).map(([k, v]) => (
          <label key={k}>{WEIGHT_LABELS[k] ?? k}<input type="number" min={0} value={v} onChange={(e) => setForm({ ...form, weights: { ...form.weights, [k]: Number(e.target.value) } })} /></label>
        ))}
      </div>
      <h4>Sources</h4>
      <div className="row wrap">
        {Object.entries(form.providers).map(([k, v]) => (
          <label key={k} className="check"><input type="checkbox" checked={v} onChange={(e) => setForm({ ...form, providers: { ...form.providers, [k]: e.target.checked } })} />{SOURCE_LABELS[k] ?? k}</label>
        ))}
      </div>
      <div className="row">
        <label>Target titles (one per line)<textarea rows={8} value={form.targetTitles} onChange={(e) => setForm({ ...form, targetTitles: e.target.value })} /></label>
        <label>Excluded title patterns (regular expressions)<textarea rows={8} value={form.excludedTitlePatterns} onChange={(e) => setForm({ ...form, excludedTitlePatterns: e.target.value })} /></label>
      </div>
      <div className="row">
        <label>Excluded companies<textarea rows={4} value={form.excludedCompanies} onChange={(e) => setForm({ ...form, excludedCompanies: e.target.value })} /></label>
        <label>Excluded keywords<textarea rows={4} value={form.excludedKeywords} onChange={(e) => setForm({ ...form, excludedKeywords: e.target.value })} /></label>
        <label>Industries, most preferred first<textarea rows={4} value={form.industryPriority} onChange={(e) => setForm({ ...form, industryPriority: e.target.value })} /></label>
      </div>
      <button className="primary" onClick={() => void save()}>Save and re-score</button>
    </div>
  );
}

function Companies({ ctx }: { ctx: Ctx }) {
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('greenhouse');
  const [token, setToken] = useState('');
  const [industry, setIndustry] = useState('');
  const careers = provider === 'career-page';
  return (
    <div className="card">
      <h3>Companies to watch</h3>
      <p className="muted small">The board token is the name in the job board link, for example “acme” in job-boards.greenhouse.io/acme or jobs.lever.co/acme.</p>
      <form className="row wrap" onSubmit={(e) => {
        e.preventDefault();
        void ctx.act({ type: 'company', name, provider, ...(careers ? { careersUrl: token } : { boardToken: token }), ...(industry ? { industry } : {}) })
          .then(() => { setName(''); setToken(''); });
      }}>
        <input placeholder="Company" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={provider} onChange={(e) => setProvider(e.target.value)}>
          <option value="greenhouse">Greenhouse</option><option value="lever">Lever</option><option value="ashby">Ashby</option><option value="career-page">Careers page</option>
        </select>
        <input placeholder={careers ? 'https://company.com/careers' : 'board token'} value={token} onChange={(e) => setToken(e.target.value)} />
        <select value={industry} onChange={(e) => setIndustry(e.target.value)}>
          <option value="">Industry (optional)</option>
          {(ctx.data.summary?.settings.industryPriority ?? []).map((i) => <option key={i}>{i}</option>)}
        </select>
        <button disabled={!name || !token}>Add</button>
      </form>
      <table className="small">
        <tbody>
          {ctx.data.companies.map((c) => (
            <tr key={c.id} className={c.active ? '' : 'muted'}>
              <td>{c.name}{c.excluded ? <span className="tag sensitive">excluded</span> : null}</td>
              <td>{c.provider}</td>
              <td>{c.board_token ?? c.careers_url}</td>
              <td className={/not found|failed/i.test(c.notes ?? '') ? 'error' : 'muted'}>{c.notes}</td>
              <td>
                <button onClick={() => void ctx.act({ type: 'company', name: c.name, provider: c.provider, ...(c.board_token ? { boardToken: c.board_token } : { careersUrl: c.careers_url }), active: !c.active })}>
                  {c.active ? 'Pause' : 'Resume'}
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function History({ ctx }: { ctx: Ctx }) {
  const exportCsv = () => {
    const cols = ['company', 'title', 'url', 'state', 'submittedAt', 'score'] as const;
    const esc = (v: unknown) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = [cols.join(','), ...ctx.data.applications.map((a) => cols.map((c) => esc(a[c])).join(','))].join('\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `applications-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="card">
      <h3>Application history</h3>
      <p className="muted small">Import a CSV with columns company, title, url, status, applied_at, notes. Imported jobs are never applied to again.</p>
      <div className="row">
        <button onClick={exportCsv}>Export CSV</button>
        <label className="button">Import CSV
          <input type="file" accept=".csv,text/csv" hidden onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void f.text().then((csv) => ctx.act({ type: 'import-csv', csv }, { runNow: true }));
          }} />
        </label>
      </div>
    </div>
  );
}

function Device({ ctx }: { ctx: Ctx }) {
  return (
    <div className="card">
      <h3>This device</h3>
      <p className="muted small">Signed in as {ctx.gh.cfg.login}. Data repo {ctx.gh.cfg.dataRepo} ({ctx.gh.cfg.dataBranch}), code repo {ctx.gh.cfg.codeRepo}.</p>
    </div>
  );
}
