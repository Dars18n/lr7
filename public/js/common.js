export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const json = (id) => JSON.parse(document.getElementById(id).textContent);
export async function api(path, method = 'GET', body) {
  let res;
  try {
    res = await fetch(`/api/${path}`, {
      method, headers: { 'x-lr7': '1', ...(body && !(body instanceof Blob) ? { 'content-type': 'application/json' } : {}) },
      body: body && !(body instanceof Blob) ? JSON.stringify(body) : body,
    });
  } catch { throw Object.assign(new Error('We could not reach the salon’s website. Check your connection and try again.'), { status: 0 }); }
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(out.error || 'Something went wrong. Please try again.'), { status: res.status, code: out.code });
  return out;
}
export const timeLabel = (m) => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m % 1440 < 720 ? 'AM' : 'PM'}`;
export const dateLabel = (d, o = { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o }).format(new Date(`${d}T00:00:00Z`));
export const addDays = (d, n) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
export const addMonths = (m, n) => { const x = new Date(`${m}-01T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 7); };
const monday = (d) => addDays(d, -((new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7));
export const kv = (rows) => `<dl class="kv">${rows.filter((r) => r[1]).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>`;

/** Month calendar plus time list, shared by booking and rescheduling. `query` is "service=1" or "token=…". */
export function picker(root, { query, date = null, start = null, onChange }) {
  root.className = 'when';
  root.innerHTML = '<div class="days"></div><div class="slots" aria-live="polite"></div>';
  const [days, times] = root.children;
  let month = date?.slice(0, 7); let info; let until; let turn = 0;

  async function loadMonth(auto) {
    const mine = ++turn;
    days.setAttribute('aria-busy', 'true');
    try {
      const m = month || new Date().toISOString().slice(0, 7);
      const got = await api(`availability?${query}&month=${m}`);
      if (mine !== turn) return;
      month = m; info = got;
      // Near the end of a month, carry on into the next one so there is always a real choice of days.
      const ends = addDays(`${addMonths(m, 1)}-01`, -1);
      until = ends;
      if (m === got.today.slice(0, 7) && ends < addDays(monday(got.today), 21) && got.last > ends) {
        const more = await api(`availability?${query}&month=${addMonths(m, 1)}`);
        if (mine !== turn) return;
        Object.assign(got.days, more.days); until = addDays(monday(got.today), 34);
      }
      const first = Object.keys(got.days).sort().find((d) => d <= until && got.days[d] === 'open');
      if (auto && !first && month < got.last.slice(0, 7)) { month = addMonths(month, 1); await loadMonth(true); return; }
      if (auto && first && !date) { date = first; onChange(date, null); loadTimes(); }
      drawMonth();
    } catch (e) { if (mine === turn) { days.innerHTML = `<p class="err">${esc(e.message)}</p>`; } }
  }
  function drawMonth() {
    days.removeAttribute('aria-busy');
    const current = month === info.today.slice(0, 7);
    // Weeks that have already gone are left out.
    const first = current && monday(info.today) > `${month}-01` ? monday(info.today) : `${month}-01`;
    const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; const spills = !until.startsWith(month);
    let cells = '';
    for (let d = first; d <= until; d = addDays(d, 1)) {
      const st = info.days[d]; const label = { open: 'times available', full: 'fully booked', closed: 'closed' }[st] || 'not open for booking';
      cells += `<button type="button" data-date="${d}" class="${st || ''}" ${st === 'open' ? '' : 'disabled'} aria-pressed="${d === date}" aria-label="${dateLabel(d)}, ${label}"${d === first ? ` style="grid-column:${lead + 1}"` : ''}>${Number(d.slice(8))}${spills && d.endsWith('-01') ? `<small>${dateLabel(d, { month: 'short' })}</small>` : ''}</button>`;
    }
    days.innerHTML = `<div class="calhead"><button type="button" data-move="-1" aria-label="Previous month" ${month <= info.today.slice(0, 7) ? 'disabled' : ''}>‹</button><b aria-live="polite">${spills ? `${dateLabel(`${month}-01`, { month: 'long' })} and ${dateLabel(until, { month: 'long' })}` : dateLabel(first, { month: 'long', year: 'numeric' })}</b><button type="button" data-move="1" aria-label="Next month" ${month >= info.last.slice(0, 7) ? 'disabled' : ''}>›</button></div>
      <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((x) => `<span aria-hidden="true">${x}</span>`).join('')}${cells}</div><p class="hint">Crossed-out days are fully booked. Pale days are closed or not open for booking.</p>`;
  }
  async function loadTimes() {
    if (!date) { times.innerHTML = '<p class="hint">Choose a day to see its times.</p>'; return; }
    const asked = date;
    try {
      const { slots } = await api(`slots?${query}&date=${date}`);
      if (asked !== date) return;
      if (start !== null && !slots.some((s) => s.start === start && s.free)) { start = null; onChange(date, null); }
      const part = (label, a, b) => {
        const list = slots.filter((s) => s.start >= a && s.start < b);
        return list.length ? `<div class="part"><h3>${label}</h3><div class="times">${list.map((s) => `<button type="button" data-start="${s.start}" ${s.free ? '' : 'disabled aria-label="' + timeLabel(s.start) + ', already booked"'} aria-pressed="${s.start === start}">${timeLabel(s.start)}</button>`).join('')}</div></div>` : '';
      };
      times.innerHTML = `<p style="margin-bottom:1rem"><b>${dateLabel(date, { weekday: 'long', day: 'numeric', month: 'long' })}</b></p>${part('Morning', 0, 720) + part('Afternoon', 720, 1020) + part('Evening', 1020, 1440) || '<p class="hint">There are no times left on this day. Please choose another.</p>'}`;
    } catch (e) { times.innerHTML = `<p class="err">${esc(e.message)}</p>`; }
  }
  root.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.move) { month = addMonths(month, Number(b.dataset.move)); loadMonth(); }
    if (b.dataset.date) {
      date = b.dataset.date; start = null; onChange(date, null);
      for (const x of days.querySelectorAll('[data-date]')) x.setAttribute('aria-pressed', x === b);
      loadTimes().then(() => { if (matchMedia('(max-width:1060px)').matches) times.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    }
    if (b.dataset.start) {
      start = Number(b.dataset.start); onChange(date, start);
      for (const x of times.querySelectorAll('[data-start]')) x.setAttribute('aria-pressed', x === b);
    }
  };
  loadMonth(!date); loadTimes();
  return { refresh() { loadMonth(); loadTimes(); } };
}
