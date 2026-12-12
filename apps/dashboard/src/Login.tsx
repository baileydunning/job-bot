import { useState, type FormEvent } from 'react';
import { GitHub } from './github';
import { forgetDevice, saveVault, storedConfig, unlockVault, type VaultConfig } from './vault';

const ENV = {
  dataRepo: import.meta.env.VITE_DATA_REPO ?? '',
  dataBranch: import.meta.env.VITE_DATA_BRANCH || 'main',
  codeRepo: import.meta.env.VITE_CODE_REPO ?? '',
};

export function Login({ onReady }: { onReady: (token: string, cfg: VaultConfig) => void }) {
  const existing = storedConfig();
  return existing ? <Unlock cfg={existing} onReady={onReady} /> : <FirstTime onReady={onReady} />;
}

function Unlock({ cfg, onReady }: { cfg: VaultConfig; onReady: (t: string, c: VaultConfig) => void }) {
  const [pass, setPass] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const token = await unlockVault(pass);
      await GitHub.verify(token, cfg.dataRepo);
      onReady(token, cfg);
    } catch (e2) {
      setErr((e2 as Error).message === 'Bad credentials' ? 'Your GitHub token has expired or was revoked. Forget this device and sign in again.' : (e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <h1>Job bot</h1>
        <p className="muted">Signed in as {cfg.login} on this device.</p>
        <label>Passphrase<input type="password" autoFocus autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
        {err && <p className="error">{err}</p>}
        <button className="primary" disabled={busy || !pass}>{busy ? 'Unlocking…' : 'Unlock'}</button>
        <button type="button" className="link" onClick={() => { if (confirm('Remove the saved login from this browser?')) { forgetDevice(); location.reload(); } }}>Forget this device</button>
      </form>
    </div>
  );
}

function FirstTime({ onReady }: { onReady: (t: string, c: VaultConfig) => void }) {
  const [token, setToken] = useState('');
  const [dataRepo, setDataRepo] = useState(ENV.dataRepo);
  const [codeRepo, setCodeRepo] = useState(ENV.codeRepo);
  const [pass, setPass] = useState('');
  const [pass2, setPass2] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErr('');
    if (pass.length < 10) return setErr('Use a passphrase of at least 10 characters.');
    if (pass !== pass2) return setErr('The passphrases do not match.');
    setBusy(true);
    try {
      const v = await GitHub.verify(token.trim(), dataRepo.trim());
      if (!v.dataRepoPrivate) throw new Error(`${dataRepo} is public. Make it private before storing your data there.`);
      const cfg: VaultConfig = { login: v.login, dataRepo: dataRepo.trim(), dataBranch: ENV.dataBranch || v.defaultBranch, codeRepo: codeRepo.trim() };
      await saveVault(token.trim(), pass, cfg);
      onReady(token.trim(), cfg);
    } catch (e2) {
      setErr((e2 as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login">
      <form onSubmit={submit} className="card wide">
        <h1>Set up this device</h1>
        <p className="muted">
          Paste a fine-grained GitHub token that can access only your code and data repos (Contents: read and write,
          Actions: read and write). It is encrypted with your passphrase and stays in this browser.
        </p>
        <label>GitHub token<input type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" /></label>
        <div className="row">
          <label>Data repo (private)<input value={dataRepo} onChange={(e) => setDataRepo(e.target.value)} placeholder="you/job-bot-data" /></label>
          <label>Code repo<input value={codeRepo} onChange={(e) => setCodeRepo(e.target.value)} placeholder="you/job-bot" /></label>
        </div>
        <div className="row">
          <label>Passphrase<input type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
          <label>Repeat passphrase<input type="password" autoComplete="new-password" value={pass2} onChange={(e) => setPass2(e.target.value)} /></label>
        </div>
        {err && <p className="error">{err}</p>}
        <button className="primary" disabled={busy || !token || !dataRepo || !codeRepo}>{busy ? 'Checking…' : 'Save and sign in'}</button>
      </form>
    </div>
  );
}
