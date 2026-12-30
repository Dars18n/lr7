import { api, esc, json, kv, picker, timeLabel, dateLabel } from './common.js';

const services = json('services'); const salon = json('salon');
const panel = document.getElementById('panel'); const side = document.getElementById('summary'); const steps = document.getElementById('steps');
const q = new URLSearchParams(location.search);
const state = {
  step: 0, service: services.find((s) => s.id === Number(q.get('service'))) || null,
  date: /^\d{4}-\d{2}-\d{2}$/.test(q.get('date') || '') ? q.get('date') : null, start: null,
  name: '', phone: '', email: '', notes: '',
};
const NAMES = ['Service', 'Date and time', 'Your details', 'Summary'];
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: salon.tz });
if (state.date && state.date < today()) state.date = null;
if (state.service) state.step = 1; else state.date = null;

function go(step, focus = true) {
  state.step = step; draw();
  if (focus) { panel.focus({ preventScroll: true }); document.querySelector('.booking').scrollIntoView({ block: 'start', behavior: 'instant' }); }
}
function drawSide() {
  const s = state.service;
  side.hidden = state.step === 3 || !s;
  side.innerHTML = s ? `<h2>Your visit</h2>${kv([['Service', s.name], ['Price', s.price], ['Takes about', s.length], ['Date', state.date && dateLabel(state.date)], ['Time', state.start !== null && timeLabel(state.start)]])}` : '';
}
const next = (label, disabled) => `<div class="go"><button class="btn" id="next" ${disabled ? 'disabled' : ''}>${label}</button></div><p class="err" id="err" role="alert"></p>`;

function draw() {
  steps.innerHTML = NAMES.map((n, i) => `<li ${i === state.step ? 'aria-current="step"' : ''}>${i < state.step ? `<button type="button" data-step="${i}">${i + 1}. ${n}</button>` : `<span>${i + 1}. ${n}</span>`}</li>`).join('');
  drawSide();
  [drawServices, drawTimes, drawDetails, drawReview][state.step]();
}
steps.onclick = (e) => { const b = e.target.closest('[data-step]'); if (b) go(Number(b.dataset.step)); };

