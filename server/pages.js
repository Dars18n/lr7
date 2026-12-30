import { all, getSettings } from './db.js';
import { nextOpening } from './booking.js';
import { publicUrl } from './notify.js';
import { timeLabel, dateLabel, localNow } from './time.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const data = (id, v) => `<script type="application/json" id="${id}">${JSON.stringify(v).replace(/</g, '\\u003c')}</script>`;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const money = (cents, currency) => new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
  style: 'currency', currency, minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2,
}).format(cents / 100);
const length = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ''}`);
const phoneLabel = (p) => (/^\+1\d{10}$/.test(p) ? `+1 (${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8)}`
  : /^\+91\d{10}$/.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p);

function img(url, alt, { ratio, sizes = '100vw', eager = false, cls = '' } = {}) {
  if (!url) return `<div class="nophoto ${cls}" role="img" aria-label="${esc(alt)}"></div>`;
  const stock = url.startsWith('https://images.unsplash.com/');
  const at = (w) => `${url}?auto=format&fit=crop&q=72&w=${w}${ratio ? `&h=${Math.round(w / ratio)}` : ''}`;
  const src = stock ? `src="${esc(at(900))}" srcset="${[480, 900, 1500].map((w) => `${esc(at(w))} ${w}w`).join(', ')}" sizes="${sizes}"` : `src="${esc(url)}"`;
  return `<img class="${cls}" ${src} alt="${esc(alt)}" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">`;
}

const LOGO = `<svg width="40" height="40" viewBox="0 0 36 36" fill="none" aria-hidden="true"><rect width="36" height="36" rx="3" fill="#273320"/><path d="M10 10V25H16.5" stroke="#FAF9F3" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/><path d="M18.5 10H26L21 25" stroke="#B89B5E" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const FONTS = '<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:ital,wght@0,500;0,600;1,500&family=Lato:wght@400;700&display=swap">';
const ICON = `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(LOGO.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '))}">`;

/** Days with the same hours are joined: "Tuesday to Friday". Weeks start on Monday. */
function hoursRows() {
  const rows = all('SELECT * FROM hours ORDER BY weekday');
  const label = (h) => (h.is_open ? `${timeLabel(h.open_min)} to ${timeLabel(h.close_min)}` : 'Closed');
  const out = [];
  for (const d of [1, 2, 3, 4, 5, 6, 0]) {
    const l = label(rows[d]); const last = out.at(-1);
    if (last?.label === l) last.to = d; else out.push({ from: d, to: d, label: l });
  }
  return out.map((r) => [r.from === r.to ? DAYS[r.from] : `${DAYS[r.from]} to ${DAYS[r.to]}`, r.label]);
}
const hoursTable = () => `<table class="hours"><tbody>${hoursRows().map(([d, l]) => `<tr><th scope="row">${d}</th><td>${l}</td></tr>`).join('')}</tbody></table>`;
const mapsLink = (s) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.maps_query)}`;
const wa = (s) => `https://wa.me/${s.whatsapp.slice(1)}?text=${encodeURIComponent(`Hello ${s.salon_name}, I have a question.`)}`;
const addressHtml = (s) => esc(s.address_lines).replace(/\n/g, '<br>');

function layout({ title, desc, path = '/', body, scripts = [], s = getSettings(), noindex = false }) {
  const link = (href, label) => `<a href="${href}"${href === path ? ' aria-current="page"' : ''}>${label}</a>`;
  const nav = [['/', 'Home'], ['/#about', 'About Us'], ['/services', 'Services'], ['/gallery', 'Gallery'], ['/contact', 'Contact']].map((x) => link(...x)).join('');
  const ld = s.preview_mode ? '' : `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org', '@type': 'HairSalon', name: s.salon_name, telephone: s.phone, url: publicUrl(), address: s.address_lines.replace(/\n/g, ', '), image: s.hero_photo.startsWith('/') ? publicUrl() + s.hero_photo : s.hero_photo,
  }).replace(/</g, '\\u003c')}</script>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta name="theme-color" content="#273320">
${s.preview_mode || noindex ? '<meta name="robots" content="noindex">' : ''}${ICON}${FONTS}<link rel="stylesheet" href="/css/site.css">${ld}</head><body>
<a class="skip" href="#main">Skip to content</a>
${s.preview_mode ? '<p class="preview">Preview. The photos, prices, reviews and contact details are placeholders until the salon confirms them.</p>' : ''}
<header class="top"><div class="wrap">
<a class="brand" href="/">${LOGO}<span><b>${esc(s.salon_name)}</b><small>${esc(s.tagline)}</small></span></a>
<nav id="nav" aria-label="Main">${nav}</nav>
<a class="btn small" href="/book">Book<span class="wide">&nbsp;Appointment</span></a>
<button class="menu" type="button" aria-expanded="false" aria-controls="nav">Menu</button>
</div></header>
<main id="main">${body}</main>
<footer class="foot"><div class="wrap">
<div><p class="footname">${esc(s.salon_name)}</p><p>${addressHtml(s)}</p><p><a href="${esc(mapsLink(s))}" target="_blank" rel="noopener">Open in Google Maps</a></p></div>
<div><h2>Talk to us</h2><p><a href="tel:${s.phone}">${phoneLabel(s.phone)}</a></p><p><a href="${esc(wa(s))}" target="_blank" rel="noopener">WhatsApp</a></p>${s.instagram ? `<p><a href="${esc(s.instagram)}" target="_blank" rel="noopener">Instagram</a></p>` : ''}${s.email ? `<p><a href="mailto:${esc(s.email)}">${esc(s.email)}</a></p>` : ''}</div>
<div><h2>Opening hours</h2>${hoursTable()}</div>
<div><h2>Appointments</h2><p><a href="/book">Book a visit</a></p><p><a href="/manage">Manage a booking</a></p><p><a href="/contact#questions">Common questions</a></p></div>
</div><p class="wrap legal">© ${localNow(s.timezone).date.slice(0, 4)} ${esc(s.salon_name)}</p></footer>
<script src="/js/site.js" defer></script>${scripts.map((x) => `<script src="/js/${x}" type="module"></script>`).join('')}</body></html>`;
}

