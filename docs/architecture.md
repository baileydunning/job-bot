# Architecture

## Shape

```
 GitHub Pages (public)               Code repo (public or private)            Data repo (private)
 ┌───────────────────┐  GitHub API   ┌──────────────────────────────┐ clone  ┌──────────────────────┐
 │ React dashboard   │──────────────▶│ .github/workflows            │───────▶│ jobbot.sqlite        │
 │ (empty shell, no  │  dispatch     │   daily.yml   (cron + manual)│  push  │ candidate.json       │
 │  data in the      │               │   submit.yml  (manual)       │◀───────│ resume/resume.pdf    │
 │  build)           │──────────────────────────────────────────────────────▶│ inbox/  (decisions)  │
 └───────────────────┘  read site/*.json, write inbox/*.json, STOP           │ site/   (dashboard)  │
                                                                             │ reports/ evidence/   │
                                                                             └──────────────────────┘
```

- **Pages** serves the built dashboard only. After you unlock it, every read and write goes to the GitHub REST API with your fine-grained token. The Content Security Policy only allows connections to `api.github.com`.
- **The data repo** is the single source of truth. Only workflow runs write `jobbot.sqlite`. The dashboard never touches the database: it writes small decision files into `inbox/` and, for an emergency stop, a `STOP` file.
- **Runs** share one concurrency group, so there is never more than one writer.

## Login

The dashboard asks for a fine-grained GitHub token once per device and encrypts it with a key derived from your passphrase (PBKDF2-SHA256, 600,000 iterations, AES-GCM). The ciphertext is stored in `localStorage`; the passphrase is never stored; the unlocked token lives in `sessionStorage` for that tab only. Authorization itself is GitHub's: without a token that can read the private data repo, the page shows nothing. The setup screen refuses a data repo that is public.

## Pipeline

`src/scheduler/pipeline.ts` runs these steps; the daily workflow turns all of them on, the submit workflow only ingests decisions and submits.

1. Take the run lock. Mark any application left in `Submitting` as `Submission Uncertain` (never resent automatically).
2. Ingest `inbox/*.json` decisions (validated with Zod, applied in a transaction, archived to `inbox/processed` or `inbox/rejected`).
3. Discover: providers in `src/discovery/providers` (Greenhouse, Lever, Ashby public APIs; career pages via schema.org JobPosting after a robots.txt check; optional Remotive feed; manual URLs). Requests are serialized per host with a delay and honor `Retry-After`.
4. Normalize into one schema (`src/discovery/build.ts`): sanitized text, remote eligibility (including postings that exclude Colorado or list eligible states), pay, employment type, level, required versus preferred skills, industry. Posting dates come only from the source's publish field; discovery time is stored separately.
5. Dedupe by provider id, then a company+title+location fingerprint, then normalized URL. Jobs that disappear from a board are closed.
6. Score (`src/matching/score.ts`): hard exclusions first, then seven weighted categories, each with notes. Customer-facing duties are detected from the description, not just the title.
7. Prepare (`src/applications/prepare.ts`): check the posting is still open, build a cover letter only from `candidate.json` facts, load Greenhouse's published questions, and resolve each field. Sensitive questions are answered only from answers you approved. The result goes to `Needs Review`, or to `Approved` in autonomous mode when every rule passes.
8. Submit (`src/applications/submit.ts`): for each approved application, re-check gates (STOP file, toggle, mode, daily cap, still open, nothing missing), set `Submitting` and **push that state to the data repo before opening the form**, fill with Playwright, click Submit, and record `Submitted` only when a confirmation is seen. A CAPTCHA, sign-in wall or validation error stops it and sends it back to you.
9. Report (`src/reporting/report.ts`) and export the dashboard JSON (`src/reporting/export.ts`), then commit and push.

## Duplicate protection

- `applications.job_id` is unique.
- A partial unique index blocks two sent applications to the same normalized URL.
- `alreadySubmitted()` is checked when preparing and again right before submitting.
- Imported CSV history counts as sent.
- The state machine (`src/applications/state.ts`) has no path from `Submitted` or `Submission Uncertain` back to `Approved` except your explicit "it did not go through" decision.

## Operating modes

| Mode | Prepares | Fills forms | Sends |
|---|---|---|---|
| dry-run (default) | yes | yes, for evidence, then returns the application to review | never |
| assisted | yes | yes | only what you approved, when `submissionsEnabled` is on |
| autonomous | yes | yes | also auto-approves score ≥ threshold with no blockers, after the explicit confirmation decision |

`submissionsEnabled` is off by default, and the `STOP` file overrides everything.

## Local use

Everything also runs on your Mac with the same CLI (`npm run daily`, `npm run apply -- --assisted --app ID`, …) against a local `data/` folder. `apply --assisted` opens a visible browser, fills the form and waits for you to press Submit, which is the way through a CAPTCHA.

## Not automated yet

- Lever and Ashby forms: materials and answers are prepared and the dashboard has "Copy answers" and "I applied myself". Adapters can be added in `src/applications/adapters` with the same interface as Greenhouse.
- Workable, SmartRecruiters, Workday, Gmail, ATS résumé variants: see the README roadmap.
