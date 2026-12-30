import { api, esc, json, kv, picker, timeLabel, dateLabel } from './common.js';

const root = document.getElementById('manage'); const salon = json('salon');
const token = /^\/manage\/([\w-]{32})$/.exec(location.pathname)?.[1];
const call = `<a href="tel:${salon.phone}">${salon.phoneLabel}</a>`;
const money = (c) => new Intl.NumberFormat(salon.currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: salon.currency, minimumFractionDigits: c % 100 ? 2 : 0 }).format(c / 100);
const showError = (e) => { root.querySelector('.err').textContent = e.message; };

function lookup() {
  root.innerHTML = `<p class="lead" style="margin:1rem 0 2rem">Enter the reference from your confirmation and the mobile number you booked with.</p><form class="formcol">
    <label class="field">Booking reference<input name="reference" required placeholder="LR7-" autocapitalize="characters" autocomplete="off" maxlength="12"></label>
    <label class="field">Mobile number<input name="phone" type="tel" required autocomplete="tel" maxlength="30"></label>
    <button class="btn">Find my booking</button><p class="err" role="alert"></p></form>`;
  root.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    try { location.href = `/manage/${(await api('lookup', 'POST', { reference: f.reference.value, phone: f.phone.value })).token}`; } catch (x) { showError(x); }
  };
}
const STATUS = { pending: 'Waiting for the salon to confirm', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled' };

let watch;
/** While the customer waits for an answer, the page updates itself when the salon replies. */
function waitForAnswer(b) {
  clearTimeout(watch);
  if (!b.request && b.status !== 'pending') return;
  watch = setTimeout(async () => {
    const now = await api(`manage/${b.token}`).catch(() => null);
    if (!now || (now.status === b.status && Boolean(now.request) === Boolean(b.request))) { waitForAnswer(b); return; }
    const moved = now.date !== b.date || now.start !== b.start;
    show(now, now.status === 'cancelled' ? (b.request?.type === 'cancel' ? 'Your appointment has been cancelled, as you asked.' : 'The salon has cancelled this appointment.') : moved ? 'The salon has moved your appointment. The new time is below.' : b.request ? 'The salon could not make that change, so your appointment stays as it was.' : now.status === 'confirmed' ? 'The salon has confirmed your appointment.' : '');
  }, 4000);
}
function show(b, message = '') {
  waitForAnswer(b);
  const r = b.request;
  root.innerHTML = `<div class="done" style="margin-top:1.5rem">${message ? `<p class="note" role="status">${message}</p>` : ''}
    ${kv([['Status', STATUS[b.status]], ['Service', b.service], ['Date', dateLabel(b.date)], ['Time', timeLabel(b.start)], ['Price', money(b.price)], ['Name', b.name], ['Reference', b.reference], ['Where', `${salon.name}\n${salon.address}`]])}
    ${r ? `<p class="note">You asked to ${r.type === 'cancel' ? 'cancel this appointment' : `move this to ${dateLabel(r.date)} at ${timeLabel(r.start_min)}`}. Your current time stays booked until we reply.</p>` : ''}
    ${b.can_change && !r ? '<div class="go"><button class="btn" id="move">Ask to reschedule</button><button class="btn plain" id="cancel">Ask to cancel</button></div>' : ''}
    ${!b.can_change && ['pending', 'confirmed'].includes(b.status) ? `<p>This appointment can no longer be changed online. Please call ${call}.</p>` : ''}
    ${b.status === 'cancelled' ? `<a class="btn" href="/book?service=${b.service_id}">Book again</a>` : ''}
    </div>${b.can_review ? '<div id="review" class="formcol" style="margin-top:3rem"></div>' : ''}`;
  root.querySelector('#move')?.addEventListener('click', () => move(b));
  root.querySelector('#cancel')?.addEventListener('click', () => cancel(b));
  if (b.can_review) review(b);
}
function ask(b, html, body) {
  clearTimeout(watch);
  root.innerHTML = `${html}<label class="field formcol" style="margin-top:1.8rem">Anything to add? <small>(optional)</small><textarea id="note" maxlength="400"></textarea></label><div class="go"><button class="btn" id="send">Send request</button><button class="btn plain" id="back">Keep my appointment</button></div><p class="err" role="alert"></p>`;
  root.querySelector('#back').onclick = () => show(b);
  const send = root.querySelector('#send');
  send.onclick = async () => {
    send.disabled = true;
    try { show(await api(`manage/${b.token}/request`, 'POST', { ...body(), note: root.querySelector('#note').value }), 'Your request has been sent to the salon.'); window.scrollTo({ top: 0, behavior: 'instant' }); } catch (e) { showError(e); send.disabled = false; }
  };
  return send;
}
function cancel(b) {
  ask(b, `<h2 style="margin:1.5rem 0 .8rem">Ask to cancel</h2><p>${esc(b.service)} on ${dateLabel(b.date)} at ${timeLabel(b.start)}. The salon will confirm the cancellation.</p>`, () => ({ type: 'cancel' }));
}
function move(b) {
  let date = null; let start = null;
  const send = ask(b, `<h2 style="margin:1.5rem 0 .8rem">Choose a new time</h2><p style="margin-bottom:1.5rem">You now have ${dateLabel(b.date)} at ${timeLabel(b.start)}. The salon will confirm the new time.</p><div id="when"></div>`, () => ({ type: 'reschedule', date, start }));
  send.disabled = true;
  picker(root.querySelector('#when'), { query: `token=${b.token}`, onChange(d, t) { date = d; start = t; send.disabled = t === null; } });
}
function review(b) {
  const el = root.querySelector('#review'); let rating = 0;
  el.innerHTML = `<h2 style="margin-bottom:.8rem">How was your visit?</h2><form><div class="rate" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => `<button type="button" aria-label="${n} out of 5" aria-pressed="false">★</button>`).join('')}</div>
    <label class="field" style="margin-top:1rem">Your review<textarea name="body" required maxlength="800"></textarea></label><label class="field">Name to show<input name="name" required maxlength="60" value="${esc(b.name)}"></label>
    <button class="btn">Send review</button><p class="hint">The salon reads every review before it appears on the website.</p><p class="err" role="alert"></p></form>`;
  const st = [...el.querySelectorAll('.rate button')];
  st.forEach((x, i) => { x.onclick = () => { rating = i + 1; st.forEach((y, j) => { y.classList.toggle('on', j <= i); y.setAttribute('aria-pressed', j === i); }); }; });
  el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    if (!rating) { showError(new Error('Please choose a star rating.')); return; }
    try { show(await api(`manage/${b.token}/review`, 'POST', { rating, body: e.target.elements.body.value, name: e.target.elements.name.value }), 'Thank you for your review.'); } catch (x) { showError(x); }
  };
}
if (token) api(`manage/${token}`).then(show).catch((e) => { lookup(); showError(e); }); else lookup();