const serviceRows = (extra = '') => all(`SELECT s.*, c.name AS category FROM services s JOIN categories c ON c.id = s.category_id WHERE s.archived = 0 ${extra} ORDER BY c.position, s.id`);
const stars = (n) => `<span class="stars" role="img" aria-label="${n} out of 5 stars">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;

export function home() {
  const s = getSettings();
  const popular = serviceRows('AND s.popular = 1 AND s.available = 1').slice(0, 5);
  const [lead, ...rest] = popular;
  const next = lead && nextOpening(lead.duration);
  const today = localNow(s.timezone).date;
  const nextText = next && `${next.date === today ? 'today' : dateLabel(next.date, { weekday: 'long', day: 'numeric', month: 'long' })} at ${timeLabel(next.start)}`;
  const shots = all('SELECT * FROM gallery ORDER BY position, id LIMIT 5');
  const reviews = all(`SELECT * FROM reviews WHERE status = 'published' ORDER BY id DESC LIMIT 3`);
  const shown = reviews.length ? reviews : s.preview_mode ? all("SELECT * FROM reviews WHERE status = 'sample' LIMIT 3") : [];
  const real = all("SELECT rating FROM reviews WHERE status = 'published'");
  const avg = real.length >= 5 ? (real.reduce((a, r) => a + r.rating, 0) / real.length).toFixed(1) : null;
  const meta = (x) => `<p class="meta"><span>${money(x.price, s.currency)}</span><span>About ${length(x.duration)}</span></p>`;
  const why = [
    ['Experienced professionals', 'Your stylist talks the plan through with you, does the work, and shows you how to keep it up at home.'],
    ['Quality products', 'We choose products for your hair and skin, and we are happy to tell you exactly what we are using.'],
    ['Personalised services', 'No two appointments are the same. Yours follows your hair, your skin and your routine.'],
    ['A hygienic environment', 'Tools are cleaned and stations are reset between guests, with fresh towels every time.'],
    ['A comfortable atmosphere', 'Good light, a proper chair, and as much or as little conversation as you like.'],
    ['Convenient booking', 'See the real free times and take one yourself, at any hour. There is no need to call.'],
  ];
  return layout({
    s, title: `${s.salon_name} | Your Style. Your Confidence. Our Expertise.`,
    desc: 'Discover personalised beauty and grooming experiences designed around you. Book your appointment online.',
    body: `
<section class="hero"><div class="copy">
<h1><span>Your Style.</span> <span>Your Confidence.</span> <span>Our Expertise.</span></h1>
<p class="lead">Discover personalised beauty and grooming experiences designed around you.</p>
<p class="acts"><a class="btn" href="/book">Book Your Appointment</a><a class="link" href="/services">Explore Our Services</a></p>
${nextText ? `<p class="next">Next free ${esc(lead.name)}: <a href="/book?service=${lead.id}&date=${next.date}">${nextText}</a></p>` : ''}
</div><div class="shot">${img(s.hero_photo, 'A stylist blow-drying a guest’s hair beside a bright window', { eager: true, sizes: '(max-width: 860px) 100vw, 58vw' })}</div></section>

