import { square } from './square.js';
import { showPlatform } from './platform-admin.js';
import { showTeam } from './team.js';

const $ = (id) => document.getElementById(id);
const el = (tag, text) => { const e = document.createElement(tag); e.textContent = text || ''; return e; };
let token = '';
try { token = sessionStorage.getItem('adminToken') || ''; } catch (e) { /* storage blocked */ }

async function call(path, method = 'GET', body) {
  $('msg').textContent = method === 'GET' ? '' : 'Working...';
  try {
    const res = await fetch(path, { method, headers: { 'x-admin-token': token }, body: body && JSON.stringify(body) });
    const data = await res.json();
    if (!res.ok) { $('msg').textContent = data.error; return false; }
    $('msg').textContent = data.stored ? (method === 'GET' ? '' : 'Saved.') : 'Done, but it could not be saved to disk.';
    $('login').hidden = true; $('tools').hidden = false; $('temp').hidden = !data.temporary;
    $('coins').replaceChildren(...data.coins.filter((c) => !c.demo).map((c) => {
      const li = el('li'), left = el('div'), a = el('a', `${c.name} ($${c.symbol})${c.cluster === 'devnet' ? ' [devnet]' : ''}${c.founder ? ' [featured]' : ''}`), remove = el('button', 'Remove');
      a.href = '/c/' + c.ca; a.className = 'coin';
      left.append(a, el('code', c.ca), el('span', c.error ? 'Error: ' + c.error : c.holders === null ? 'Reading holders...' : `${c.holders} holders`));
      remove.addEventListener('click', () => {
        if (!confirm(`Remove ${c.name}? Its holder history is deleted.`)) return;
        // A coin launched here has its image and details hosted by this site.
        const erase = c.launched && confirm('Also delete its hosted image and details? Only for content that should not be online. This cannot be undone.');
        call('/api/admin/coins/' + c.ca + (erase ? '?erase=1' : ''), 'DELETE');
      });
      const founder = el('button', c.founder ? 'Unset featured' : 'Make featured');
      founder.addEventListener('click', () => call('/api/admin/founder/' + c.ca, c.founder ? 'DELETE' : 'POST'));
      // The server refuses to remove this one, so say why here rather than after the click.
      if (c.pinned) {
        remove.disabled = true;
        left.append(el('span', 'Set by TOKEN_CA in Railway. Delete that variable and redeploy, then remove it here.'));
      }
      // Where the coin's QR code opens. Only this site's page works for a devnet coin.
      const where = document.createElement('select');
      where.setAttribute('aria-label', 'Where the QR code of ' + c.name + ' opens');
      for (const [value, label] of [['page', 'QR opens: coin page here'], ['pump', 'QR opens: pump.fun'], ['dex', 'QR opens: DexScreener'], ['gmgn', 'QR opens: GMGN'], ['jup', 'QR opens: Jupiter'], ['custom', 'QR opens: a link…']]) {
        const o = el('option', label); o.value = value;
        o.disabled = value !== 'page' && value !== 'custom' && (c.cluster !== 'mainnet' || (value === 'pump' && c.venue !== 'pump'));
        where.append(o);
      }
      where.value = c.target || 'page';
      where.addEventListener('change', () => {
        if (where.value !== 'custom') return call('/api/admin/target/' + c.ca, 'POST', { target: where.value });
        const url = prompt('Open which https:// address when the QR is scanned?', c.targetUrl || 'https://');
        if (url) call('/api/admin/target/' + c.ca, 'POST', { target: 'custom', url }); else where.value = c.target || 'page';
      });
      if (c.targetUrl) left.append(el('span', 'QR opens ' + c.targetUrl));
      left.append(el('span', `${c.scans || 0} QR scans`));
      li.append(left, where, founder, remove);
      return li;
    }));
    return true;
  } catch (e) { $('msg').textContent = 'The server did not answer.'; return false; }
}
async function signIn() {
  if (await call('/api/admin/coins')) {
    try { sessionStorage.setItem('adminToken', token); } catch (e) { /* storage blocked */ }
    showPlatform(); showTeam(token); }
}
$('login').addEventListener('submit', (e) => { e.preventDefault(); token = $('token').value; signIn(); });
$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = { ca: $('ca').value.trim(), name: $('name').value, symbol: $('symbol').value, minHold: $('minHold').value, cluster: $('cluster').value, creator: $('creator').value.trim() };
  if ($('logo').files[0]) {
    try { body.image = await square($('logo').files[0]); } catch (err) { $('msg').textContent = err.message; return; }
  }
  if (await call('/api/admin/coins', 'POST', body)) $('add').reset();
});
if (token) signIn();
