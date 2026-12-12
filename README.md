# job-bot

Finds hands-on software engineering jobs, scores them against your real experience, prepares applications from verified facts, and submits only what you approve. It runs every morning on GitHub Actions; you review and edit applications on a dashboard hosted on GitHub Pages.

No paid services. Your data stays in a private GitHub repo.

- How it works: [docs/architecture.md](docs/architecture.md)
- Safety defaults: dry-run mode, submissions off, emergency stop, no CAPTCHA or sign-in bypassing, sensitive questions never guessed.

## One-time setup

You need Node 22.13 or newer and two GitHub repos:

| Repo | Visibility | Holds |
|---|---|---|
| `job-bot` (this code) | public (free Pages and Actions) or private (Pages needs a paid plan) | code, workflows, dashboard |
| `job-bot-data` | **private** | database, profile, résumé, decisions, reports |

### 1. Install and prepare your data folder

```sh
npm install
npx playwright install chromium
npm run setup
```

`setup` creates `data/` (git-ignored here) with the database, a starter list of companies, and `data/candidate.json`. Check two things:

- `data/candidate.json`: your details and the **facts** every cover letter is built from. Nothing outside this file is ever claimed about you. `phone` is empty until you add it (or answer "Phone" once in the dashboard).
- `data/resume/resume.pdf`: the résumé that gets uploaded.

Optional local test: `npm run daily`, then `npm run report`.

### 2. Push the code and the data

```sh
# code repo
git init && git add . && git commit -m "job-bot"
git branch -M main
git remote add origin https://github.com/<you>/job-bot.git
git push -u origin main

# data repo (create it as PRIVATE on github.com first)
cd data
git init && git add . && git commit -m "job-bot data"
git branch -M main
git remote add origin https://github.com/<you>/job-bot-data.git
git push -u origin main
```

### 3. Give Actions access to the data repo

1. Create a fine-grained token (GitHub, Settings, Developer settings, Fine-grained tokens):
   - Repository access: only `job-bot-data`
   - Permissions: Contents, read and write
2. In the `job-bot` repo, Settings, Secrets and variables, Actions:
   - Secret `DATA_REPO_TOKEN` = that token
   - Variable `DATA_REPO` = `<you>/job-bot-data`
   - Variable `DATA_BRANCH` = `main` (optional)

### 4. Turn on the dashboard

1. `job-bot` repo, Settings, Pages, Source: **GitHub Actions**.
2. Actions tab, "Deploy dashboard to Pages", Run workflow. The site is `https://<you>.github.io/job-bot/`.
3. Create a second fine-grained token for the dashboard:
   - Repository access: `job-bot` and `job-bot-data`
   - Permissions: Contents, read and write; Actions, read and write
4. Open the site, paste that token, and choose a passphrase. From then on you unlock it with the passphrase on that device. The token is encrypted in your browser; the page refuses a data repo that is public.

### 5. First run

On the dashboard, Overview, **Run search now**. Results appear after a few minutes. After that it runs daily at about 8 a.m. Mountain.

## Daily use

1. **Jobs**: open a job and click **Apply**. It prepares the application and, if every required answer is known, approves and sends it. If something is missing it waits for you in Review.
2. **Review** shows prepared applications. Everything that will be sent is editable: the cover letter and every answer. Questions about work authorization, sponsorship, demographics, disability, veteran status, criminal history, clearances, background checks, legal statements, salary and other personal details are never filled in unless you approved an answer. Tick "Reuse this answer" to save one for future forms.
3. **Approve and send** saves your edits and starts the submit workflow. While submissions are off, this runs a dry run: the form is filled and screenshotted, nothing is sent, and the application comes back for review.
4. If a form shows a CAPTCHA or needs a sign-in, the bot stops and leaves it for you: use **Open application** and **Copy answers**, then **I applied myself**. On your Mac you can also run `npm run apply -- --assisted --app <id>`, which fills the form in a visible browser and waits for you to press Submit.
5. **Check: did it go through?** lists submissions with no confirmation page. They are never resent unless you say they did not go through.

### Turning on real submissions

Settings, Sending: tick **Submissions enabled** and choose **Assisted**. Autonomous mode (sends excellent matches with no unknowns on its own, up to the daily limit) needs a typed confirmation. **Emergency stop** on Overview writes a `STOP` file that every run checks before each submission.

## Commands

| Command | What it does |
|---|---|
| `npm run setup` | Create data folders, profile template, database, starter companies |
| `npm run daily` | Decisions, discovery, scoring, preparation, submission, report, dashboard export |
| `npm run submit` | Decisions and submission of approved applications |
| `npm run discover` / `npm run match` | Find jobs / re-score |
| `npm run prepare-jobs -- --job ID` | Prepare one job |
| `npm run apply -- --dry-run` | Fill approved forms for evidence, never submit |
| `npm run apply -- --assisted --app ID` | Fill in a visible browser and wait for you to submit |
| `npm run cli -- watch` | Local stand-in for GitHub Actions: processes dashboard clicks (Apply, approvals) every 30 seconds |
| `npm run report` | Print the latest report |
| `npm run cli -- help` | Everything else: companies, answers, settings, stop/resume, CSV import/export |
| `npm run dashboard` | Dashboard dev server (signs in the same way, against GitHub) |
| `npm test` | Unit, integration and Playwright tests (uses local mock forms only) |

## Adding companies

Dashboard, Settings, Companies to watch, or:

```sh
npm run cli -- company add "Acme" --provider greenhouse --token acme --industry edtech
```

The token is the board name in the job link (`job-boards.greenhouse.io/<token>`, `jobs.lever.co/<token>`, `jobs.ashbyhq.com/<token>`). The starter list's tokens were not checked live; any that 404 are flagged in the dashboard.

## Privacy and limits

- Your profile, résumé, answers and history live only in the private data repo and on the Actions runner during a run.
- Actions logs in a public repo are public, so runs print counts only.
- Optional Ollama polishing works locally only (it is not available on GitHub's runners). Its output is discarded if it adds any number or claim that is not in your facts.
- GitHub's Actions terms ask that runs relate to the repository's own software project. A scheduled run of this repo's code is a common pattern, but read the terms yourself and keep the schedule modest.
- Greenhouse is the only form adapter so far. Lever and Ashby jobs get prepared materials and a link.

## Roadmap

Lever and Ashby form adapters, Workable / SmartRecruiters / Workday providers, Gmail confirmations and recruiter replies, ATS-friendly résumé variants, interview tracking, matching tuned on response rates, company watchlists.
