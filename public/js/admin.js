import { api, esc, timeLabel, dateLabel, addDays, addMonths } from './common.js';

const app = document.getElementById('app');
const $ = (s, r = document) => r.querySelector(s); const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const admin = (p, m, b) => api(`admin/${p}`, m, b).catch((e) => { if (e.status === 401) signIn(); throw e; });
const LABEL = { pending: 'Pending', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
let settings; let provider; let now;
const money = (c) => new Intl.NumberFormat(settings.currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: settings.currency, minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
const short = (d) => dateLabel(d, { weekday: 'short', day: 'numeric', month: 'short' });
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const mins = (v) => { const [h, m] = (v || '').split(':').map(Number); return Number.isFinite(h) ? h * 60 + m : null; };
const badge = (s) => `<span class="badge ${s}">${LABEL[s]}</span>`;
const stamp = (ms) => new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: settings.timezone }).format(ms);
const small = (url) => (url.startsWith('https://images.unsplash.com/') ? `${url}?auto=format&fit=crop&w=240&h=180&q=60` : url);
const localNow = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: settings.timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
};

function toast(msg, bad, open) {
  const t = document.createElement(open ? 'button' : 'div'); t.className = bad ? 'toast bad' : 'toast'; t.textContent = msg;
  if (open) { t.classList.add('new'); t.onclick = () => { t.remove(); openBooking(open); }; }
  $('#toasts').append(t); setTimeout(() => t.remove(), open ? 15000 : bad ? 8000 : 5000);
}
const attempt = async (fn, ok) => { try { const r = await fn(); if (ok) toast(ok); return r ?? true; } catch (e) { toast(e.message, true); return null; } };

function dialog(title, html, cls = '') {
  const d = document.createElement('dialog'); d.className = cls;
  d.innerHTML = `<div class="dhead"><h2>${title}</h2><button type="button" class="ghost" data-close>Close</button></div>${html}<p class="err" role="alert"></p>`;
  document.body.append(d); d.addEventListener('close', () => d.remove());
  d.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) d.close(); });
  d.showModal(); d.fail = (e) => { $('.err', d).textContent = e.message; };
  return d;
}
function confirmBox(title, text, yes) {
  return new Promise((done) => {
    const d = dialog(title, `<p>${text}</p><div class="row end"><button class="ghost" data-close>Go back</button><button class="main" id="yes">${yes}</button></div>`, 'small');
    let ok = false; $('#yes', d).onclick = () => { ok = true; d.close(); }; d.addEventListener('close', () => done(ok));
  });
}
/** Runs a change; if the time clashes, tells the owner why and lets them go ahead anyway. */
async function withForce(fn) {
  try { return (await fn(false)) ?? true; } catch (e) {
    if (e.code !== 'slot') throw e;
    return (await confirmBox('This time has a clash', `${esc(e.message)} You can still go ahead if you have room for it.`, 'Book it anyway')) ? (await fn(true)) ?? true : null;
  }
}

/* Sign-in */
async function signIn() {
  $$('dialog').forEach((d) => d.close());
  const { signedIn, setup, hosted } = await api('admin/session');
  if (signedIn) { start(); return; }
  app.className = 'login';
  app.innerHTML = `<form><h1>${setup ? 'Set up your dashboard' : 'Salon dashboard'}</h1>${setup ? `<p>First enter the setup code. It is not a password: it is ${hosted ? 'the code you added as <b>SETUP_CODE</b> in your host’s settings' : 'the 10 letters and numbers saved in the file <b>data\\setup-code.txt</b> in the project folder on the salon’s computer'}. Then choose your own password.</p><label>Setup code<input name="code" required autocomplete="off" autocapitalize="none" spellcheck="false"></label>` : ''}
    <label>${setup ? 'New password (at least 10 characters)' : 'Password'}<input name="password" type="password" required ${setup ? 'minlength="10" autocomplete="new-password"' : 'autocomplete="current-password"'}></label><button class="main">${setup ? 'Save and open' : 'Sign in'}</button><p class="err" role="alert"></p></form>`;
  $('form').onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements;
    try { await api('admin/session', 'POST', { code: f.code?.value, password: f.password.value }); start(); } catch (x) { $('.err').textContent = x.message; }
  };
}