function drawServices() {
  if (!services.length) { panel.innerHTML = `<p>Online booking is paused at the moment. Please call us on <a href="tel:${salon.phone}">${salon.phoneLabel}</a>.</p>`; return; }
  const groups = Map.groupBy(services, (s) => s.category);
  panel.innerHTML = `<h2>Choose a service</h2>${[...groups].map(([c, list]) => `<fieldset><legend>${esc(c)}</legend>${list.map((s) => `<label class="pick"><input type="radio" name="service" value="${s.id}" ${state.service?.id === s.id ? 'checked' : ''}><span><b>${esc(s.name)}</b><small>${esc(s.description)}</small></span><span class="cost">${s.price}<small>${s.length}</small></span></label>`).join('')}</fieldset>`).join('')}`;
  const pick = (id) => { const s = services.find((x) => x.id === Number(id)); if (state.service !== s) { state.service = s; state.start = null; } };
  // Arrow keys move between radios, so only a click or Enter moves on.
  panel.querySelectorAll('.pick').forEach((l) => {
    const input = l.querySelector('input');
    input.onchange = () => { pick(input.value); drawSide(); };
    l.onclick = (e) => { if (e.detail && e.target !== input) { e.preventDefault(); pick(input.value); go(1); } else if (e.detail) { pick(input.value); go(1); } };
    input.onkeydown = (e) => { if (e.key === 'Enter') { pick(input.value); go(1); } };
  });
}
function drawTimes() {
  panel.innerHTML = `<h2>Choose a day and time</h2><div id="when"></div>${next('Continue', state.start === null)}`;
  const btn = document.getElementById('next');
  picker(document.getElementById('when'), {
    query: `service=${state.service.id}`, date: state.date, start: state.start,
    onChange(d, t) { state.date = d; state.start = t; btn.disabled = t === null; drawSide(); },
  });
  if (state.message) { document.getElementById('err').textContent = state.message; state.message = ''; }
  btn.onclick = () => go(2);
}
function drawDetails() {
  panel.innerHTML = `<h2>Your details</h2><form class="formcol" id="f">
    <label class="field">Full name<input name="name" autocomplete="name" required maxlength="100" value="${esc(state.name)}"></label>
    <label class="field">Mobile number<input name="phone" type="tel" autocomplete="tel" required maxlength="30" value="${esc(state.phone)}"><small>We use this for your confirmation and reminders.</small></label>
    <label class="field">Email address <small>(optional)</small><input name="email" type="email" autocomplete="email" maxlength="200" value="${esc(state.email)}"></label>
    <label class="field">Additional instructions <small>(optional)</small><textarea name="notes" maxlength="600">${esc(state.notes)}</textarea><small>Allergies, hair length, or anything you would like us to know.</small></label>
    ${next('Continue')}</form>`;
  const f = document.getElementById('f');
  f.oninput = () => { for (const k of ['name', 'phone', 'email', 'notes']) state[k] = f.elements[k].value; };
  f.onsubmit = (e) => {
    e.preventDefault(); f.oninput();
    if (!state.name.trim()) { document.getElementById('err').textContent = 'Please enter your name.'; f.elements.name.focus(); return; }
    if (state.phone.replace(/\D/g, '').length < 7 || !/^[+\d\s().-]+$/.test(state.phone.trim())) { document.getElementById('err').textContent = 'Please enter a valid mobile number.'; f.elements.phone.focus(); return; }
    go(3);
  };
}
function drawReview() {
  const s = state.service;
  panel.innerHTML = `<h2>Check your booking</h2>${kv([['Service', s.name], ['Date', dateLabel(state.date)], ['Time', `${timeLabel(state.start)}, for about ${s.length}`], ['Price', s.price], ['Name', state.name], ['Mobile number', state.phone], ['Email', state.email], ['Instructions', state.notes]])}
    <p class="note">You pay at the salon. If your plans change, you can ask to move or cancel online.</p>${next('Confirm Appointment')}`;
  const btn = document.getElementById('next');
  btn.onclick = async () => {
    btn.disabled = true; btn.textContent = 'Booking…'; document.getElementById('err').textContent = '';
    try {
      drawDone(await api('bookings', 'POST', { service_id: s.id, date: state.date, start: state.start, name: state.name, phone: state.phone, email: state.email, notes: state.notes }));
    } catch (e) {
      if (e.code === 'slot') { state.start = null; state.message = `${e.message} Please choose another.`; go(1); return; }
      document.getElementById('err').textContent = e.message; btn.disabled = false; btn.textContent = 'Confirm Appointment';
    }
  };
}
function drawDone(b) {
  const sure = b.status === 'confirmed';
  steps.remove(); side.remove();
  document.querySelector('.booking h1').textContent = sure ? 'Your appointment is confirmed' : 'We have your booking';
  panel.innerHTML = `<div class="done"><p class="lead">${sure ? `Thank you, ${esc(b.name)}. We look forward to seeing you.` : `Thank you, ${esc(b.name)}. The time is held for you, and we will confirm it shortly.`}</p>
    <div class="ref"><span>Booking reference</span><b>${b.reference}</b></div>
    ${kv([['Service', b.service], ['Date', dateLabel(b.date)], ['Time', timeLabel(b.start)], ['Price', state.service.price], ['Where', `${salon.name}\n${salon.address}`]])}
    <p>Keep your reference number. You will need it with your mobile number to change this booking.</p>
    <div class="go"><a class="btn" href="/manage/${b.token}">View or change this booking</a><a class="btn plain" href="/">Back to the homepage</a></div></div>`;
  panel.focus({ preventScroll: true }); window.scrollTo({ top: 0, behavior: 'instant' });
}
draw();
