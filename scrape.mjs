// Reads the Nahalal17 public Arbox schedule (this week + next week) the way a browser does,
// and writes docs/schedule.json + docs/schedule.md for the Claude project to fetch.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const PAGE_URL =
  'https://qaltbckk.web.arboxapp.com/group?whitelabel=Arbox&lang=he&location=10270&referrer=PLUGIN';
const OUT_DIR = process.argv[2] || 'docs';
const STATUS_HE = { open: 'יש מקומות', full: 'השיעור מלא', cancelled: 'בוטל' };

const weeks = new Map(); // from-date -> sessions[]
let firstWeek = '';

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
try {
  const page = await browser.newPage({ locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
  page.on('response', async (res) => {
    if (!res.url().includes('/site/schedule/betweenDates') || !res.ok()) return;
    try {
      const from = JSON.parse(res.request().postData() || '{}').from;
      const json = await res.json();
      if (from && Array.isArray(json.data)) weeks.set(from, json.data);
    } catch {}
  });

  await page.goto(PAGE_URL, { waitUntil: 'networkidle', timeout: 60000 });
  await waitFor(() => weeks.size >= 1, 'first week');
  const firstFrom = (firstWeek = [...weeks.keys()][0]);

  // Week arrows sit next to the date-range label. Try each one from a fresh page
  // until the following week loads.
  const arrowSel = 'svg[data-icon="angle-left"], svg[data-icon="angle-right"]';
  const count = await page.locator(arrowSel).count();
  for (let i = count - 1; i >= 0 && ![...weeks.keys()].some((f) => f > firstFrom); i--) {
    if (i < count - 1) await page.goto(PAGE_URL, { waitUntil: 'networkidle', timeout: 60000 });
    await page.locator(arrowSel).nth(i).click({ timeout: 5000 }).catch(() => {});
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(1500);
  }
  if (![...weeks.keys()].some((f) => f > firstFrom)) console.warn('Warning: next week did not load.');
} finally {
  await browser.close();
}

const sessions = [...weeks.entries()]
  .filter(([from]) => from >= firstWeek)
  .flatMap(([, list]) => list)
  .map((s) => ({
    date: s.date,
    day: new Date(`${s.date}T12:00:00`).toLocaleDateString('he-IL', { weekday: 'long' }),
    start: s.time,
    end: s.end_time,
    class: s.box_categories?.name ?? '',
    coach: [s.coach, s.second_coach]
      .filter(Boolean)
      .map((c) => `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim())
      .join(' + '),
    registered: s.registered,
    capacity: s.max_users,
    free_spots: s.free,
    waitlist: s.stand_by,
    status: s.status !== 'active' ? 'cancelled' : s.free > 0 ? 'open' : 'full',
    past: Boolean(s.past),
  }))
  .filter((s, i, all) => all.findIndex((t) => t.date === s.date && t.start === s.start && t.class === s.class) === i)
  .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));

if (sessions.length === 0) {
  console.error('No sessions found – page layout or data may have changed.');
  process.exit(1);
}

const updated = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16);
const range = `${sessions[0].date} – ${sessions.at(-1).date}`;
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  `${OUT_DIR}/schedule.json`,
  JSON.stringify({ gym: 'Nahalal17', source: PAGE_URL, updated_israel_time: updated, range, sessions }, null, 2),
);

const lines = [
  `# Nahalal17 gym schedule`,
  ``,
  `Updated: ${updated} (Israel time) · Range: ${range} · Source: public Arbox schedule`,
  ``,
  `| Date | Day | Time | Class | Coach | Spots | Status |`,
  `|---|---|---|---|---|---|---|`,
  ...sessions
    .filter((s) => !s.past)
    .map(
      (s) =>
        `| ${s.date} | ${s.day} | ${s.start}–${s.end} | ${s.class} | ${s.coach} | ` +
        `${s.free_spots}/${s.capacity} free | ${STATUS_HE[s.status]} |`,
    ),
];
writeFileSync(`${OUT_DIR}/schedule.md`, lines.join('\n') + '\n');
console.log(`Saved ${sessions.length} sessions (${range}), weeks loaded: ${[...weeks.keys()].join(', ')}`);

async function waitFor(cond, what, ms = 30000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
