import { execFileSync } from 'node:child_process';
import { dataDir } from '../config/paths.js';

/**
 * When JOBBOT_GIT_PERSIST=1 the data directory is a clone of the private data repo,
 * and every checkpoint commits and pushes it. This is how a GitHub Actions run makes
 * "about to submit" durable before it touches a form.
 */
export function gitPersistEnabled() {
  return process.env.JOBBOT_GIT_PERSIST === '1';
}

function git(args: string[]) {
  return execFileSync('git', args, { cwd: dataDir(), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

export async function checkpoint(message: string): Promise<boolean> {
  if (!gitPersistEnabled()) return true;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      git(['add', '-A']);
      const dirty = git(['status', '--porcelain']);
      if (dirty) git(['commit', '-q', '-m', message]);
      // Pick up dashboard decisions and the STOP file written since the run began.
      git(['pull', '-q', '--rebase', '--autostash']);
      git(['push', '-q']);
      return true;
    } catch (err) {
      const e = err as { stderr?: string; message: string };
      console.error(`checkpoint attempt ${attempt} failed: ${(e.stderr || e.message).split('\n')[0]}`);
      try { git(['rebase', '--abort']); } catch { /* not rebasing */ }
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  return false;
}
