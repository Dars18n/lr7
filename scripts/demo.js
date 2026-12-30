// A separate practice copy with invented customers, on this computer only. It never touches real data.
import { rmSync } from 'node:fs';
import path from 'node:path';
const dir = path.resolve(import.meta.dirname, '../data-demo');
try { rmSync(dir, { recursive: true, force: true }); } catch {
  console.error('The practice copy is already running. Open http://localhost:3100/admin, or close the other window first.');
  process.exit(1);
}
delete process.env.TURSO_DATABASE_URL;
Object.assign(process.env, { DATA_DIR: dir, PORT: process.env.DEMO_PORT || '3100', HOST: '127.0.0.1', NOTIFY_PROVIDER: 'none', LR7_NO_ENV_FILE: '1', PUBLIC_URL: `http://localhost:${process.env.DEMO_PORT || 3100}` });
const { run, all, getSettings, putSetting } = await import('../server/db.js');
const { createBooking, setStatus, slots, requestChange } = await import('../server/booking.js');
const { setPassword } = await import('../server/auth.js');
const { localNow, addDays } = await import('../server/time.js');
setPassword('demo-salon-only');
// The practice salon keeps this computer's clock, so "today" on screen matches the room you are in.
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
putSetting('timezone', zone);
if (['Asia/Kolkata', 'Asia/Calcutta'].includes(zone)) putSetting('country_code', '91');
const people = ['Aarav Mehta', 'Lena Fischer', 'Marcus Reid', 'Sana Qureshi', 'Tom Whitfield', 'Ines Duarte', 'Kavya Iyer', 'Noah Bennett', 'Grace Okafor', 'Yuki Tanaka', 'Rohan Desai', 'Elena Rossi'];
const now = localNow(getSettings().timezone);
const services = all('SELECT id, duration FROM services');
const notes = ['Sensitive scalp, please go easy with heat.', 'First visit. I would like some advice on length.', 'Please keep the fringe.'];
let n = 0; let asked = false;
for (let day = -20; day <= 14; day++) {
  const date = addDays(now.date, day);
  let from = 0;
  for (let i = 0; i < 3 + (n % 3); i++) {
    const s = services[(n * 7 + 3) % services.length];
    const free = slots(date, s.duration, { online: false }).filter((x) => x.free && x.start >= from);
    if (!free.length) break;
    const p = (n * 5 + Math.floor(n / people.length)) % people.length;
    const start = free[Math.min(n % 3, free.length - 1)].start;
    const b = createBooking({ service_id: s.id, date, start, name: people[p], phone: `+1212555${String(100 + p).padStart(4, '0')}`, email: p % 3 ? '' : `guest${p}@example.com`, notes: n % 7 ? '' : notes[(n / 7) % 3] }, { online: false });
    n++;
    from = b.end_min;
    if (n % 3) run("UPDATE bookings SET source = 'online', created_at = ? WHERE id = ?", Date.now() - (15 - day) * 36e5, b.id);
    if (n % 11 === 0) setStatus(b.id, 'cancelled');
    else if (day < 0 || (day === 0 && b.end_min <= now.min)) setStatus(b.id, 'completed');
    else if (day > 0 && n % 13 === 0) run("UPDATE bookings SET status = 'pending', source = 'online' WHERE id = ?", b.id);
    else if (day > 2 && !asked) { asked = true; requestChange(b.id, { type: 'cancel', note: 'I will be travelling that week.' }); }
  }
}
run('DELETE FROM messages');
console.log('Practice copy. Password for the dashboard: demo-salon-only');
await import('../server/index.js');
