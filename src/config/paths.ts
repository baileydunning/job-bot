import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

loadDotEnv(path.join(ROOT_DIR, '.env'));

export function dataDir(): string {
  const dir = process.env.JOBBOT_DATA_DIR
    ? path.resolve(ROOT_DIR, process.env.JOBBOT_DATA_DIR)
    : path.join(ROOT_DIR, 'data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function dataPath(...parts: string[]): string {
  const p = path.join(dataDir(), ...parts);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

export const paths = {
  db: () => dataPath('jobbot.sqlite'),
  candidate: () => dataPath('candidate.json'),
  reports: () => dataPath('reports', '.keep').replace(/\.keep$/, ''),
  evidence: () => dataPath('evidence', '.keep').replace(/\.keep$/, ''),
  materials: () => dataPath('materials', '.keep').replace(/\.keep$/, ''),
  lock: () => dataPath('run.lock'),
  stopFile: () => dataPath('STOP'),
  logs: () => dataPath('logs', '.keep').replace(/\.keep$/, ''),
};

/** Minimal .env loader so we do not need dotenv. Existing env vars win. */
function loadDotEnv(file: string): void {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const [, key, raw] = m as unknown as [string, string, string];
    const value = raw.replace(/^['"]|['"]$/g, '');
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
