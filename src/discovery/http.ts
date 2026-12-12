import type { ProviderContext } from './types.js';

export class HttpError extends Error {
  constructor(public status: number, public url: string) {
    super(`HTTP ${status} for ${url}`);
  }
}

const MAX_BYTES = 8 * 1024 * 1024;

export function userAgent(): string {
  const contact = process.env.JOBBOT_CONTACT_EMAIL ? `; ${process.env.JOBBOT_CONTACT_EMAIL}` : '';
  return `job-bot/0.1 (personal job search${contact})`;
}

/**
 * Polite HTTP client: one request at a time per host with a minimum gap,
 * honors Retry-After, backs off on 429/5xx, and caps response size.
 */
export function createHttp(opts: { settings?: ProviderContext['settings']; delayMs?: number; retries?: number; fetchImpl?: typeof fetch; log?: (m: string) => void } = {}) {
  const delayMs = opts.delayMs ?? 1000;
  const retries = opts.retries ?? 3;
  const f = opts.fetchImpl ?? fetch;
  const log = opts.log ?? (() => {});
  const lastHit = new Map<string, number>();
  const queues = new Map<string, Promise<unknown>>();

  async function waitTurn(host: string) {
    const last = lastHit.get(host) ?? 0;
    const wait = last + delayMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit.set(host, Date.now());
  }

  async function request(url: string, accept: string): Promise<string> {
    const host = new URL(url).host;
    const prev = queues.get(host) ?? Promise.resolve();
    const run = prev.catch(() => {}).then(async () => {
      for (let attempt = 0; ; attempt++) {
        await waitTurn(host);
        const res = await f(url, {
          headers: { 'user-agent': userAgent(), accept },
          signal: AbortSignal.timeout(30_000),
          redirect: 'follow',
        });
        if (res.ok) {
          const len = Number(res.headers.get('content-length') ?? 0);
          if (len > MAX_BYTES) throw new Error(`Response too large from ${url}`);
          const text = await res.text();
          if (text.length > MAX_BYTES) throw new Error(`Response too large from ${url}`);
          return text;
        }
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          const ra = Number(res.headers.get('retry-after'));
          const backoff = Number.isFinite(ra) && ra > 0 ? ra * 1000 : delayMs * 2 ** (attempt + 1);
          log(`HTTP ${res.status} from ${host}, retrying in ${Math.round(backoff / 1000)}s`);
          await sleep(Math.min(backoff, 120_000));
          continue;
        }
        throw new HttpError(res.status, url);
      }
    });
    queues.set(host, run);
    return run;
  }

  const ctx: ProviderContext = {
    settings: opts.settings ?? { homeState: 'Colorado', homeStateAbbr: 'CO' },
    fetchJson: async <T>(url: string) => JSON.parse(await request(url, 'application/json')) as T,
    fetchText: (url: string) => request(url, 'text/html,application/xhtml+xml'),
    log,
  };
  return ctx;
}

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** Small robots.txt check for career pages (ATS JSON APIs are published for this use). */
export async function robotsAllows(ctx: ProviderContext, pageUrl: string): Promise<boolean> {
  const u = new URL(pageUrl);
  let body: string;
  try {
    body = await ctx.fetchText(`${u.origin}/robots.txt`);
  } catch (err) {
    if (err instanceof HttpError && err.status >= 400 && err.status < 500) return true;
    return false;
  }
  return parseRobots(body, u.pathname);
}

export function parseRobots(body: string, pathname: string): boolean {
  let applies = false;
  let sawAgent = false;
  const rules: { allow: boolean; path: string }[] = [];
  for (const raw of body.split('\n')) {
    const line = raw.replace(/#.*/, '').trim();
    const m = line.match(/^([a-z-]+)\s*:\s*(.*)$/i);
    if (!m) continue;
    const key = m[1]!.toLowerCase();
    const value = m[2]!.trim();
    if (key === 'user-agent') {
      if (sawAgent && rules.length) { /* new group */ }
      applies = value === '*' || value.toLowerCase().includes('job-bot');
      sawAgent = true;
    } else if (applies && (key === 'allow' || key === 'disallow') && value) {
      rules.push({ allow: key === 'allow', path: value });
    }
  }
  let best: { allow: boolean; path: string } | null = null;
  for (const r of rules) {
    const prefix = r.path.replace(/\*.*$/, '').replace(/\$$/, '');
    if (pathname.startsWith(prefix) && (!best || prefix.length > best.path.length)) best = { ...r, path: prefix };
  }
  return best ? best.allow : true;
}
