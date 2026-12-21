// The front page shows one section at a time, chosen by the address after #. Hidden sections keep their state.
const pages = Array.from(document.querySelectorAll('section[data-page]'));
const links = Array.from(document.querySelectorAll('.tabs a'));

function show() {
  const wanted = location.hash.slice(1);
  const name = pages.some((p) => p.dataset.page === wanted) ? wanted : 'coins';
  for (const p of pages) p.hidden = p.dataset.page !== name;
  for (const a of links) a.hash === '#' + name ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  scrollTo(0, 0);
}
addEventListener('hashchange', show);
show();
