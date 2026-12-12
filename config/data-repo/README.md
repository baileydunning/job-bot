# job-bot data (private)

This repository holds personal data for job-bot. Keep it **private**.

- `jobbot.sqlite`: the database. Only the GitHub Actions runs write to it.
- `candidate.json`: your profile and the verified facts every cover letter is built from.
- `resume/resume.pdf`: the résumé uploaded with applications.
- `inbox/`: decisions written by the dashboard (approve, edit, answers, settings). Each run reads them and moves them to `inbox/processed/`.
- `site/`: JSON the dashboard reads.
- `reports/`: daily reports in Markdown and HTML.
- `evidence/`: screenshots taken while filling and submitting forms.
- `STOP`: if this file exists, nothing is submitted.
