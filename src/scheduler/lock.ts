import fs from 'node:fs';
import { paths } from '../config/paths.js';

/** Single-run lock. A lock left by a dead process is taken over. */
export function acquireLock(name: string): () => void {
  const file = paths.lock();
  if (fs.existsSync(file)) {
    const held = JSON.parse(fs.readFileSync(file, 'utf8') || '{}') as { pid?: number; name?: string; at?: string };
    if (held.pid && held.pid !== process.pid && alive(held.pid)) {
      throw new Error(`Another run (${held.name ?? 'unknown'}, pid ${held.pid}, since ${held.at}) is in progress`);
    }
  }
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, name, at: new Date().toISOString() }));
  return () => {
    try {
      const held = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (held.pid === process.pid) fs.rmSync(file, { force: true });
    } catch { /* already gone */ }
  };
}

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