const VIEWS = { overview: ['Today', overview], calendar: ['Calendar', calendar], appointments: ['Appointments', appointments], customers: ['Customers', customers], services: ['Services', services], hours: ['Hours and days off', hours], website: ['Website', website], messages: ['Messages', messages], settings: ['Settings', settingsView] };
let pulse; let pulseTimer; let fresh = 0;
async function start() {
  ({ settings, provider } = await admin('settings'));
  app.className = 'shell';
  app.innerHTML = `<header class="side"><a class="brand" href="#overview">${esc(settings.salon_name)}</a><button class="ghost navbtn" aria-expanded="false">Menu</button>
    <nav aria-label="Dashboard">${Object.entries(VIEWS).map(([k, [n]]) => `<a href="#${k}">${n}${k === 'overview' ? '<i id="wait" hidden></i>' : ''}</a>`).join('')}<a href="/" target="_blank">Open the website</a><button id="out">Sign out</button></nav></header>
    <main><div class="bar"><h1 id="title"></h1><div id="tools"></div><button class="main" id="walkin">Add walk-in</button></div><div id="view"></div></main>`;
  $('.navbtn').onclick = (e) => { const o = $('.side').classList.toggle('open'); e.target.setAttribute('aria-expanded', o); };
  $('#out').onclick = async () => { await attempt(() => api('admin/session', 'DELETE')); clearInterval(pulseTimer); signIn(); };
  $('#walkin').onclick = () => bookingForm();
  window.onhashchange = route; route();
  clearInterval(pulseTimer); pulse = null; beat(); pulseTimer = setInterval(beat, 4000);
}
async function beat() {
  let p; try { p = await admin('pulse'); } catch { return; }
  const w = $('#wait'); if (w) { w.hidden = !p.waiting; w.textContent = p.waiting; w.setAttribute('aria-label', `${p.waiting} waiting for you`); }
  document.title = `${p.waiting ? `(${p.waiting}) ` : ''}Salon dashboard`;
  if (pulse && p.last > pulse.last) {
    const text = `New booking: ${p.latest.name}, ${p.latest.service_name}, ${short(p.latest.date)} at ${timeLabel(p.latest.start_min)}`;
    fresh = p.latest.id; toast(text, false, p.latest.id); if (window.Notification?.permission === 'granted') new Notification('New booking', { body: text });
  }
  if (pulse && p.lastRequest > pulse.lastRequest) toast('A customer has asked to change a booking.');
  const changed = pulse && (p.last !== pulse.last || p.lastRequest !== pulse.lastRequest); pulse = p;
  if (changed && !$('dialog') && ['overview', 'calendar'].includes(view())) route();
}
const view = () => (VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : 'overview');
let turn = 0;
async function route() {
  const v = view(); const mine = ++turn; now = localNow();
  $('.side').classList.remove('open'); $('#title').textContent = VIEWS[v][0]; $('#tools').innerHTML = '';
  $$('nav a').forEach((a) => (a.hash === `#${v}` ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  try { await VIEWS[v][1]($('#view'), () => mine === turn); } catch (e) { if (mine === turn && $('#view')) $('#view').innerHTML = `<p class="err">${esc(e.message)}</p>`; }
}
const refresh = () => { route(); beat(); };

/* Overview */
const line = (b, withDate) => `<button class="appt ${b.id === fresh ? 'fresh' : ''}" data-open="${b.id}"><span class="t">${withDate ? `${short(b.date)}<br>` : ''}${timeLabel(b.start_min)}</span><span><b>${esc(b.name)}</b><small>${esc(b.service_name)}, ${b.duration} min</small></span>${b.request_id ? `<span class="badge ask">${b.request_type === 'cancel' ? 'Asks to cancel' : 'Asks to move'}</span>` : ''}${badge(b.status)}</button>`;
app.addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) openBooking(Number(b.dataset.open)); });
async function overview(el, live) {
  const o = await admin('overview'); if (!live()) return;
  $('#title').textContent = dateLabel(o.now.date, { weekday: 'long', day: 'numeric', month: 'long' });
  const c = o.counts; const nowNext = o.today.find((b) => b.end_min > o.now.min && ['pending', 'confirmed'].includes(b.status));
  const setup = [];
  if (!settings.owner_phone) setup.push('<a href="#settings">Add your own mobile number</a> to receive new-booking messages.');
  if (!provider.ready) setup.push('<a href="#messages">Connect WhatsApp or SMS</a>. Until then no messages are sent.');
  if (settings.preview_mode) setup.push('The website is in preview. Replace the placeholder <a href="#settings">contact details</a>, <a href="#services">prices</a> and <a href="#website">photos</a>, then turn preview off in Settings.');
  el.innerHTML = `<dl class="counts">${[['Today', c.today], ['Upcoming', c.upcoming], ['Pending', c.pending, 'pending'], ['Completed', c.completed, 'completed'], ['Cancelled', c.cancelled, 'cancelled'], ['All bookings', c.total]].map(([l, n, k]) => `<a href="#appointments" data-status="${k || ''}"><dt>${l}</dt><dd>${n}</dd></a>`).join('')}</dl>
    ${setup.length ? `<section class="setup"><details><summary>Before you open: ${setup.length} ${setup.length === 1 ? 'thing' : 'things'} to do</summary><ul>${setup.map((x) => `<li>${x}</li>`).join('')}</ul></details></section>` : ''}
    <div class="two"><section><h2>Today’s appointments</h2>${nowNext ? `<p class="soft">${nowNext.start_min <= o.now.min ? 'In the chair now' : `Next at ${timeLabel(nowNext.start_min)}`}: ${esc(nowNext.name)}</p>` : ''}<div class="list">${o.today.map((b) => line(b)).join('') || '<p class="empty">Nothing booked today.</p>'}</div></section>
    <div>${o.attention.length ? `<section><h2>Waiting for you</h2><div class="list">${o.attention.map((b) => line(b, true)).join('')}</div></section>` : ''}${o.latest.length ? `<section><h2>Latest online bookings</h2><div class="list">${o.latest.map((b) => line(b, true)).join('')}</div></section>` : ''}<section><h2>Coming up</h2><div class="list">${o.next.map((b) => line(b, true)).join('') || '<p class="empty">No appointments after today yet.</p>'}</div></section></div></div>
    ${o.unclosed ? `<p class="soft">${o.unclosed} past ${o.unclosed === 1 ? 'appointment is' : 'appointments are'} still marked confirmed. Open <a href="#appointments" data-status="confirmed">Appointments</a> to mark them completed or cancelled.</p>` : ''}`;
  $$('[data-status]', el).forEach((a) => { a.onclick = () => { filter = { status: a.dataset.status, from: '', to: '', q: '' }; }; });
}

/* One appointment */
async function openBooking(id) {
  const r = await attempt(() => admin(`bookings/${id}`)); if (!r?.booking) return;
  const b = r.booking; const act = (s, l, c = 'ghost') => `<button class="${c}" data-set="${s}">${l}</button>`;
  const d = dialog(esc(b.name), `<p>${badge(b.status)} <span class="soft">${b.reference}, ${b.source === 'online' ? 'booked online' : 'added by you'}</span></p>
    ${b.request_id ? `<div class="ask-box"><p><b>${b.request_type === 'cancel' ? 'Asks to cancel this appointment' : `Asks to move to ${dateLabel(b.request_date)} at ${timeLabel(b.request_start)}`}</b></p>${b.request_note ? `<p>“${esc(b.request_note)}”</p>` : ''}<div class="row"><button class="main" data-req="1">Approve</button><button class="ghost" data-req="0">Decline</button></div></div>` : ''}
    <dl class="info"><div><dt>Service</dt><dd>${esc(b.service_name)}</dd></div><div><dt>Price</dt><dd>${money(b.price)}</dd></div><div><dt>Date</dt><dd>${dateLabel(b.date)}</dd></div><div><dt>Time</dt><dd>${timeLabel(b.start_min)} to ${timeLabel(b.end_min)}</dd></div>
    <div><dt>Mobile</dt><dd>${b.phone ? `<a href="tel:${b.phone}">${b.phone}</a>` : 'Not given'}</dd></div><div><dt>Email</dt><dd>${esc(b.email) || 'Not given'}</dd></div>${b.notes ? `<div class="wide"><dt>Instructions</dt><dd>${esc(b.notes)}</dd></div>` : ''}</dl>
    <div class="row">${{ pending: act('confirmed', 'Confirm', 'main') + act('cancelled', 'Cancel appointment'), confirmed: act('completed', 'Mark completed', 'main') + act('cancelled', 'Cancel appointment'), completed: act('confirmed', 'Undo completed'), cancelled: act('confirmed', 'Restore appointment') }[b.status]}
    ${['pending', 'confirmed'].includes(b.status) ? '<button class="ghost" id="move">Reschedule</button>' : ''}${b.phone ? `<a class="ghost" target="_blank" rel="noopener" href="https://wa.me/${b.phone.slice(1)}?text=${encodeURIComponent(r.text)}">Write on WhatsApp</a>` : ''}<button class="ghost" id="cust">Customer history</button></div>
    ${r.messages.length ? `<h3>Messages</h3><ul class="msgs">${r.messages.map((m) => `<li>${KIND[m.kind]} <span class="soft">${MSG[m.status]}, ${stamp(m.sent_at || m.created_at)}</span></li>`).join('')}</ul>` : ''}`);
  $$('[data-set]', d).forEach((x) => { x.onclick = async () => {
    const s = x.dataset.set;
    if (s === 'cancelled' && !(await confirmBox('Cancel this appointment?', `${esc(b.name)}, ${dateLabel(b.date)} at ${timeLabel(b.start_min)}. The time becomes free for someone else.`, 'Cancel appointment'))) return;
    try { if (await withForce((force) => admin(`bookings/${id}/status`, 'POST', { status: s, force }))) { d.close(); toast(`Marked ${LABEL[s].toLowerCase()}.`); refresh(); } } catch (e) { d.fail(e); }
  }; });
  $$('[data-req]', d).forEach((x) => { x.onclick = async () => { try { await admin(`requests/${b.request_id}`, 'POST', { approve: x.dataset.req === '1' }); d.close(); toast(x.dataset.req === '1' ? 'Request approved.' : 'Request declined.'); refresh(); } catch (e) { d.fail(e); } }; });
  $('#move', d)?.addEventListener('click', () => { d.close(); moveForm(b); });
  $('#cust', d).onclick = () => { d.close(); openCustomer(b.customer_id); };
}

