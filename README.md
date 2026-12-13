# Gym schedule feed

Reads the Nahalal17 public Arbox schedule (this week and next) every 4 hours with GitHub Actions
and saves it to:

- `docs/schedule.md` – table for the Claude workout-scheduler project
- `docs/schedule.json` – same data, structured

Fields: date, day, time, class, coach, free spots / capacity, status (יש מקומות / השיעור מלא / בוטל).

Run manually: Actions → "Update gym schedule" → Run workflow.
Run locally: `npm ci && npx playwright install chromium && npm run scrape`
(on Windows without the Playwright browser: `PW_CHANNEL=msedge npm run scrape`).
