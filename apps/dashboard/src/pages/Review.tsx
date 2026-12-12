import { useEffect, useMemo, useState } from 'react';
import type { Ctx } from '../App';
import type { Application, Field } from '../types';
import { fmtDate, Evidence } from '../ui';

const GROUPS: { title: string; states: string[] }[] = [
  { title: 'Needs your review', states: ['Needs Review'] },
  { title: 'Check: did it go through?', states: ['Submission Uncertain'] },
  { title: 'Approved, waiting to send', states: ['Approved', 'Submitting'] },
  { title: 'Failed', states: ['Failed'] },
  { title: 'Sent', states: ['Submitted', 'Interview', 'Offer', 'Rejected', 'Withdrawn'] },
];

const SENSITIVE = new Set(['citizenship', 'work_authorization', 'sponsorship', 'disability', 'demographic', 'veteran', 'criminal', 'clearance', 'background_check', 'legal', 'salary', 'personal']);

export function Review({ ctx }: { ctx: Ctx }) {
  const apps = ctx.data.applications;
  const [selected, setSelected] = useState<number | null>(() => {
    const focus = Number(sessionStorage.getItem('jobbot.focus'));
    sessionStorage.removeItem('jobbot.focus');
    return focus || null;
  });
  useEffect(() => {
    if (selected == null || !apps.some((a) => a.id === selected)) setSelected(apps.find((a) => a.state === 'Needs Review')?.id ?? apps[0]?.id ?? null);
  }, [apps, selected]);
  const app = apps.find((a) => a.id === selected) ?? null;

  if (!apps.length) return <div className="empty">No applications yet. The daily run prepares applications for your best matches, or press “Prepare application” on a job.</div>;

  return (
    <div className="split">
      <aside className="list">
        {GROUPS.map((g) => {
          const items = apps.filter((a) => g.states.includes(a.state));
          if (!items.length) return null;
          return (
            <section key={g.title}>
              <h3>{g.title} <span className="muted">{items.length}</span></h3>
              {items.map((a) => (
                <button key={a.id} className={`item ${a.id === selected ? 'selected' : ''}`} onClick={() => setSelected(a.id)}>
                  <strong>{a.company}</strong>
                  <span>{a.title}</span>
                  <span className="meta">{a.score != null && <>{Math.round(a.score)} · </>}{a.state}{a.missing.length > 0 && ` · ${a.missing.length} to answer`}</span>
                </button>
              ))}
            </section>
          );
        })}
      </aside>
      {app && <Editor key={`${app.id}-${app.updatedAt}`} ctx={ctx} app={app} />}
    </div>
  );
}