<section class="about wrap" id="about">
<div class="pic">${img(s.about_photo, 'A stylist washing a guest’s hair at the basin', { ratio: 0.8, sizes: '(max-width: 860px) 100vw, 40vw' })}</div>
<div><h2>${esc(s.about_heading)}</h2>${s.about_text.split(/\n{2,}/).map((p) => `<p>${esc(p)}</p>`).join('')}
${s.facts.length ? `<dl class="facts">${s.facts.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>` : ''}</div></section>

${lead ? `<section class="popular"><div class="wrap">
<div class="head"><h2>What guests book most</h2><a class="link" href="/services">See all services</a></div>
<div class="menuwrap"><article class="leadsvc">${img(lead.photo, lead.name, { ratio: 1.15, sizes: '(max-width: 860px) 100vw, 50vw' })}
<h3>${esc(lead.name)}</h3><p>${esc(lead.description)}</p>${meta(lead)}<a class="btn" href="/book?service=${lead.id}" aria-label="Book ${esc(lead.name)} now">Book Now</a></article>
<div class="others">${rest.map((x) => `<article>${img(x.photo, x.name, { ratio: 0.85, sizes: '160px' })}<div><h3>${esc(x.name)}</h3><p>${esc(x.description)}</p>${meta(x)}<a class="link" href="/book?service=${x.id}" aria-label="Book ${esc(x.name)} now">Book Now</a></div></article>`).join('')}</div></div>
</div></section>` : ''}

<section class="why wrap"><h2>Why guests choose ${esc(s.salon_name.split(' ')[0])}</h2>
<dl>${why.map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}</dl></section>

${shots.length ? `<section class="gal"><div class="wrap head"><h2>From the salon floor</h2><a class="link" href="/gallery">Open the gallery</a></div>
<div class="strip">${shots.map((g) => `<figure>${img(g.photo, g.caption, { sizes: '(max-width: 860px) 70vw, 30vw' })}</figure>`).join('')}</div></section>` : ''}

${shown.length ? `<section class="reviews"><div class="wrap"><h2>What guests say</h2>${avg ? `<p class="avg">${avg} out of 5, from ${real.length} guests who booked here</p>` : ''}
<div class="quotes">${shown.map((r) => `<blockquote>${r.status === 'sample' ? '<span class="tag">Sample review</span>' : stars(r.rating)}<p>${esc(r.body)}</p><footer>${esc(r.name)}${r.service ? `<span>${esc(r.service)}</span>` : ''}</footer></blockquote>`).join('')}</div></div></section>` : ''}

<section class="closing"><div class="shot">${img(s.closing_photo, 'A bright salon floor with plants between the styling chairs', { sizes: '(max-width: 860px) 100vw, 50vw' })}</div>
<div class="copy"><h2>It’s Time to Treat Yourself.</h2><p>Pick a service, pick a time, and it is yours. You will have a reference number before you put your phone down.</p><a class="btn light" href="/book">Book Your Appointment</a></div></section>`,
  });
}

export function services() {
  const s = getSettings();
  const groups = Object.entries(Object.groupBy(serviceRows(), (x) => x.category));
  const slug = (n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return layout({
    s, path: '/services', title: `Services and prices | ${s.salon_name}`, desc: 'Haircuts, colour, treatments, facials, grooming and bridal services, with prices and durations.',
    body: `<div class="wrap pagehead"><h1>Services and prices</h1><p class="lead">Durations are approximate. If you have very long or thick hair, mention it when you book and we will plan the time around it.</p></div>
<nav class="cats" aria-label="Service categories"><div class="wrap">${groups.map(([n]) => `<a href="#${slug(n)}">${esc(n)}</a>`).join('')}</div></nav>
<div class="wrap">${groups.map(([n, list]) => `<section class="group" id="${slug(n)}"><h2>${esc(n)}</h2><div class="rows">${list.map((x) => `
<article class="svc${x.available ? '' : ' off'}">${img(x.photo, x.name, { ratio: 1.25, sizes: '(max-width: 620px) 100vw, 260px' })}<div class="what"><h3>${esc(x.name)}</h3><p>${esc(x.description)}</p></div>
<div class="buy"><p class="price">${money(x.price, s.currency)}</p><p>${length(x.duration)}</p>${x.available ? `<a class="btn small" href="/book?service=${x.id}" aria-label="Book appointment: ${esc(x.name)}">Book Appointment</a>` : '<p class="tag">Not available right now</p>'}</div></article>`).join('')}</div></section>`).join('')}</div>`,
  });
}

export function gallery() {
  const s = getSettings();
  const shots = all('SELECT * FROM gallery ORDER BY position, id');
  const cats = [...new Set(shots.map((g) => g.category))];
  return layout({
    s, path: '/gallery', title: `Gallery | ${s.salon_name}`, desc: 'The salon, our hairstyles, grooming and bridal work.',
    body: `<div class="wrap pagehead"><h1>Gallery</h1>${cats.length > 1 ? `<div class="filter" role="group" aria-label="Show">${['All', ...cats].map((c, i) => `<button type="button" data-cat="${i ? esc(c) : ''}" aria-pressed="${!i}">${esc(c)}</button>`).join('')}</div>` : ''}</div>
