import { useState } from 'react';
import type { Ctx } from '../App';

export function Answers({ ctx }: { ctx: Ctx }) {
  const [label, setLabel] = useState('');
  const [answer, setAnswer] = useState('');
  const open = ctx.data.applications
    .filter((a) => a.state === 'Needs Review')
    .flatMap((a) => a.fields.filter((f) => f.required && !f.value && f.type !== 'file').map((f) => f.label));
  const counts = [...open.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]);

  return (
    <div className="stack narrow">
      <p className="muted">
        Saved answers fill matching questions on future applications. Questions about work authorization, sponsorship,
        demographics, disability, veteran status, criminal history, clearances, background checks, legal statements, salary
        and other personal details are only ever answered from this list.
      </p>
      {counts.length > 0 && (
        <div className="card">
          <h3>Questions waiting on you</h3>
          <ul className="plain">{counts.map(([l, n]) => (
            <li key={l}><button className="link" onClick={() => { setLabel(l); setAnswer(''); }}>{l}</button> <span className="muted">({n})</span></li>
          ))}</ul>
        </div>
      )}
      <form className="card" onSubmit={(e) => { e.preventDefault(); void ctx.act({ type: 'answer', label, answer, approved: true }).then(() => { setLabel(''); setAnswer(''); }); }}>
        <h3>Add or change an answer</h3>
        <label>Question (as the form words it)<input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        <label>Answer (for a dropdown, the exact option text)<textarea rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} /></label>
        <button className="primary" disabled={!label || !answer}>Save approved answer</button>
      </form>
      <table>
        <thead><tr><th>Question</th><th>Answer</th><th /></tr></thead>
        <tbody>
          {ctx.data.answers.map((a) => (
            <tr key={a.key}>
              <td>{a.label}{a.sensitive ? <span className="tag sensitive">sensitive</span> : null}</td>
              <td>{a.answer}</td>
              <td className="actions">
                <button onClick={() => { setLabel(a.label); setAnswer(a.answer ?? ''); }}>Edit</button>
                <button className="danger" onClick={() => { if (confirm('Delete this answer?')) void ctx.act({ type: 'delete-answer', key: a.key }); }}>Delete</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
