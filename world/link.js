// A web address a coin's QR code may open. Only plain https addresses on a real domain are accepted.
function cleanLink(value) {
  const text = String(value || '').trim();
  if (!text || text.length > 300) return null;
  let u;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : 'https://' + text); } catch (e) { return null; }
  const host = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || /^\d+(\.\d+)+$/.test(host) || host.endsWith('.local') || host.endsWith('.internal')) return null;
  return u.href;
}
module.exports = { cleanLink };