<div class="wrap masonry">${shots.map((g) => `<figure data-cat="${esc(g.category)}">${img(g.photo, g.caption, { sizes: '(max-width: 620px) 100vw, 33vw' })}<figcaption>${esc(g.caption)}</figcaption></figure>`).join('')}</div>
<div class="wrap pageend"><p>Seen something you would like?</p><a class="btn" href="/book">Book Your Appointment</a></div>`,
  });
}

export function contact() {
  const s = getSettings();
  const faqs = all('SELECT * FROM faqs ORDER BY position, id');
  return layout({
    s, path: '/contact', title: `Contact | ${s.salon_name}`, desc: 'Address, opening hours, phone, WhatsApp and common questions.',
    body: `<div class="wrap pagehead"><h1>Contact us</h1></div>
<div class="wrap reach"><div class="ways">
<a href="tel:${s.phone}"><span>Call</span><b>${phoneLabel(s.phone)}</b></a>
<a href="${esc(wa(s))}" target="_blank" rel="noopener"><span>WhatsApp</span><b>Send us a message</b></a>
${s.instagram ? `<a href="${esc(s.instagram)}" target="_blank" rel="noopener"><span>Instagram</span><b>@${esc(s.instagram.replace(/\/$/, '').split('/').pop())}</b></a>` : ''}
${s.email ? `<a href="mailto:${esc(s.email)}"><span>Email</span><b>${esc(s.email)}</b></a>` : ''}
</div><div><h2>Opening hours</h2>${hoursTable()}</div></div>
<div class="wrap place"><iframe title="Map showing ${esc(s.salon_name)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://www.google.com/maps?q=${encodeURIComponent(s.maps_query)}&amp;output=embed"></iframe>
<div><h2>Find us</h2><p>${addressHtml(s)}</p><a class="link" href="${esc(mapsLink(s))}" target="_blank" rel="noopener">Open in Google Maps</a></div></div>
${faqs.length ? `<section class="wrap faq" id="questions"><h2>Common questions</h2><div>${faqs.map((f) => `<details><summary>${esc(f.question)}</summary><p>${esc(f.answer)}</p></details>`).join('')}</div></section>` : ''}`,
  });
}

export function book() {
  const s = getSettings();
  const list = serviceRows('AND s.available = 1').map((x) => ({ id: x.id, name: x.name, category: x.category, duration: x.duration, length: length(x.duration), price: money(x.price, s.currency), description: x.description }));
  return layout({
    s, path: '/book', title: `Book an appointment | ${s.salon_name}`, desc: 'Choose a service, a day and a time. Your booking is confirmed online.', scripts: ['book.js'],
    body: `<div class="wrap booking"><h1>Book your appointment</h1><ol class="steps" id="steps"></ol><div class="bookgrid"><div id="panel" tabindex="-1"><noscript>Online booking needs JavaScript. Please call us on ${phoneLabel(s.phone)}.</noscript></div><aside id="summary" aria-live="polite"></aside></div></div>
${data('services', list)}${data('salon', { name: s.salon_name, address: s.address_lines, phone: s.phone, phoneLabel: phoneLabel(s.phone), auto: s.auto_confirm, tz: s.timezone })}`,
  });
}

export function manage() {
  const s = getSettings();
  return layout({
    s, path: '/manage', noindex: true, title: `Manage a booking | ${s.salon_name}`, desc: 'View your appointment, or ask to move or cancel it.', scripts: ['manage.js'],
    body: `<div class="wrap booking"><h1>Manage a booking</h1><div id="manage"></div></div>${data('salon', { name: s.salon_name, phone: s.phone, phoneLabel: phoneLabel(s.phone), currency: s.currency, address: s.address_lines })}`,
  });
}

export const notFound = () => layout({ noindex: true, title: 'Page not found', desc: '', path: '', body: '<div class="wrap pagehead"><h1>We could not find that page</h1><p class="lead">It may have moved. The links above will get you back on track.</p><p><a class="btn" href="/">Go to the homepage</a></p></div>' });

export const admin = () => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Salon dashboard</title>${ICON}${FONTS}<link rel="stylesheet" href="/css/admin.css"></head><body><div id="app"></div><div id="toasts" role="status" aria-live="polite"></div><script src="/js/admin.js" type="module"></script></body></html>`;
