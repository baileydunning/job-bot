#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ROOT_DIR, dataDir, paths } from '../config/paths.js';
import { SettingsSchema } from '../config/settings.js';
import { getSettings, updateSettings } from '../config/store.js';
import { getDb, openDb, setDb } from '../database/db.js';
import { execFileSync } from 'node:child_process';
import { getJob, jobSkills, listCompanies, upsertCompany } from '../database/repo.js';
import { exportApplicationsCsv, importApplicationsCsv } from '../database/csv.js';
import { SEED_COMPANIES } from '../discovery/registry.js';
import { createHttp } from '../discovery/http.js';
import { addManualJob } from '../discovery/index.js';
import { loadCandidate } from '../candidate/profile.js';
import { loadScore, runMatching } from '../matching/index.js';
import { buildCoverLetter } from '../personalization/cover-letter.js';
import { planOf, type ApplicationRow } from '../applications/state.js';
import { saveAnswer } from '../applications/answers.js';
import { handoffApplication, submitApproved } from '../applications/submit.js';
import { resumePath } from '../applications/prepare.js';
import { exportSite } from '../reporting/export.js';
import { checkpoint } from '../scheduler/git.js';
import { lastRuns, runPipeline } from '../scheduler/pipeline.js';

const HELP = `job-bot

  setup                         Create data folders, profile template, database and starter companies
  discover                      Find jobs (also scores them)
  match                         Re-score jobs
  prepare [--job ID] [--limit N] Prepare applications for the best queued jobs (or one job)
  apply --dry-run [--app ID]    Fill approved applications' forms for evidence; never submits
  apply --assisted --app ID     Fill one form in a visible browser and wait for you to press Submit
  submit                        Ingest dashboard decisions and submit approved applications (if enabled)
  daily                         Full run: decisions, discover, match, prepare, submit, report, export
  report                        Print the latest report
  export                        Rebuild the dashboard JSON
  status                        Counts and recent runs
  add-url URL [--company NAME]  Add a job by its link
  company add NAME --provider greenhouse|lever|ashby|career-page (--token T | --url U) [--industry I]
  company list
  answer "Question label" "Answer"   Save an approved reusable answer
  settings [key=value ...]      Show or change settings (JSON values allowed)
  autonomous enable --i-understand | autonomous disable
  stop | resume                 Emergency stop for all submissions
  import-csv FILE | export-csv [FILE]
  watch                         Local runner: pull the data repo every 30s and process dashboard clicks (Ctrl-C to stop)
  refresh-letters [--all]       Rebuild old-format cover letters in review (--all rebuilds every one, including your edits)
`;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      job: { type: 'string' }, app: { type: 'string' }, limit: { type: 'string' }, company: { type: 'string' },
      provider: { type: 'string' }, token: { type: 'string' }, url: { type: 'string' }, industry: { type: 'string' },
      'dry-run': { type: 'boolean' }, assisted: { type: 'boolean' }, 'i-understand': { type: 'boolean' }, all: { type: 'boolean' },
      headed: { type: 'boolean' },
    },
  });
  if (!cmd || cmd === 'help' || cmd === '--help') return console.log(HELP);
  if (cmd === 'setup') return setup();
  if (cmd === 'watch') return watch();

  const db = getDb();
  const settings = getSettings(db);
  const ctx = () => createHttp({ settings, delayMs: settings.requestDelayMs, log: console.log });

  switch (cmd) {
    case 'discover': await runPipeline(db, { kind: 'discover', discover: true, match: true }); break;
    case 'match': {
      const s = runMatching(db, loadCandidate(), settings);
      exportSite(db);
      console.log(s);
      break;
    }
    case 'prepare': {
      if (values.job) {
        fs.writeFileSync(path.join(dataDir(), 'inbox', `${Date.now()}-cli-prepare.json`), JSON.stringify({ type: 'prepare', jobId: Number(values.job) }));
        await runPipeline(db, { kind: 'prepare' });
      } else await runPipeline(db, { kind: 'prepare', prepare: true, prepareLimit: Number(values.limit ?? 15) });
      break;
    }
    case 'apply': {
      if (values.assisted) {
        if (!values.app) throw new Error('apply --assisted needs --app ID');
        const state = await handoffApplication(db, Number(values.app), { ctx: ctx(), checkpoint });
        exportSite(db);
        console.log(`Application ${values.app}: ${state}`);
      } else {
        const stats = await submitApproved(db, { ctx: ctx(), forceDryRun: true, headless: !values.headed, checkpoint }, values.app ? Number(values.app) : undefined);
        exportSite(db);
        console.log(stats);
      }
      break;
    }
    case 'submit': await runPipeline(db, { kind: 'submit', submit: true }); break;
    case 'daily': await runPipeline(db, { kind: 'daily', discover: true, match: true, prepare: true, submit: true }); break;
    case 'report': {
      const dir = path.join(dataDir(), 'reports');
      const latest = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort().pop() : undefined;
      console.log(latest ? fs.readFileSync(path.join(dir, latest), 'utf8') : 'No reports yet. Run: npm run daily');
      break;
    }
    case 'export': exportSite(db); console.log('Dashboard data written to data/site'); break;
    case 'status': {
      const states = db.prepare('SELECT status, COUNT(*) n FROM jobs GROUP BY status ORDER BY n DESC').all();
      console.table(states);
      console.table(lastRuns(db, 5).map((r) => ({ kind: r.kind, started: r.started_at, status: r.status, errors: (r.errors as string[]).length })));
      console.log(`mode=${settings.mode} submissionsEnabled=${settings.submissionsEnabled} stop=${fs.existsSync(paths.stopFile())}`);
      break;
    }
    case 'add-url': {
      const url = positionals[0] ?? values.url;
      if (!url) throw new Error('add-url needs a URL');
      const r = await addManualJob(db, url, ctx(), values.company);
      runMatching(db, loadCandidate(), settings);
      exportSite(db);
      console.log(r.isNew ? `Added job ${r.id}` : `Already tracked as job ${r.id}`);
      break;
    }
    case 'company': {
      if (positionals[0] === 'list') { console.table(listCompanies(db).map((c) => ({ id: c.id, name: c.name, provider: c.provider, token: c.board_token ?? c.careers_url, active: c.active }))); break; }
      if (positionals[0] !== 'add' || !positionals[1] || !values.provider) throw new Error('Usage: company add NAME --provider P (--token T | --url U)');
      upsertCompany(db, { name: positionals[1], provider: values.provider as never, boardToken: values.token, careersUrl: values.url, industry: values.industry });
      console.log(`Saved ${positionals[1]}`);
      break;
    }
    case 'answer': {
      if (positionals.length < 2) throw new Error('Usage: answer "Question label" "Answer"');
      console.log(`Saved approved answer for key "${saveAnswer(db, { label: positionals[0]!, answer: positionals[1]!, approved: true })}"`);
      break;
    }
    case 'settings': {
      if (!positionals.length) { console.log(JSON.stringify(settings, null, 2)); break; }
      const patch: Record<string, unknown> = {};
      for (const kv of positionals) {
        const [k, ...v] = kv.split('=');
        const raw = v.join('=');
        try { patch[k!] = JSON.parse(raw); } catch { patch[k!] = raw; }
      }
      if ('autonomousApprovedAt' in patch) throw new Error('Use "autonomous enable --i-understand"');
      SettingsSchema.partial().parse(patch);
      console.log(JSON.stringify(updateSettings(db, patch), null, 2));
      exportSite(db);
      break;
    }
    case 'autonomous': {
      if (positionals[0] === 'enable') {
        if (!values['i-understand']) throw new Error('Autonomous mode submits approved-quality jobs without asking. Re-run with --i-understand to confirm.');
        updateSettings(db, { mode: 'autonomous', autonomousApprovedAt: new Date().toISOString() }, { allowAutonomousApproval: true });
        console.log('Autonomous mode enabled. Submissions still require submissionsEnabled=true.');
      } else if (positionals[0] === 'disable') {
        updateSettings(db, { mode: 'assisted', autonomousApprovedAt: null }, { allowAutonomousApproval: true });
        console.log('Autonomous mode disabled (now assisted).');
      } else throw new Error('Usage: autonomous enable --i-understand | autonomous disable');
      exportSite(db);
      break;
    }
    case 'stop': fs.writeFileSync(paths.stopFile(), `Stopped ${new Date().toISOString()}\n`); console.log('Emergency stop is ON. Nothing will be submitted.'); break;
    case 'resume': fs.rmSync(paths.stopFile(), { force: true }); console.log('Emergency stop is off.'); break;
    case 'import-csv': {
      const file = positionals[0];
      if (!file) throw new Error('import-csv needs a file');
      console.log(importApplicationsCsv(db, fs.readFileSync(file, 'utf8')));
      exportSite(db);
      break;
    }
    case 'export-csv': {
      const out = exportApplicationsCsv(db);
      if (positionals[0]) fs.writeFileSync(positionals[0], out); else process.stdout.write(out);
      break;
    }
    case 'refresh-letters': {
      const profile = loadCandidate();
      const apps = db.prepare("SELECT * FROM applications WHERE state IN ('Needs Review','Approved')").all() as unknown as ApplicationRow[];
      let n = 0;
      for (const app of apps) {
        // Without --all, only replace letters still in the old generated format, so your edits are kept.
        const old = app.cover_letter ?? '';
        const oldFormat = old.startsWith("I'm applying for the ") || old.includes("as an engineer, I'm looking for a role where most of my time goes to");
        if (!values.all && !oldFormat) continue;
        const job = getJob(db, app.job_id)!;
        const score = loadScore(db, job.id);
        const skills = jobSkills(job);
        const { text } = buildCoverLetter(profile, { ...job, requiredSkills: skills.required, preferredSkills: skills.preferred }, score?.roleFamily ?? 'fullstack');
        const plan = planOf(app).map((f) => (f.category === 'cover_letter' && f.source === 'generated' ? { ...f, value: text } : f));
        db.prepare('UPDATE applications SET cover_letter = ?, field_plan = ?, updated_at = ? WHERE id = ?').run(text, JSON.stringify(plan), new Date().toISOString(), app.id);
        n++;
      }
      exportSite(db);
      console.log(`Rebuilt ${n} cover letter(s).`);
      break;
    }
    default:
      console.log(HELP);
      process.exitCode = 1;
  }
}