/** Date field, free-time buttons, and a time field for anything outside the usual grid. */
function timeFields(d, getDuration, except = 0) {
  const date = $('[name=date]', d); const time = $('[name=time]', d); const box = $('.free', d); let n = 0;
  const load = async () => {
    const mine = ++n; const dur = getDuration(); if (!dur || !date.value) { box.innerHTML = ''; return; }
    try {
      const { slots } = await admin(`slots?date=${date.value}&duration=${dur}&except=${except}`); if (mine !== n) return;
      const free = slots.filter((s) => s.free && (date.value !== now.date || s.start >= now.min - 15));
      box.innerHTML = free.length ? free.map((s) => `<button type="button" data-t="${hhmm(s.start)}">${timeLabel(s.start)}</button>`).join('') : '<p class="soft">No free times that day.</p>'; mark();
    } catch (e) { box.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  };
  const mark = () => $$('button', box).forEach((b) => b.setAttribute('aria-pressed', b.dataset.t === time.value));
  box.onclick = (e) => { if (e.target.dataset.t) { time.value = e.target.dataset.t; mark(); } };
  date.onchange = load; time.oninput = mark; load(); return load;
}
const WHEN = (date, time) => `<div class="cols"><label>Date<input type="date" name="date" required value="${date}"></label><label>Time<input type="time" name="time" required value="${time}"></label></div><div class="free" aria-label="Free times"></div>`;
function moveForm(b) {
  const d = dialog(`Move ${esc(b.name)}`, `<form><p class="soft">${esc(b.service_name)}, now ${dateLabel(b.date)} at ${timeLabel(b.start_min)}</p>${WHEN(b.date, '')}<div class="row end"><button class="main">Move appointment</button></div></form>`);
  timeFields(d, () => b.duration, b.id);
  $('form', d).onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements;
    try { if (await withForce((force) => admin(`bookings/${b.id}/reschedule`, 'POST', { date: f.date.value, start: mins(f.time.value), force }))) { d.close(); toast('Appointment moved.'); refresh(); } } catch (x) { d.fail(x); }
  };
}
async function bookingForm(date) {
  now = localNow(); const s = await attempt(() => admin('services')); if (!s) return;
  const round = Math.ceil(now.min / 5) * 5;
  const d = dialog('Add walk-in', `<form><label>Service<select name="service_id" required>${s.categories.map((c) => { const l = s.services.filter((x) => x.category_id === c.id); return l.length ? `<optgroup label="${esc(c.name)}">${l.map((x) => `<option value="${x.id}">${esc(x.name)} (${x.duration} min, ${money(x.price)})</option>`).join('')}</optgroup>` : ''; }).join('')}</select></label>
    ${WHEN(date || now.date, date && date !== now.date ? '' : hhmm(Math.min(round, 1435)))}<div class="cols"><label>Full name<input name="name" required maxlength="100"></label><label>Mobile number (optional)<input name="phone" type="tel" maxlength="30"></label></div>
    <label>Email (optional)<input name="email" type="email" maxlength="200"></label><label>Notes (optional)<textarea name="notes" maxlength="600"></textarea></label><label class="check"><input type="checkbox" name="notify"> Send the customer a confirmation</label><div class="row end"><button class="main">Add appointment</button></div></form>`);
  const f = $('form', d).elements;
  f.service_id.onchange = timeFields(d, () => s.services.find((x) => x.id === Number(f.service_id.value))?.duration);
  $('form', d).onsubmit = async (e) => {
    e.preventDefault(); const body = { service_id: Number(f.service_id.value), date: f.date.value, start: mins(f.time.value), name: f.name.value, phone: f.phone.value, email: f.email.value, notes: f.notes.value, notify: f.notify.checked };
    try { if (await withForce((force) => admin('bookings', 'POST', { ...body, force }))) { d.close(); toast('Appointment added.'); refresh(); } } catch (x) { d.fail(x); }
  };
}

