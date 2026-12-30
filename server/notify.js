// Messages are written to the database in the same transaction as the booking, then sent from there.
// If the provider is down, the booking still stands and the message is tried again.
import { REMOTE, all, get, run, getSettings } from './db.js';
import { unit, tidy } from './store.js';
import { dateLabel, timeLabel, toUtc } from './time.js';

const env = process.env;
export const publicUrl = () => (env.PUBLIC_URL || (env.VERCEL_PROJECT_PRODUCTION_URL && `https://${env.VERCEL_PROJECT_PRODUCTION_URL}`) || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, '');
const NEEDS = {
  'twilio-sms': ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'],
  'twilio-whatsapp': ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM'],
  'meta-whatsapp': ['META_TOKEN', 'META_PHONE_NUMBER_ID'],
};
export function providerState() {
  const name = env.NOTIFY_PROVIDER || 'none';
  if (name === 'none') return { name, ready: false, reason: 'No WhatsApp or SMS provider is connected yet.' };
  if (!NEEDS[name]) return { name, ready: false, reason: `NOTIFY_PROVIDER "${name}" is not recognised.` };
  const missing = NEEDS[name].filter((k) => !env[k]);
  return missing.length ? { name, ready: false, reason: `Missing settings: ${missing.join(', ')}` } : { name, ready: true, reason: '' };
}

const when = (date, start) => `${dateLabel(date)} at ${timeLabel(start)}`;
export function compose(kind, b, extra = {}) {
  const s = getSettings();
  const address = s.address_lines.split('\n').map((l) => l.trim()).filter(Boolean).join(', ');
  const link = `${publicUrl()}/manage/${b.token}`;
  const details = `Service: ${b.service_name}\nDate: ${dateLabel(b.date)}\nTime: ${timeLabel(b.start_min)}\nAddress: ${address}\nReference: ${b.reference}`;
  const change = extra.type === 'reschedule' ? `move to ${when(extra.date, extra.start)}` : 'cancel';
  const body = {
    confirmed: `Hello ${b.name}, your appointment at ${s.salon_name} is confirmed.\n\n${details}\n\nView or change it: ${link}`,
    received: `Hello ${b.name}, ${s.salon_name} has received your booking and will confirm it shortly.\n\n${details}\n\nView or change it: ${link}`,
    reminder: `Hello ${b.name}, a reminder of your appointment at ${s.salon_name}.\n\n${details}\n\nCan't make it? Let us know: ${link}`,
    rescheduled: `Hello ${b.name}, your appointment at ${s.salon_name} has moved. The new time is below.\n\n${details}\n\nView or change it: ${link}`,
    cancelled: `Hello ${b.name}, your appointment at ${s.salon_name} has been cancelled.\n\n${details}\n\nBook again any time: ${publicUrl()}/book`,
    declined: `Hello ${b.name}, we could not make the change you asked for, so your appointment at ${s.salon_name} stays as it was.\n\n${details}\n\nPlease call us if this does not work for you: ${s.phone}`,
    owner_new: `New ${b.status === 'pending' ? 'booking to confirm' : 'booking'}\n\nCustomer: ${b.name}\nPhone: ${b.phone}\nService: ${b.service_name}\nDate: ${dateLabel(b.date)}\nTime: ${timeLabel(b.start_min)}\nReference: ${b.reference}`,
    owner_request: `${b.name} (${b.phone}) has asked to ${change}.\n\nService: ${b.service_name}\nCurrent time: ${when(b.date, b.start_min)}\nReference: ${b.reference}\n\nAnswer it in the dashboard: ${publicUrl()}/admin`,
  }[kind];
  const vars = kind.startsWith('owner_')
    ? [b.name, b.phone, b.service_name, dateLabel(b.date), timeLabel(b.start_min), b.reference, ...(kind === 'owner_request' ? [change] : [])]
    : [b.name, s.salon_name, b.service_name, dateLabel(b.date), timeLabel(b.start_min), address, b.reference, link];
  return { body, vars };
}

