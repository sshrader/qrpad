// A market cap for people: "$12.4K", "31.5 SOL".
export function marketCap(m) {
  if (!m || !(m.value > 0)) return '';
  const n = new Intl.NumberFormat('en-US', { notation: m.value >= 1000 ? 'compact' : 'standard', maximumFractionDigits: m.value >= 100 ? 1 : 2 }).format(m.value);
  return m.currency === 'USD' ? '$' + n : n + ' ' + m.currency;
}
