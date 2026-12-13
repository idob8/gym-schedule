# Gym schedule feed

Reads public class schedules – Nahalal17 (Arbox, this week and next) and Pure בת גלים פונקציונלי (lee.co.il, ~12 days) – every 4 hours with GitHub Actions
and saves it to:

- `docs/schedule.md` – table for the Claude workout-scheduler project
- `docs/schedule.json` – same data, structured

Fields: gym, date, day, time, class, coach, free spots / capacity, status (open / full / cancelled).

Run manually: Actions → "Update gym schedule" → Run workflow.
Run locally: `npm ci && npx playwright install chromium && npm run scrape`
(on Windows without the Playwright browser: `PW_CHANNEL=msedge npm run scrape`).