/**
 * Stands in for GitHub Actions while you test: whenever the dashboard drops a decision
 * into the data repo's inbox, pull it, run the submit pipeline, and push the result.
 */
async function watch() {
  const dir = dataDir();
  if (!fs.existsSync(path.join(dir, '.git'))) throw new Error(`${dir} is not a git clone of your data repo`);
  process.env.JOBBOT_GIT_PERSIST = '1';
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  console.log('Watching for dashboard actions. Leave this running; Ctrl-C to stop.');
  for (;;) {
    try {
      git('pull', '-q', '--rebase', '--autostash');
      const inbox = path.join(dir, 'inbox');
      const waiting = fs.existsSync(inbox) ? fs.readdirSync(inbox).filter((f) => f.endsWith('.json')) : [];
      if (waiting.length) {
        console.log(`${new Date().toLocaleTimeString()}: ${waiting.length} action(s) from the dashboard`);
        // Fresh connection each time: the pull may have replaced the database file.
        const db = openDb();
        setDb(db);
        try {
          await runPipeline(db, { kind: 'submit', submit: true });
        } finally {
          db.close();
          setDb(null);
        }
      }
    } catch (err) {
      console.error(`watch: ${(err as Error).message.split('\n')[0]}`);
    }
    await new Promise((r) => setTimeout(r, 30_000));
  }
}

function setup() {
  const dir = dataDir();
  for (const sub of ['resume', 'reports', 'evidence', 'materials', 'inbox', 'site']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
  const candidate = paths.candidate();
  if (!fs.existsSync(candidate)) {
    fs.copyFileSync(path.join(ROOT_DIR, 'config', 'candidate.example.json'), candidate);
    console.log(`Created ${candidate}. Replace the example details and facts with your own.`);
  }
  const templates = path.join(ROOT_DIR, 'config', 'data-repo');
  for (const f of fs.readdirSync(templates)) {
    const dest = path.join(dir, f === 'gitignore' ? '.gitignore' : f);
    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(templates, f), dest);
  }
  const db = getDb();
  if (listCompanies(db).length === 0) {
    for (const c of SEED_COMPANIES) upsertCompany(db, { ...c, notes: 'Starter list; board token not yet checked' });
    console.log(`Added ${SEED_COMPANIES.length} starter companies.`);
  }
  exportSite(db);
  const resumeAbs = resumePath(getSettings(db));
  console.log(fs.existsSync(resumeAbs) ? `Résumé found at ${resumeAbs}` : `Put your résumé PDF at ${resumeAbs}`);
  console.log('Setup complete. Next: npm run daily');
}

main().catch((err) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
});
