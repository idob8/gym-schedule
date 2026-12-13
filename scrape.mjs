// Reads public class schedules the way a browser does (keeping the data each page loads for
// itself) and writes docs/schedule.json + docs/schedule.md for the Claude workout-scheduler project.
//
// Sources:
//   - Nahalal17          (Arbox public schedule, this week + next)
//   - Pure – Bat Galim functional (lee.co.il studio page, ~12 days ahead)
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';

const OUT_DIR = process.argv[2] || 'docs';
const STATUS_HE = { open: 'יש מקומות', full: 'מלא', cancelled: 'בוטל' };

const SOURCES = [
  {
    gym: 'Nahalal17',
    url: 'https://qaltbckk.web.arboxapp.com/group?whitelabel=Arbox&lang=he&location=10270&referrer=PLUGIN',
    read: readArbox,
  },
  {
    gym: 'Pure – בת גלים פונקציונלי',
    url: 'https://lee.co.il/b/OR3sv?tab=lessons',
    branchId: '15122', // "בת גלים פונקציונלי - העלייה השנייה 39"
    read: readLee,
  },
];

const nowIsrael = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jerusalem' }).slice(0, 16);
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const results = [];
const failures = [];
try {
  for (const src of SOURCES) {
    const page = await browser.newPage({ locale: 'he-IL', timezoneId: 'Asia/Jerusalem' });
    try {
      const sessions = await src.read(page, src);
      if (!sessions.length) throw new Error('no sessions found');
      results.push(...sessions.map((s) => ({ gym: src.gym, ...s })));
      console.log(`${src.gym}: ${sessions.length} sessions`);
    } catch (e) {
      failures.push(`${src.gym}: ${e.message}`);
      console.error(`${src.gym} failed: ${e.message}`);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

if (!results.length) {
  console.error('Nothing read from any source – page layouts or data may have changed.');
  process.exit(1);
}

const sessions = results
  .map((s) => ({
    ...s,
    day: new Date(`${s.date}T12:00:00`).toLocaleDateString('he-IL', { weekday: 'long' }),
    past: `${s.date} ${s.start}` < nowIsrael,
  }))
  .filter((s, i, all) => all.findIndex((t) => t.gym === s.gym && t.date === s.date && t.start === s.start && t.class === s.class) === i)
  .sort((a, b) => (a.date + a.start + a.gym).localeCompare(b.date + b.start + b.gym));

const upcoming = sessions.filter((s) => !s.past);
const range = `${upcoming[0]?.date ?? '-'} – ${upcoming.at(-1)?.date ?? '-'}`;
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(
  `${OUT_DIR}/schedule.json`,
  JSON.stringify(
    { updated_israel_time: nowIsrael, range, sources: SOURCES.map(({ gym, url }) => ({ gym, url })), failures, sessions },
    null,
    2,
  ),
);

const md = [
  `# Gym class schedules`,
  ``,
  `Updated: ${nowIsrael} (Israel time) · Upcoming classes: ${range}`,
  ...(failures.length ? [``, `⚠️ Not updated this time: ${failures.join('; ')}`] : []),
];
for (const src of SOURCES) {
  const rows = upcoming.filter((s) => s.gym === src.gym);
  md.push(``, `## ${src.gym}`, ``, `Source: ${src.url}`, ``);
  if (!rows.length) {
    md.push(`(no upcoming classes read)`);
    continue;
  }
  md.push(`| Date | Day | Time | Class | Coach | Spots | Status |`, `|---|---|---|---|---|---|---|`);
  for (const s of rows) {
    md.push(
      `| ${s.date} | ${s.day} | ${s.start}–${s.end} | ${s.class} | ${s.coach} | ` +
        `${s.free_spots}/${s.capacity} free | ${STATUS_HE[s.status]}${s.status === 'full' && s.waitlist ? ' (waitlist)' : ''} |`,
    );
  }
}
writeFileSync(`${OUT_DIR}/schedule.md`, md.join('\n') + '\n');
console.log(`Saved ${upcoming.length} upcoming sessions (${range})${failures.length ? ' with failures' : ''}`);

// ---------- Arbox (Nahalal17) ----------
async function readArbox(page, { url }) {
  const weeks = new Map(); // from-date -> raw sessions
  page.on('response', async (res) => {
    if (!res.url().includes('/site/schedule/betweenDates') || !res.ok()) return;
    try {
      const from = JSON.parse(res.request().postData() || '{}').from;
      const json = await res.json();
      if (from && Array.isArray(json.data)) weeks.set(from, json.data);
    } catch {}
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  await waitFor(() => weeks.size >= 1, 'Arbox schedule');
  const firstFrom = [...weeks.keys()][0];

  // Week arrows sit next to the date-range label; try each from a fresh page until the next week loads.
  const arrowSel = 'svg[data-icon="angle-left"], svg[data-icon="angle-right"]';
  const count = await page.locator(arrowSel).count();
  for (let i = count - 1; i >= 0 && ![...weeks.keys()].some((f) => f > firstFrom); i--) {
    if (i < count - 1) await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
    await page.locator(arrowSel).nth(i).click({ timeout: 5000 }).catch(() => {});
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.waitForTimeout(1500);
  }
  if (![...weeks.keys()].some((f) => f > firstFrom)) console.warn('Arbox: next week did not load.');

  return [...weeks.entries()]
    .filter(([from]) => from >= firstFrom)
    .flatMap(([, list]) => list)
    .map((s) => ({
      date: s.date,
      start: s.time,
      end: s.end_time,
      class: (s.box_categories?.name ?? '').trim(),
      coach: [s.coach, s.second_coach]
        .filter(Boolean)
        .map((c) => `${c.first_name ?? ''} ${c.last_name ?? ''}`.trim())
        .join(' + '),
      registered: s.registered,
      capacity: s.max_users,
      free_spots: s.free,
      waitlist: s.stand_by > 0,
      status: s.status !== 'active' ? 'cancelled' : s.free > 0 ? 'open' : 'full',
    }));
}

// ---------- lee.co.il (Pure) ----------
async function readLee(page, { url, branchId }) {
  let data = null;
  page.on('response', async (res) => {
    if (!res.url().includes('get-class-schedule') || !res.ok()) return;
    try {
      const sent = JSON.parse(res.request().postData() || '{}');
      if (String(sent.studioBranchId) !== branchId) return;
      const json = await res.json();
      if (Array.isArray(json?.data?.classes)) data = json.data.classes;
    } catch {}
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 60000 });
  // Pick the branch in the class-schedule tab's branch menu.
  await page.evaluate((id) => {
    const li = document.querySelector(`li.js--studio-branch__lesson[data-id="${id}"]`);
    if (!li) throw new Error(`branch ${id} not found on page`);
    li.click();
  }, branchId);
  await waitFor(() => data !== null, `lee branch ${branchId}`);

  return data.map((c) => {
    const free = Math.max(0, (c.maxClient ?? 0) - (c.clientRegister ?? 0));
    return {
      date: c.startDate,
      start: (c.startTime ?? '').slice(0, 5),
      end: (c.endTime ?? '').slice(0, 5),
      class: (c.className ?? '').trim(),
      coach: (c.guideName ?? '').trim(),
      registered: c.clientRegister,
      capacity: c.maxClient,
      free_spots: free,
      waitlist: Boolean(c.waitingListAvailability),
      status: c.isClassFull || free === 0 ? 'full' : 'open',
    };
  });
}

async function waitFor(cond, what, ms = 30000) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}