export function notify(kind, b, extra = {}) {
  const owner = kind.startsWith('owner_');
  const to = owner ? getSettings().owner_phone : b.phone;
  if (!to && !owner) return;
  const { body, vars } = compose(kind, b, extra);
  const p = providerState();
  const status = !to ? 'no_number' : p.ready ? 'queued' : 'not_connected';
  run(`INSERT OR IGNORE INTO messages (booking_id, kind, audience, phone, body, vars, status, error, dedupe, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
  b.id, kind, owner ? 'owner' : 'customer', to || '', body, JSON.stringify(vars), status,
  !to ? 'Add the owner mobile number in Settings.' : p.reason, extra.dedupe ?? null, Date.now());
  // On a serverless host, app.js sends once the booking is safely stored.
  if (status === 'queued' && !REMOTE) setImmediate(() => { deliver(); });
}

/** The nearest reminder that is due. One that was already due when the customer booked is skipped. */
export function queueReminders(now = Date.now()) {
  const s = getSettings();
  const from = new Date(now - 2 * 864e5).toISOString().slice(0, 10);
  const until = new Date(now + (Math.max(0, ...s.reminder_hours) + 48) * 36e5).toISOString().slice(0, 10);
  const rows = all(`SELECT b.*, c.phone FROM bookings b JOIN customers c ON c.id = b.customer_id
    WHERE b.status = 'confirmed' AND c.phone IS NOT NULL AND b.date BETWEEN ? AND ?`, from, until);
  for (const b of rows) {
    const start = toUtc(b.date, b.start_min, s.timezone);
    if (now >= start) continue;
    const h = [...s.reminder_hours].sort((x, y) => x - y).find((x) => now >= start - x * 36e5);
    if (h === undefined || b.scheduled_at > start - h * 36e5) continue;
    const dedupe = `reminder:${b.id}:${h}:${b.date}:${b.start_min}`;
    if (!get('SELECT 1 FROM messages WHERE dedupe = ?', dedupe)) notify('reminder', b, { dedupe });
  }
}

async function send(m) {
  const kind = m.kind.toUpperCase();
  const vars = JSON.parse(m.vars);
  const opts = { method: 'POST', signal: AbortSignal.timeout(15000), headers: {} };
  let url;
  const provider = env.NOTIFY_PROVIDER;
  if (provider.startsWith('twilio')) {
    const wa = provider === 'twilio-whatsapp' ? 'whatsapp:' : '';
    const form = new URLSearchParams({ To: wa + m.phone });
    if (env.TWILIO_FROM.startsWith('MG')) form.set('MessagingServiceSid', env.TWILIO_FROM);
    else form.set('From', wa + env.TWILIO_FROM);
    const template = wa && env[`TEMPLATE_${kind}`];
    if (template) {
      form.set('ContentSid', template);
      form.set('ContentVariables', JSON.stringify(Object.fromEntries(vars.map((v, i) => [i + 1, v]))));
    } else form.set('Body', m.body);
    url = `${env.TWILIO_API_BASE || 'https://api.twilio.com'}/2010-04-01/Accounts/${env.TWILIO_ACCOUNT_SID}/Messages.json`;
    opts.headers.authorization = `Basic ${Buffer.from(`${env.TWILIO_ACCOUNT_SID}:${env.TWILIO_AUTH_TOKEN}`).toString('base64')}`;
    opts.body = form;
  } else {
    const template = env[`TEMPLATE_${kind}`];
    const payload = { messaging_product: 'whatsapp', to: m.phone.slice(1) };
    if (template) {
      payload.type = 'template';
      payload.template = {
        name: template, language: { code: env.TEMPLATE_LANGUAGE || 'en' },
        components: [{ type: 'body', parameters: vars.map((v) => ({ type: 'text', text: v })) }],
      };
    } else Object.assign(payload, { type: 'text', text: { body: m.body } });
    url = `${env.META_API_BASE || 'https://graph.facebook.com'}/${env.META_API_VERSION || 'v26.0'}/${env.META_PHONE_NUMBER_ID}/messages`;
    opts.headers.authorization = `Bearer ${env.META_TOKEN}`;
    opts.headers['content-type'] = 'application/json';
    opts.body = JSON.stringify(payload);
  }
  const res = await fetch(url, opts);
  if (res.ok) return;
  const err = await res.json().catch(() => ({}));
  const e = new Error(String(err.message || err.error?.message || `The provider answered ${res.status}`).slice(0, 300));
  e.permanent = res.status < 500 && res.status !== 429;
  throw e;
}

let busy = false;
export async function deliver() {
  if (busy || !providerState().ready) return;
  busy = true;
  try {
    for (;;) {
      // Marked as sending before it goes out, so two servers never send the same message.
      const m = await unit(() => {
        for (let x; (x = get("SELECT * FROM messages WHERE status = 'queued' AND next_at <= ? ORDER BY id LIMIT 1", Date.now()));) {
          const live = x.kind === 'reminder' && get('SELECT status, date, start_min FROM bookings WHERE id = ?', x.booking_id);
          if (!live || (live.status === 'confirmed' && x.dedupe.endsWith(`:${live.date}:${live.start_min}`))) {
            run("UPDATE messages SET status = 'sending', attempts = attempts + 1, next_at = ? WHERE id = ?", Date.now(), x.id);
            return x;
          }
          run("UPDATE messages SET status = 'skipped', error = 'The appointment changed before this was sent.' WHERE id = ?", x.id);
        }
        return null;
      });
      if (!m) break;
      const error = await send(m).then(() => null, (e) => e);
      await unit(() => {
        if (!error) { run("UPDATE messages SET status = 'sent', error = '', sent_at = ? WHERE id = ?", Date.now(), m.id); return; }
        const attempts = m.attempts + 1;
        const again = !error.permanent && attempts < 5;
        run('UPDATE messages SET status = ?, error = ?, next_at = ? WHERE id = ?',
          again ? 'queued' : 'failed', error.message, Date.now() + 30000 * 4 ** (attempts - 1), m.id);
      });
    }
  } finally { busy = false; }
}

export function resend(id) {
  const p = providerState();
  if (!p.ready) return p.reason;
  run("UPDATE messages SET status = 'queued', attempts = 0, next_at = 0, error = '' WHERE id = ? AND phone <> '' AND status IN ('failed','not_connected')", id);
  if (!REMOTE) deliver();
  return '';
}

const LOST = "UPDATE messages SET status = 'failed', error = 'The server stopped while sending. It may or may not have arrived.' WHERE status = 'sending' AND next_at <= ?";
/** Reminders that are due, and anything still waiting to go out. */
export async function tick() {
  await unit(() => { queueReminders(); });
  await deliver();
}
/** The daily scheduled job on a serverless host. */
export async function daily() {
  await unit(() => { run(LOST, Date.now() - 6e5); });
  await tidy();
  await tick();
}
export async function startWorker() {
  const safe = () => tick().catch((e) => console.error('Reminder check failed:', e));
  // A message caught mid-send by a shutdown may have gone out, so it is left for the owner to resend.
  await unit(() => { run(LOST, Date.now()); });
  safe();
  return setInterval(safe, 60000).unref();
}
