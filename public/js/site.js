const menu = document.querySelector('.menu');
const nav = document.getElementById('nav');
const toggle = (open) => { nav.classList.toggle('open', open); menu.setAttribute('aria-expanded', open); menu.textContent = open ? 'Close' : 'Menu'; };
menu.addEventListener('click', () => toggle(!nav.classList.contains('open')));
nav.addEventListener('click', (e) => { if (e.target.closest('a')) toggle(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && nav.classList.contains('open')) { toggle(false); menu.focus(); } });
document.querySelector('.filter')?.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  for (const x of b.parentNode.children) x.setAttribute('aria-pressed', x === b);
  for (const f of document.querySelectorAll('.masonry figure')) f.hidden = Boolean(b.dataset.cat) && f.dataset.cat !== b.dataset.cat;
});