/* Calendar */
const cal = { mode: null, date: null, cancelled: false };
const monday = (d) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
async function calendar(el, live) {
  cal.date ??= now.date; cal.mode ??= innerWidth < 800 ? 'day' : 'week';
  let from; let to;
  if (cal.mode === 'day') from = to = cal.date;
  else if (cal.mode === 'week') { from = monday(cal.date); to = addDays(from, 6); } else { from = monday(`${cal.date.slice(0, 7)}-01`); to = addDays(monday(addDays(`${addMonths(cal.date.slice(0, 7), 1)}-01`, -1)), 6); }
  const [{ bookings }, h] = await Promise.all([admin(`bookings?from=${from}&to=${to}`), admin('hours')]); if (!live()) return;
  const list = bookings.filter((b) => cal.cancelled || b.status !== 'cancelled');
  const title = cal.mode === 'day' ? dateLabel(cal.date) : cal.mode === 'week' ? `${dateLabel(from, { day: 'numeric', month: 'short' })} to ${dateLabel(to, { day: 'numeric', month: 'short', year: 'numeric' })}` : dateLabel(cal.date, { month: 'long', year: 'numeric' });
  el.innerHTML = `<div class="calbar"><div class="row"><button class="ghost" data-go="-1" aria-label="Previous">‹</button><button class="ghost" data-go="0">Today</button><button class="ghost" data-go="1" aria-label="Next">›</button></div><h2>${title}</h2><div class="seg" role="group" aria-label="Calendar view">${['day', 'week', 'month'].map((m) => `<button data-mode="${m}" aria-pressed="${m === cal.mode}">${m[0].toUpperCase() + m.slice(1)}</button>`).join('')}</div></div>
    <div class="legend">${['confirmed', 'pending', 'completed', 'cancelled'].map(badge).join('')}<label class="check"><input type="checkbox" id="canc" ${cal.cancelled ? 'checked' : ''}> Show cancelled</label></div>${cal.mode === 'month' ? monthGrid(from, to, list, h) : timeGrid(from, to, list, h)}`;
  $$('[data-go]', el).forEach((b) => { b.onclick = () => { const n = Number(b.dataset.go); cal.date = !n ? now.date : cal.mode === 'day' ? addDays(cal.date, n) : cal.mode === 'week' ? addDays(cal.date, 7 * n) : `${addMonths(cal.date.slice(0, 7), n)}-01`; route(); }; });
  $$('[data-mode]', el).forEach((b) => { b.onclick = () => { cal.mode = b.dataset.mode; route(); }; });
  $$('[data-day]', el).forEach((b) => { b.onclick = () => { cal.date = b.dataset.day; cal.mode = 'day'; route(); }; });
  $('#canc', el).onchange = (e) => { cal.cancelled = e.target.checked; route(); };
}
const shutBy = (d, h) => h.closures.find((c) => c.start_min === null && c.start_date <= d && c.end_date >= d);
const isShut = (d, h) => shutBy(d, h) || !h.hours[new Date(`${d}T00:00:00Z`).getUTCDay()].is_open;
function monthGrid(from, to, list, h) {
  let out = '';
  for (let d = from; d <= to; d = addDays(d, 1)) {
    const l = list.filter((b) => b.date === d);
    out += `<div class="cell ${d.slice(0, 7) !== cal.date.slice(0, 7) ? 'other' : ''} ${isShut(d, h) ? 'shut' : ''} ${d === now.date ? 'now' : ''}"><button class="num" data-day="${d}" aria-label="Open ${dateLabel(d)}, ${l.length} appointments">${Number(d.slice(8))}</button>${isShut(d, h) ? `<small>${esc(shutBy(d, h)?.reason) || 'Closed'}</small>` : ''}${l.slice(0, 3).map((b) => `<button class="chip ${b.status}" data-open="${b.id}" title="${LABEL[b.status]}"><span>${timeLabel(b.start_min).replace(':00', '')}</span> ${esc(b.name)}</button>`).join('')}${l.length ? `<button class="more" data-day="${d}">${l.length > 3 ? `${l.length - 3} more` : ''}<span class="mini">${l.length}</span></button>` : ''}</div>`;
  }
  return `<div class="month">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<div class="dow">${x}</div>`).join('')}${out}</div>`;
}
function timeGrid(from, to, list, h) {
  const PX = 1.25; const days = []; for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const open = days.map((d) => h.hours[new Date(`${d}T00:00:00Z`).getUTCDay()]).filter((x) => x.is_open);
  const top = Math.floor(Math.min(540, ...open.map((x) => x.open_min), ...list.map((b) => b.start_min)) / 60) * 60;
  const bottom = Math.ceil(Math.max(1080, ...open.map((x) => x.close_min), ...list.map((b) => b.end_min)) / 60) * 60;
  const y = (m) => (m - top) * PX; const box = (a, b, c, t = '') => (b > a ? `<div class="${c}" style="top:${y(a)}px;height:${(b - a) * PX}px">${t}</div>` : '');
  const rule = []; for (let m = top; m < bottom; m += 60) rule.push(m);
  const col = (d) => {
    const hr = h.hours[new Date(`${d}T00:00:00Z`).getUTCDay()]; const l = list.filter((b) => b.date === d);
    let off = '';
    if (isShut(d, h)) off = box(top, bottom, 'off', esc(shutBy(d, h)?.reason) || 'Closed');
    else {
      off = box(top, hr.open_min, 'off') + box(hr.close_min, bottom, 'off') + hr.breaks.map((b) => box(b.from, b.to, 'off', 'Break')).join('')
        + h.closures.filter((c) => c.start_min !== null && c.start_date <= d && c.end_date >= d).map((c) => box(Math.max(top, c.start_min), Math.min(bottom, c.end_min), 'off', esc(c.reason) || 'Blocked')).join('');
    }
    // Overlapping appointments share the width of their group.
    let group = []; let end = -1; const placed = [];
    const close = () => { const n = Math.max(0, ...group.map((g) => g.lane)) + 1; group.forEach((g) => { g.of = n; placed.push(g); }); group = []; };
    for (const b of l) {
      if (b.start_min >= end) { close(); end = -1; }
      let lane = 0; while (group.some((g) => g.lane === lane && g.b.end_min > b.start_min)) lane++;
      group.push({ b, lane }); end = Math.max(end, b.end_min);
    }
    close();
    return `<div class="daycol">${off}${placed.map(({ b, lane, of }) => `<button class="ev ${b.status} ${b.duration < 45 ? 'short' : ''} ${b.id === fresh ? 'fresh' : ''}" data-open="${b.id}" style="top:${y(b.start_min)}px;height:${Math.max(24, b.duration * PX - 2)}px;left:${(lane / of) * 100}%;width:calc(${100 / of}% - 3px)" aria-label="${timeLabel(b.start_min)}, ${esc(b.name)}, ${esc(b.service_name)}, ${LABEL[b.status]}"><b>${esc(b.name)}</b><span>${timeLabel(b.start_min)}</span><span>${esc(b.service_name)}</span></button>`).join('')}${d === now.date && now.min > top && now.min < bottom ? `<div class="nowline" style="top:${y(now.min)}px"></div>` : ''}</div>`;
  };
  return `<div class="tgwrap"><div class="tg n${days.length}"><div class="corner"></div>${days.map((d) => `<button class="dhd ${d === now.date ? 'now' : ''}" data-day="${d}">${dateLabel(d, { weekday: 'short' })} <b>${Number(d.slice(8))}</b></button>`).join('')}<div class="hrs" style="height:${y(bottom)}px">${rule.map((m) => `<span style="top:${y(m)}px">${timeLabel(m).replace(':00', '')}</span>`).join('')}</div>${days.map(col).join('')}</div></div>`;
}

/* Appointments */
let filter = { status: '', from: '', to: '', q: '' };
async function appointments(el, live) {
  el.innerHTML = `<form class="filters"><label>Search<input type="search" name="q" placeholder="Name, phone or reference" value="${esc(filter.q)}"></label><label>From<input type="date" name="from" value="${filter.from}"></label><label>To<input type="date" name="to" value="${filter.to}"></label><label>Status<select name="status"><option value="">All</option>${Object.entries(LABEL).map(([k, v]) => `<option value="${k}" ${k === filter.status ? 'selected' : ''}>${v}</option>`).join('')}</select></label><button type="button" class="ghost" id="clear">Clear</button></form><div id="rows"></div>`;
  const f = $('form', el); let n = 0; let wait;
  const load = async () => {
    const mine = ++n; for (const k of Object.keys(filter)) filter[k] = f.elements[k].value;
    try {
      const { bookings, more } = await admin(`bookings?${new URLSearchParams({ ...filter, order: filter.from ? 'asc' : 'desc' })}`); if (mine !== n || !live()) return;
      $('#rows', el).innerHTML = bookings.length ? `<p class="soft">${more ? 'The first 500 appointments. Narrow the dates to see the rest.' : `${bookings.length} ${bookings.length === 1 ? 'appointment' : 'appointments'}`}</p><div class="tablewrap"><table><thead><tr><th>Date</th><th>Time</th><th>Customer</th><th>Service</th><th>Price</th><th>Reference</th><th>Status</th></tr></thead><tbody>${bookings.map((b) => `<tr><td>${dateLabel(b.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td>${timeLabel(b.start_min)}</td><td><button class="linkish" data-open="${b.id}">${esc(b.name)}</button><small>${b.phone || ''}</small></td><td>${esc(b.service_name)}</td><td>${money(b.price)}</td><td>${b.reference}</td><td>${badge(b.status)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No appointments match.</p>';
    } catch (e) { toast(e.message, true); }
  };
  f.onsubmit = (e) => { e.preventDefault(); load(); }; f.oninput = () => { clearTimeout(wait); wait = setTimeout(load, 250); };
  $('#clear', el).onclick = () => { for (const k of Object.keys(filter)) f.elements[k].value = ''; load(); };
  await load();
}

/* Customers */
async function customers(el, live) {
  el.innerHTML = '<form class="filters"><label>Search<input type="search" name="q" placeholder="Name, phone or email"></label></form><div id="rows"></div>'; let n = 0; let wait;
  const load = async () => {
    const mine = ++n; const { customers: l } = await admin(`customers?q=${encodeURIComponent($('[name=q]', el).value)}`); if (mine !== n || !live()) return;
    $('#rows', el).innerHTML = l.length ? `<div class="tablewrap"><table><thead><tr><th>Name</th><th>Mobile</th><th>Email</th><th>Bookings</th><th>Completed</th><th>Latest</th></tr></thead><tbody>${l.map((c) => `<tr><td><button class="linkish" data-cust="${c.id}">${esc(c.name)}</button></td><td>${c.phone || ''}</td><td>${esc(c.email)}</td><td>${c.visits}</td><td>${c.completed || 0}</td><td>${c.last_date ? dateLabel(c.last_date, { day: 'numeric', month: 'short', year: 'numeric' }) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">No customers found. They are added when someone books.</p>';
    $$('[data-cust]', el).forEach((b) => { b.onclick = () => openCustomer(b.dataset.cust); });
  };
  $('form', el).onsubmit = (e) => e.preventDefault(); $('form', el).oninput = () => { clearTimeout(wait); wait = setTimeout(() => attempt(load), 250); }; await load();
}
async function openCustomer(id) {
  const r = await attempt(() => admin(`customers/${id}`)); if (!r) return; const c = r.customer;
  const tally = {}; for (const b of r.bookings) if (b.status === 'completed') tally[b.service_name] = (tally[b.service_name] || 0) + 1;
  const d = dialog(esc(c.name), `<form><div class="cols"><label>Name<input name="name" required maxlength="100" value="${esc(c.name)}"></label><label>Mobile<input name="phone" type="tel" maxlength="30" value="${esc(c.phone)}"></label></div><label>Email<input name="email" type="email" maxlength="200" value="${esc(c.email)}"></label><div class="row end"><button class="main">Save details</button></div></form>
    <h3>Services completed</h3>${Object.keys(tally).length ? `<ul>${Object.entries(tally).map(([k, v]) => `<li>${esc(k)}: ${v} ${v === 1 ? 'time' : 'times'}</li>`).join('')}</ul>` : '<p class="soft">None yet.</p>'}<h3>Appointments</h3><div class="list">${r.bookings.map((b) => line(b, true)).join('') || '<p class="soft">None yet.</p>'}</div>`);
  $('form', d).onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; try { await admin(`customers/${id}`, 'PUT', { name: f.name.value, phone: f.phone.value, email: f.email.value }); d.close(); toast('Customer saved.'); route(); } catch (x) { d.fail(x); } };
  d.addEventListener('click', (e) => { const b = e.target.closest('[data-open]'); if (b) { d.close(); openBooking(Number(b.dataset.open)); } });
}

/* Photos are resized in the browser before upload, so phone pictures are quick to load on the site. */
async function sendPhoto(file) {
  let blob = file;
  try {
    const bmp = await createImageBitmap(file); const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); blob = await new Promise((r) => { c.toBlob(r, 'image/jpeg', 0.85); }) || file;
  } catch { throw new Error('That file could not be read as a photo.'); }
  return (await admin('upload', 'POST', blob)).url;
}
const photoField = (name, url, label = 'Photo') => `<div class="photo"><img src="${esc(url ? small(url) : '')}" alt="" ${url ? '' : 'hidden'}><input type="hidden" name="${name}" value="${esc(url)}"><label>${label}<input type="file" accept="image/*" data-for="${name}"></label></div>`;
document.addEventListener('change', async (e) => {
  const i = e.target; if (!i.dataset?.for || !i.files[0]) return; const box = i.closest('.photo'); const save = i.form && $('button.main', i.form); if (save) save.disabled = true;
  const url = await attempt(() => sendPhoto(i.files[0]), 'Photo uploaded. Save to use it.'); if (save) save.disabled = false;
  if (url) { $('input[type=hidden]', box).value = url; $('img', box).src = url; $('img', box).hidden = false; }
});

/* Services */
async function services(el, live) {
  const r = await admin('services'); if (!live()) return;
  el.innerHTML = `<div class="row"><button class="main" id="add">Add service</button><button class="ghost" id="addcat">Add category</button></div>${r.categories.map((c) => { const l = r.services.filter((s) => s.category_id === c.id); return `<section><h2>${esc(c.name)}</h2>${l.length ? `<div class="list">${l.map((s) => `<div class="svcrow ${s.available ? '' : 'dim'}">${s.photo ? `<img src="${esc(small(s.photo))}" alt="" loading="lazy">` : '<i></i>'}<span><b>${esc(s.name)}</b><small>${money(s.price)}, ${s.duration} min${s.popular ? ', on the homepage' : ''}${s.available ? '' : ', unavailable'}</small></span><span class="row"><button class="ghost" data-toggle="${s.id}">${s.available ? 'Make unavailable' : 'Make available'}</button><button class="ghost" data-edit="${s.id}">Edit</button></span></div>`).join('')}</div>` : '<p class="soft">No services in this category.</p>'}</section>`; }).join('')}`;
  $('#add', el).onclick = () => serviceForm(r); $$('[data-edit]', el).forEach((b) => { b.onclick = () => serviceForm(r, r.services.find((s) => s.id === Number(b.dataset.edit))); });
  $$('[data-toggle]', el).forEach((b) => { b.onclick = async () => { const s = r.services.find((x) => x.id === Number(b.dataset.toggle)); if (await attempt(() => admin(`services/${s.id}`, 'PUT', { ...s, available: !s.available }), s.available ? 'Customers can no longer book this.' : 'Customers can book this again.')) route(); }; });
  $('#addcat', el).onclick = () => { const d = dialog('Add category', '<form><label>Name<input name="name" required maxlength="60"></label><div class="row end"><button class="main">Add</button></div></form>', 'small'); $('form', d).onsubmit = async (e) => { e.preventDefault(); try { await admin('categories', 'POST', { name: e.target.elements.name.value }); d.close(); route(); } catch (x) { d.fail(x); } }; };
}
function serviceForm(r, s) {
  const d = dialog(s ? 'Edit service' : 'Add service', `<form><label>Name<input name="name" required maxlength="100" value="${esc(s?.name)}"></label><label>Category<select name="category_id">${r.categories.map((c) => `<option value="${c.id}" ${c.id === s?.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label><label>Description<textarea name="description" required maxlength="500">${esc(s?.description)}</textarea></label>
    <div class="cols"><label>Price (${settings.currency})<input name="price" type="number" min="0" step="0.01" required value="${s ? s.price / 100 : ''}"></label><label>Duration in minutes<input name="duration" type="number" min="5" max="720" step="5" required value="${s?.duration ?? 45}"></label></div>${photoField('photo', s?.photo)}
    <label class="check"><input type="checkbox" name="available" ${!s || s.available ? 'checked' : ''}> Customers can book this</label><label class="check"><input type="checkbox" name="popular" ${s?.popular ? 'checked' : ''}> Show among popular services on the homepage (up to five)</label>
    ${s ? '<p class="soft">Appointments already booked keep their old price and length.</p>' : ''}<div class="row end">${s ? '<button type="button" class="ghost danger" id="del">Remove service</button>' : ''}<button class="main">Save</button></div></form>`);
  $('form', d).onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; try { await admin(`services${s ? `/${s.id}` : ''}`, s ? 'PUT' : 'POST', { name: f.name.value, category_id: Number(f.category_id.value), description: f.description.value, price: Math.round(Number(f.price.value) * 100), duration: Number(f.duration.value), photo: f.photo.value, available: f.available.checked, popular: f.popular.checked }); d.close(); toast('Service saved.'); route(); } catch (x) { d.fail(x); } };
  $('#del', d)?.addEventListener('click', async () => { if (await confirmBox(`Remove ${esc(s.name)}?`, 'It disappears from the website. Appointments already booked for it stay.', 'Remove service')) { if (await attempt(() => admin(`services/${s.id}`, 'DELETE'), 'Service removed.')) { d.close(); route(); } } });
}

/* Hours */
async function hours(el, live) {
  const r = await admin('hours'); if (!live()) return; const order = [1, 2, 3, 4, 5, 6, 0];
  const brk = (b = { from: 780, to: 810 }) => `<span class="brk"><input type="time" value="${hhmm(b.from)}" aria-label="Break starts"> to <input type="time" value="${hhmm(b.to)}" aria-label="Break ends"><button type="button" class="ghost" data-rm>Remove</button></span>`;
  el.innerHTML = `<section><h2>Weekly hours</h2><p class="soft">Clear the box for a weekly holiday.</p><form id="week">${order.map((i) => { const h = r.hours[i]; return `<div class="dayrow" data-d="${i}"><label class="check"><input type="checkbox" class="open" ${h.is_open ? 'checked' : ''}> ${DAYS[i]}</label><span class="oc"><input type="time" class="from" value="${hhmm(h.open_min)}" aria-label="${DAYS[i]} opens"> to <input type="time" class="to" value="${hhmm(h.close_min)}" aria-label="${DAYS[i]} closes"></span><span class="brks">${h.breaks.map(brk).join('')}</span><button type="button" class="ghost" data-brk>Add break</button></div>`; }).join('')}<div class="row"><button class="main">Save hours</button></div></form></section>
    <section><h2>Days off and blocked times</h2><form id="off"><div class="cols three"><label>From<input type="date" name="start_date" required min="${now.date}"></label><label>To (optional)<input type="date" name="end_date" min="${now.date}"></label><label>Reason (optional)<input name="reason" maxlength="100" placeholder="Public holiday"></label></div><label class="check"><input type="checkbox" name="all_day" checked> Closed all day</label><div class="cols" id="part" hidden><label>Blocked from<input type="time" name="a" value="14:00"></label><label>Until<input type="time" name="b" value="16:00"></label></div><div class="row"><button class="main">Block this time</button></div></form>
    <div class="list">${r.closures.map((c) => `<div class="svcrow"><span><b>${dateLabel(c.start_date)}${c.end_date !== c.start_date ? ` to ${dateLabel(c.end_date)}` : ''}</b><small>${c.start_min === null ? 'All day' : `${timeLabel(c.start_min)} to ${timeLabel(c.end_min)}`}${c.reason ? `, ${esc(c.reason)}` : ''}</small></span><button class="ghost" data-del="${c.id}">Remove</button></div>`).join('') || '<p class="soft">Nothing is blocked.</p>'}</div></section>
    <section><h2>Appointment slots</h2><form id="slots" class="narrow"><label>Offer a start time every<select name="slot_step">${[10, 15, 20, 30, 45, 60].map((x) => `<option value="${x}" ${x === settings.slot_step ? 'selected' : ''}>${x} minutes</option>`).join('')}</select></label><label>Appointments you can take at the same time<input name="chairs" type="number" min="1" max="50" value="${settings.chairs}" required></label><label>Shortest notice for online bookings, in minutes<input name="min_notice" type="number" min="0" max="20160" value="${settings.min_notice}" required></label><label>How many days ahead customers can book<input name="horizon_days" type="number" min="1" max="365" value="${settings.horizon_days}" required></label><div class="row"><button class="main">Save slots</button></div></form></section>`;
  $('#week', el).onclick = (e) => { if (e.target.matches('[data-brk]')) $('.brks', e.target.parentNode).insertAdjacentHTML('beforeend', brk()); if (e.target.matches('[data-rm]')) e.target.parentNode.remove(); };
  $('#week', el).onsubmit = async (e) => {
    e.preventDefault(); const out = [];
    $$('.dayrow', el).forEach((x) => { out[Number(x.dataset.d)] = { is_open: $('.open', x).checked, open_min: mins($('.from', x).value), close_min: mins($('.to', x).value) || 1440, breaks: $$('.brk', x).map((b) => { const [f, t] = $$('input', b); return { from: mins(f.value), to: mins(t.value) }; }) }; });
    await attempt(() => admin('hours', 'PUT', { hours: out }), 'Hours saved.');
  };
  const f = $('#off', el); f.elements.all_day.onchange = () => { $('#part', el).hidden = f.elements.all_day.checked; };
  f.onsubmit = async (e) => {
    e.preventDefault(); const x = f.elements;
    const res = await attempt(() => admin('closures', 'POST', { start_date: x.start_date.value, end_date: x.end_date.value, reason: x.reason.value, all_day: x.all_day.checked, start_min: mins(x.a.value), end_min: mins(x.b.value) }), 'Time blocked.');
    if (res) { if (res.affected) toast(`${res.affected} existing ${res.affected === 1 ? 'appointment falls' : 'appointments fall'} in that time and ${res.affected === 1 ? 'has' : 'have'} not been changed. Check the calendar.`, true); route(); }
  };
  $$('[data-del]', el).forEach((b) => { b.onclick = async () => { if (await attempt(() => admin(`closures/${b.dataset.del}`, 'DELETE'), 'Time opened again.')) route(); }; });
  $('#slots', el).onsubmit = (e) => { e.preventDefault(); saveSettings(Object.fromEntries(['slot_step', 'chairs', 'min_notice', 'horizon_days'].map((k) => [k, Number(e.target.elements[k].value)]))); };
}
const saveSettings = async (v) => { if (await attempt(() => admin('settings', 'PUT', v), 'Saved.')) { ({ settings, provider } = await admin('settings')); return true; } return false; };

/* Website */
async function website(el, live) {
  const r = await admin('website'); if (!live()) return; const s = settings; const facts = [0, 1, 2, 3].map((i) => s.facts[i] || { value: '', label: '' });
  el.innerHTML = `<section><h2>Homepage</h2><form id="home"><div class="cols three">${photoField('hero_photo', s.hero_photo, 'Main photo')}${photoField('about_photo', s.about_photo, 'About photo')}${photoField('closing_photo', s.closing_photo, 'Final section photo')}</div><label>About heading<input name="about_heading" required maxlength="120" value="${esc(s.about_heading)}"></label><label>About text<textarea name="about_text" rows="9" required maxlength="3000">${esc(s.about_text)}</textarea></label>
    <fieldset><legend>Facts about the salon (optional, only true ones)</legend>${facts.map((f, i) => `<div class="cols fact"><label>Number<input name="fv${i}" maxlength="12" value="${esc(f.value)}" placeholder="${i ? '' : '12'}"></label><label>What it counts<input name="fl${i}" maxlength="40" value="${esc(f.label)}" placeholder="${i ? '' : 'Years open'}"></label></div>`).join('')}</fieldset><div class="row"><button class="main">Save homepage</button></div></form></section>
    <section><h2>Gallery</h2><form id="gal"><div class="cols three">${photoField('photo', '')}<label>Category<input name="category" list="cats" required maxlength="40"></label><label>Caption<input name="caption" required maxlength="160"></label></div><datalist id="cats">${['Interior', 'Hair', 'Transformations', 'Grooming', 'Bridal', 'Skin'].map((c) => `<option value="${c}">`).join('')}</datalist><div class="row"><button class="main">Add photo</button></div></form><div class="thumbs">${r.gallery.map((g) => `<figure><img src="${esc(small(g.photo))}" alt="${esc(g.caption)}" loading="lazy"><figcaption>${esc(g.category)}</figcaption><button class="ghost" data-g="${g.id}" aria-label="Remove ${esc(g.caption)}">Remove</button></figure>`).join('')}</div></section>
    <section><h2>Reviews</h2><p class="soft">Customers can leave a review from their booking page once you mark the appointment completed. Sample reviews show only while the website is in preview.</p><div class="list">${r.reviews.map((x) => `<div class="svcrow"><span><b>${esc(x.name)}, ${x.rating} of 5</b><small>${esc(x.body)}</small></span>${x.status === 'sample' ? '<span class="badge">Sample</span>' : `<span class="row"><span class="badge">${{ waiting: 'New', published: 'On the website', hidden: 'Hidden' }[x.status]}</span><button class="ghost" data-r="${x.id}" data-s="${x.status === 'published' ? 'hidden' : 'published'}">${x.status === 'published' ? 'Hide' : 'Publish'}</button></span>`}</div>`).join('')}</div></section>
    <section><h2>Common questions</h2><div class="list">${r.faqs.map((x) => `<div class="svcrow"><span><b>${esc(x.question)}</b><small>${esc(x.answer)}</small></span><button class="ghost" data-f="${x.id}">Edit</button></div>`).join('')}</div><div class="row"><button class="ghost" id="addq">Add question</button></div></section>`;
  $('#home', el).onsubmit = (e) => { e.preventDefault(); const f = e.target.elements; saveSettings({ ...Object.fromEntries(['hero_photo', 'about_photo', 'closing_photo', 'about_heading', 'about_text'].map((k) => [k, f[k].value])), facts: [0, 1, 2, 3].map((i) => ({ value: f[`fv${i}`].value, label: f[`fl${i}`].value })).filter((x) => x.value || x.label) }); };
  $('#gal', el).onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; if (await attempt(() => admin('gallery', 'POST', { photo: f.photo.value, category: f.category.value, caption: f.caption.value }), 'Photo added.')) route(); };
  $$('[data-g]', el).forEach((b) => { b.onclick = async () => { if (await confirmBox('Remove this photo?', 'It will no longer appear in the gallery.', 'Remove photo') && await attempt(() => admin(`gallery/${b.dataset.g}`, 'DELETE'))) route(); }; });
  $$('[data-r]', el).forEach((b) => { b.onclick = async () => { if (await attempt(() => admin(`reviews/${b.dataset.r}`, 'PUT', { status: b.dataset.s }), 'Saved.')) route(); }; });
  const faq = (x) => { const d = dialog(x ? 'Edit question' : 'Add question', `<form><label>Question<input name="question" required maxlength="200" value="${esc(x?.question)}"></label><label>Answer<textarea name="answer" rows="5" required maxlength="1000">${esc(x?.answer)}</textarea></label><div class="row end">${x ? '<button type="button" class="ghost danger" id="del">Remove</button>' : ''}<button class="main">Save</button></div></form>`); $('form', d).onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; try { await admin(`faqs${x ? `/${x.id}` : ''}`, x ? 'PUT' : 'POST', { question: f.question.value, answer: f.answer.value }); d.close(); route(); } catch (y) { d.fail(y); } }; $('#del', d)?.addEventListener('click', async () => { if (await attempt(() => admin(`faqs/${x.id}`, 'DELETE'))) { d.close(); route(); } }); };
  $('#addq', el).onclick = () => faq(); $$('[data-f]', el).forEach((b) => { b.onclick = () => faq(r.faqs.find((x) => x.id === Number(b.dataset.f))); });
}

/* Messages */
const KIND = { confirmed: 'Confirmation', received: 'Booking received', reminder: 'Reminder', rescheduled: 'Appointment moved', cancelled: 'Cancellation', declined: 'Request declined', owner_new: 'New booking, to you', owner_request: 'Change request, to you' };
const MSG = { queued: 'Waiting to send', sending: 'Sending', sent: 'Sent', failed: 'Failed', not_connected: 'Not sent, no provider', no_number: 'Not sent, no number', skipped: 'Skipped' };
async function messages(el, live) {
  const r = await admin('messages'); if (!live()) return; provider = r.provider;
  el.innerHTML = `<section class="${r.provider.ready ? '' : 'setup'}"><h2>${r.provider.ready ? 'Messages are on' : 'Messages are not being sent'}</h2><p>${r.provider.ready ? `Connected through ${esc(r.provider.name)}.` : `${esc(r.provider.reason)} Everything below was prepared but not delivered. The README in the project folder explains how to connect Twilio or WhatsApp. Until then, open an appointment and use “Write on WhatsApp”.`}</p></section>
    <div class="list">${r.messages.map((m) => `<details class="msg"><summary><span><b>${KIND[m.kind]}</b><small>${esc(m.name)} ${m.reference || ''}, ${stamp(m.sent_at || m.created_at)}</small></span><span class="badge ${m.status === 'sent' ? 'confirmed' : m.status === 'failed' ? 'cancelled' : ''}">${MSG[m.status]}</span></summary>${m.error ? `<p class="soft">${esc(m.error)}</p>` : ''}<p class="soft">To ${m.phone || 'nobody'}</p><pre>${esc(m.body)}</pre>${r.provider.ready && ['failed', 'not_connected'].includes(m.status) && m.phone ? `<button class="ghost" data-m="${m.id}">Send now</button>` : ''}</details>`).join('') || '<p class="empty">Messages appear here when someone books.</p>'}</div>`;
  $$('[data-m]', el).forEach((b) => { b.onclick = async () => { if (await attempt(() => admin(`messages/${b.dataset.m}/resend`, 'POST', {}), 'Sending.')) setTimeout(route, 1500); }; });
}

/* Settings */
async function settingsView(el) {
  ({ settings, provider } = await admin('settings')); const s = settings; const inp = (k, l, x = '') => `<label>${l}<input name="${k}" value="${esc(s[k])}" ${x}></label>`;
  el.innerHTML = `<form id="set" class="narrow"><section><h2>Salon details</h2>${inp('salon_name', 'Salon name', 'required')}${inp('tagline', 'Short line under the name')}<label>Address<textarea name="address_lines" required>${esc(s.address_lines)}</textarea></label>${inp('maps_query', 'Address to look up on Google Maps', 'required')}<div class="cols">${inp('phone', 'Phone', 'type="tel" required')}${inp('whatsapp', 'WhatsApp number', 'type="tel" required')}</div>${inp('email', 'Email', 'type="email"')}${inp('instagram', 'Instagram link', 'type="url"')}</section>
    <section><h2>Region</h2><div class="cols three"><label>Time zone<input name="timezone" list="tz" required value="${esc(s.timezone)}"></label>${inp('currency', 'Currency code', 'required maxlength="3"')}${inp('country_code', 'Country code for phone numbers', 'required maxlength="4"')}</div><datalist id="tz">${Intl.supportedValuesOf('timeZone').map((t) => `<option value="${t}">`).join('')}</datalist></section>
    <section><h2>Bookings and messages</h2>${inp('owner_phone', 'Your mobile number, for new-booking messages', 'type="tel"')}<label>Remind customers this many hours before (separate with commas)<input name="reminder_hours" value="${s.reminder_hours.join(', ')}"></label><label class="check"><input type="checkbox" name="auto_confirm" ${s.auto_confirm ? 'checked' : ''}> Confirm online bookings straight away. Clear this to approve each one yourself.</label></section>
    <section><h2>Preview</h2><label class="check"><input type="checkbox" name="preview_mode" ${s.preview_mode ? 'checked' : ''}> The website is a preview. Shows a notice and sample reviews, and asks search engines to stay away.</label></section><div class="row"><button class="main">Save settings</button><button type="button" class="ghost" id="desk">Turn on desktop alerts</button></div></form>
    <section class="narrow"><h2>Change password</h2><form id="pw"><label>Current password<input type="password" name="current" required autocomplete="current-password"></label><label>New password (at least 10 characters)<input type="password" name="password" required minlength="10" autocomplete="new-password"></label><div class="row"><button class="ghost">Change password</button></div></form></section>`;
  $('#set', el).onsubmit = async (e) => {
    e.preventDefault(); const f = e.target.elements; const v = { auto_confirm: f.auto_confirm.checked, preview_mode: f.preview_mode.checked, reminder_hours: f.reminder_hours.value.split(',').map((x) => x.trim()).filter(Boolean).map(Number) };
    for (const k of ['salon_name', 'tagline', 'address_lines', 'maps_query', 'phone', 'whatsapp', 'email', 'instagram', 'timezone', 'currency', 'country_code', 'owner_phone']) v[k] = f[k].value;
    if (s.preview_mode && !v.preview_mode && !(await confirmBox('Turn preview off?', 'Do this once the address, phone, prices and photos are really yours. Search engines will be able to list the website.', 'Turn preview off'))) return;
    if (await saveSettings(v)) route();
  };
  $('#pw', el).onsubmit = async (e) => { e.preventDefault(); const f = e.target.elements; if (await attempt(() => admin('password', 'POST', { current: f.current.value, password: f.password.value }), 'Password changed.')) e.target.reset(); };
  $('#desk', el).onclick = async () => { const p = await window.Notification?.requestPermission(); toast(p === 'granted' ? 'You will see an alert when someone books, while the dashboard is open.' : 'Alerts are blocked in this browser.', p !== 'granted'); };
}
signIn().catch((e) => { app.textContent = e.message; });
