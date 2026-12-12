import type { VaultConfig } from './vault';

const API = 'https://api.github.com';

export class GitHubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/** Thin client over the GitHub REST API. Every call is authorized by your token. */
export class GitHub {
  constructor(private token: string, public cfg: VaultConfig) {}

  private async req(path: string, init: RequestInit & { accept?: string } = {}) {
    const res = await fetch(`${API}${path}`, {
      ...init,
      cache: 'no-store',
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: init.accept ?? 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
      },
    });
    if (!res.ok) {
      let msg = `${res.status} ${res.statusText}`;
      try { msg = ((await res.json()) as { message?: string }).message ?? msg; } catch { /* not json */ }
      throw new GitHubError(res.status, msg);
    }
    return res;
  }

  static async verify(token: string, dataRepo: string) {
    const gh = new GitHub(token, { login: '', dataRepo, dataBranch: 'main', codeRepo: '' });
    const user = (await (await gh.req('/user')).json()) as { login: string };
    const repo = (await (await gh.req(`/repos/${dataRepo}`)).json()) as { private: boolean; default_branch: string };
    return { login: user.login, dataRepoPrivate: repo.private, defaultBranch: repo.default_branch };
  }

  private contents(path: string) {
    return `/repos/${this.cfg.dataRepo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** Read a JSON file from the private data repo. Missing files give the fallback. */
  async readJson<T>(path: string, fallback: T): Promise<T> {
    try {
      const res = await this.req(`${this.contents(path)}?ref=${encodeURIComponent(this.cfg.dataBranch)}`, { accept: 'application/vnd.github.raw+json' });
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof GitHubError && err.status === 404) return fallback;
      throw err;
    }
  }

  async readText(path: string): Promise<string | null> {
    try {
      const res = await this.req(`${this.contents(path)}?ref=${encodeURIComponent(this.cfg.dataBranch)}`, { accept: 'application/vnd.github.raw+json' });
      return await res.text();
    } catch (err) {
      if (err instanceof GitHubError && err.status === 404) return null;
      throw err;
    }
  }

  async readBlobUrl(path: string): Promise<string> {
    const res = await this.req(`${this.contents(path)}?ref=${encodeURIComponent(this.cfg.dataBranch)}`, { accept: 'application/vnd.github.raw+json' });
    return URL.createObjectURL(await res.blob());
  }

  async list(path: string): Promise<{ name: string; path: string; sha: string; type: string }[]> {
    try {
      const res = await this.req(`${this.contents(path)}?ref=${encodeURIComponent(this.cfg.dataBranch)}`);
      const body = await res.json();
      return Array.isArray(body) ? body : [];
    } catch (err) {
      if (err instanceof GitHubError && err.status === 404) return [];
      throw err;
    }
  }

  async putText(path: string, text: string, message: string, sha?: string) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    await this.req(this.contents(path), {
      method: 'PUT',
      body: JSON.stringify({ message, content: btoa(bin), branch: this.cfg.dataBranch, ...(sha ? { sha } : {}) }),
    });
  }

  async remove(path: string, message: string) {
    const meta = (await (await this.req(`${this.contents(path)}?ref=${encodeURIComponent(this.cfg.dataBranch)}`)).json()) as { sha: string };
    await this.req(this.contents(path), { method: 'DELETE', body: JSON.stringify({ message, sha: meta.sha, branch: this.cfg.dataBranch }) });
  }

  /** Drop a decision into the inbox. The next run applies it. */
  async decide(decision: Record<string, unknown> & { type: string }) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const rand = Math.random().toString(36).slice(2, 8);
    await this.putText(`inbox/${stamp}-${rand}-${decision.type}.json`, JSON.stringify(decision, null, 2), `dashboard: ${decision.type}`);
  }

  async dispatch(workflow: 'daily.yml' | 'submit.yml') {
    const repo = (await (await this.req(`/repos/${this.cfg.codeRepo}`)).json()) as { default_branch: string };
    await this.req(`/repos/${this.cfg.codeRepo}/actions/workflows/${workflow}/dispatches`, {
      method: 'POST',
      body: JSON.stringify({ ref: repo.default_branch }),
    });
  }

  async runs(): Promise<WorkflowRun[]> {
    try {
      const res = await this.req(`/repos/${this.cfg.codeRepo}/actions/runs?per_page=8`);
      return ((await res.json()) as { workflow_runs: WorkflowRun[] }).workflow_runs;
    } catch {
      return [];
    }
  }
}

export interface WorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  created_at: string;
  html_url: string;
  event: string;
}