function Editor({ ctx, app }: { ctx: Ctx; app: Application }) {
  const [letter, setLetter] = useState(app.coverLetter ?? '');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(app.fields.map((f) => [f.key, f.value ?? ''])));
  const [save, setSave] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const editable = ['Needs Review', 'Approved', 'Failed'].includes(app.state);
  const settings = ctx.data.summary?.settings;
  const sending = !!settings?.submissionsEnabled && settings.mode !== 'dry-run' && !ctx.data.stopped;

  const changed = useMemo(() => {
    const out: Record<string, string | null> = {};
    for (const f of app.fields) {
      if (f.type === 'file') continue;
      const v = values[f.key] ?? '';
      if (v !== (f.value ?? '')) out[f.key] = v === '' ? null : v;
    }
    return out;
  }, [values, app.fields]);
  const letterChanged = letter !== (app.coverLetter ?? '');
  const missing = app.fields.filter((f) => f.required && f.type !== 'file' && !(values[f.key] ?? '').trim()).map((f) => f.label);
  const letterWarnings = [
    ...(letter.includes('—') ? ['Has an em dash'] : []),
    ...(letter.split(/\s+/).length > 350 ? ['Over 350 words'] : []),
  ];

  async function run(decision: Record<string, unknown> & { type: string }, opts?: { runNow?: boolean; note?: string }) {
    setBusy(true);
    try { await ctx.act(decision, opts); } catch { /* toast shown */ } finally { setBusy(false); }
  }
  const edits = () => ({
    applicationId: app.id,
    ...(letterChanged ? { coverLetter: letter } : {}),
    ...(Object.keys(changed).length ? { fields: changed } : {}),
    saveAnswers: Object.entries(save).filter(([, v]) => v).map(([k]) => k),
  });
  const copyAll = async () => {
    const text = app.fields.filter((f) => values[f.key]).map((f) => `${f.label}\n${values[f.key]}`).join('\n\n') + (letter ? `\n\nCover letter\n${letter}` : '');
    await navigator.clipboard.writeText(text);
    ctx.toast('Answers copied');
  };

  return (
    <article className="editor">
      <header className="editor-head">
        <div>
          <h2>{app.title}</h2>
          <p className="muted">{app.company} · {app.provider} · {app.state}{app.score != null && ` · score ${Math.round(app.score)}`}</p>
        </div>
        <div className="actions">
          <a className="button" href={app.url} target="_blank" rel="noopener noreferrer">Open application</a>
          <button onClick={() => void copyAll()}>Copy answers</button>
        </div>
      </header>

      {app.lastError && <div className="banner warn">{app.lastError}</div>}
      {app.notes && <div className="banner">{app.notes}</div>}
      {app.confirmation && <div className="banner ok">Confirmation: {app.confirmation}</div>}
      {app.evidence && <Evidence ctx={ctx} path={app.evidence} />}

      <section>
        <h3>Cover letter</h3>
        <textarea className="letter" value={letter} onChange={(e) => setLetter(e.target.value)} disabled={!editable} rows={14} />
        {letterWarnings.length > 0 && <p className="warn-text">{letterWarnings.join(' · ')}</p>}
      </section>

      <section>
        <h3>What will be sent</h3>
        <div className="fields">
          {app.fields.map((f) => (
            <FieldRow key={f.key} f={f} value={values[f.key] ?? ''} disabled={!editable}
              onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))}
              saved={!!save[f.key]} onSave={(b) => setSave((s) => ({ ...s, [f.key]: b }))} />
          ))}
        </div>
      </section>

      <footer className="editor-actions">
        {editable && (
          <>
            {missing.length > 0 && <p className="warn-text">Still needed: {missing.join(', ')}</p>}
            {!sending && <p className="muted small">Submissions are off, so approving runs a dry run: the form is filled and checked, nothing is sent.</p>}
            <button className="primary" disabled={busy || missing.length > 0}
              onClick={() => void run({ type: 'approve', ...edits() }, { runNow: true, note: sending ? 'Approved. Sending now; check back in a few minutes.' : 'Approved. A dry run has started.' })}>
              {sending ? 'Approve and send' : 'Approve (dry run)'}
            </button>
            <button disabled={busy || (!letterChanged && !Object.keys(changed).length && !Object.values(save).some(Boolean))} onClick={() => void run({ type: 'save', ...edits() })}>Save edits</button>
            <button disabled={busy} onClick={() => void run({ type: 'mark-submitted', applicationId: app.id }, { note: 'Marked as sent by you.' })}>I applied myself</button>
            <button className="danger" disabled={busy} onClick={() => { const reason = prompt('Why skip this one? (optional)') ?? undefined; void run({ type: 'reject', applicationId: app.id, reason }); }}>Skip</button>
            {app.state === 'Failed' && <button disabled={busy} onClick={() => void run({ type: 'retry', applicationId: app.id })}>Retry</button>}
          </>
        )}
        {app.state === 'Submission Uncertain' && (
          <>
            <p>The bot pressed Submit but did not see a confirmation. Check your email or the employer site.</p>
            <button className="primary" disabled={busy} onClick={() => void run({ type: 'resolve-uncertain', applicationId: app.id, outcome: 'submitted' })}>It went through</button>
            <button disabled={busy} onClick={() => { if (confirm('Send this application again?')) void run({ type: 'resolve-uncertain', applicationId: app.id, outcome: 'not-submitted' }, { runNow: true }); }}>It did not go through, send again</button>
          </>
        )}
        {['Submitted', 'Interview', 'Offer'].includes(app.state) && (
          <>
            <span className="muted">Sent {fmtDate(app.submittedAt)}. Update:</span>
            {['Interview', 'Rejected', 'Offer', 'Withdrawn'].filter((s) => s !== app.state || s === 'Interview').map((s) => (
              <button key={s} disabled={busy} onClick={() => void run({ type: 'status', applicationId: app.id, state: s })}>{s}</button>
            ))}
          </>
        )}
      </footer>
    </article>
  );
}

function FieldRow({ f, value, disabled, onChange, saved, onSave }: {
  f: Field; value: string; disabled: boolean; onChange: (v: string) => void; saved: boolean; onSave: (b: boolean) => void;
}) {
  const sensitive = SENSITIVE.has(f.category);
  const empty = !value.trim();
  let input;
  if (f.type === 'file') input = <span className="file">{f.category === 'cover_letter' ? 'Cover letter above (uploaded as a file)' : value || 'No file'}</span>;
  else if (f.type === 'select' || f.type === 'multiselect') {
    input = (
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
        <option value="">{f.required ? 'Choose…' : 'Leave blank'}</option>
        {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  } else if (f.type === 'textarea') input = <textarea rows={4} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;
  else input = <input value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} />;

  return (
    <div className={`field ${f.required && empty && f.type !== 'file' ? 'needs' : ''}`}>
      <div className="field-label">
        <span>{f.label}{f.required && <span className="req"> *</span>}</span>
        <span className="tags">
          {sensitive && <span className="tag sensitive">never guessed</span>}
          {f.source && <span className="tag">{f.source}</span>}
        </span>
      </div>
      {input}
      {f.note && value === (f.value ?? '') && <span className="muted small">{f.note}</span>}
      {f.type !== 'file' && f.source !== 'profile' && f.source !== 'approved' && !disabled && !empty && (
        <label className="check small"><input type="checkbox" checked={saved} onChange={(e) => onSave(e.target.checked)} /> Reuse this answer for future applications</label>
      )}
    </div>
  );
}
